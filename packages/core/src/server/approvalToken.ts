// The one time approval token, for the site's server. Once the visitor's second factor, or a second person the site
// names, approved a tool call, the site's server issues a token for that call; the tool's endpoint verifies it before
// it writes. The token binds the tool's name, a hash of the arguments, the visitor and an expiry, and is signed with
// HMAC-SHA256 under a key only the site's server holds, so the page, the model and the visitor can neither make one
// nor move one to another call. A token is used once: the endpoint passes a store that records the tokens used, such
// as a table or a cache shared by the site's servers, and `memoryReplayStore` serves one server and the tests.
//
// The token is `<payload>.<signature>`, both in base64url, the payload being JSON. It runs on Node's `crypto` alone.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** The call a token approves: the tool, its arguments and the visitor who asked for it. */
export interface ApprovedCall {
  tool: string;
  arguments: unknown;
  // The visitor's identifier on the site, such as their account's id.
  visitor: string;
}

/**
 * Records the tokens used. `use` answers true the first time it is given a token's id and false after, and keeps
 * the id at least until `expiresAt`, in milliseconds since the epoch, after which the token is refused as expired.
 * A store shared by several servers answers true once across all of them, as an insert under a unique key does.
 */
export interface ReplayStore {
  use(id: string, expiresAt: number): boolean | Promise<boolean>;
}

/** The secret the site's server signs with: 32 bytes or more, or an HMAC `KeyObject`. */
export type ApprovalKey = string | Uint8Array | KeyObject;

export interface IssueOptions {
  key: ApprovalKey;
  // How long the token is valid, in seconds. Five minutes when it is not given.
  ttlSeconds?: number;
  // The time of issue, in milliseconds since the epoch: `Date.now()` when it is not given.
  now?: number;
}

export interface VerifyOptions {
  key: ApprovalKey;
  store: ReplayStore;
  now?: number;
}

export type ApprovalRefusal = 'malformed' | 'signature' | 'expired' | 'tool' | 'arguments' | 'visitor' | 'replayed';

export type ApprovalVerdict = { ok: true } | { ok: false; reason: ApprovalRefusal };

const VERSION = 1;
const DEFAULT_TTL_SECONDS = 300;
const MIN_KEY_BYTES = 32;

interface Payload {
  v: number;
  tool: string;
  args: string;
  sub: string;
  exp: number;
  jti: string;
}

// A key shorter than the hash's output weakens HMAC-SHA256, and a short string is most often a password or a
// placeholder left in a config. A `KeyObject` is the site's own choice.
function checkedKey(key: ApprovalKey): ApprovalKey {
  if (typeof key === 'string' || key instanceof Uint8Array) {
    const length = typeof key === 'string' ? Buffer.byteLength(key) : key.byteLength;
    if (length < MIN_KEY_BYTES) {
      throw new Error(`An approval key needs ${MIN_KEY_BYTES} bytes or more, such as randomBytes(32).`);
    }
  }
  return key;
}

// The arguments in one spelling whatever the order of their keys, so a call whose JSON was read and written again
// on its way to the endpoint keeps its hash. A value JSON cannot hold, such as a function, is refused.
function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('An approved call\'s arguments hold a number JSON cannot write.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined).sort(([a], [b]) => (
      a < b ? -1 : 1
    ));
    return `{${entries.map(([name, field]) => `${JSON.stringify(name)}:${canonicalJson(field)}`).join(',')}}`;
  }
  throw new TypeError('An approved call\'s arguments hold a value JSON cannot write.');
}

function argumentsHash(args: unknown): string {
  return createHash('sha256').update(canonicalJson(args)).digest('base64url');
}

function sign(payload: string, key: ApprovalKey): Buffer {
  return createHmac('sha256', key).update(payload).digest();
}

/** A token that approves `call` once, until `ttlSeconds` pass. */
export function issueApprovalToken(call: ApprovedCall, options: IssueOptions): string {
  const key = checkedKey(options.key);
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  if (!(ttlSeconds > 0)) {
    throw new RangeError('An approval token needs a lifetime of more than 0 seconds.');
  }
  const payload: Payload = {
    v: VERSION,
    tool: call.tool,
    args: argumentsHash(call.arguments),
    sub: call.visitor,
    exp: (options.now ?? Date.now()) + ttlSeconds * 1000,
    jti: randomBytes(16).toString('base64url'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded, key).toString('base64url')}`;
}

const BASE64URL = /^[\w-]+$/;

function isPayload(value: unknown): value is Payload {
  const payload = value as Payload;
  return typeof value === 'object' && value !== null && payload.v === VERSION
    && typeof payload.tool === 'string' && typeof payload.args === 'string' && typeof payload.sub === 'string'
    && Number.isFinite(payload.exp) && typeof payload.jti === 'string' && payload.jti.length > 0;
}

// The payload of a token whose signature `key` made, or the reason it is refused. The signature is checked before
// the payload is read, and in constant time.
function signedPayload(token: string, key: ApprovalKey): Payload | ApprovalRefusal {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 2 || !parts.every((part) => BASE64URL.test(part))) {
    return 'malformed';
  }
  const [encoded, signature] = parts;
  const expected = sign(encoded, key);
  const given = Buffer.from(signature, 'base64url');
  // Base64url spells a signature in one way only when the unused bits of its last character are zero.
  const canonical = given.toString('base64url') === signature;
  if (!canonical || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return 'signature';
  }
  try {
    const payload: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return isPayload(payload) ? payload : 'malformed';
  } catch {
    return 'malformed';
  }
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Whether `token` approves `call` now. The endpoint passes the call it is about to run, as it received it. The token
 * is spent in `store` only once every other check passed, so a token refused for another call stays usable for its
 * own. Arguments JSON cannot write are refused as `arguments`.
 */
export async function verifyApprovalToken(
  token: string, call: ApprovedCall, options: VerifyOptions,
): Promise<ApprovalVerdict> {
  const payload = signedPayload(token, checkedKey(options.key));
  if (typeof payload === 'string') {
    return { ok: false, reason: payload };
  }
  if ((options.now ?? Date.now()) >= payload.exp) {
    return { ok: false, reason: 'expired' };
  }
  if (!sameText(payload.tool, call.tool)) {
    return { ok: false, reason: 'tool' };
  }
  let args: string;
  try {
    args = argumentsHash(call.arguments);
  } catch {
    return { ok: false, reason: 'arguments' };
  }
  if (!sameText(payload.args, args)) {
    return { ok: false, reason: 'arguments' };
  }
  if (!sameText(payload.sub, call.visitor)) {
    return { ok: false, reason: 'visitor' };
  }
  return await options.store.use(payload.jti, payload.exp) ? { ok: true } : { ok: false, reason: 'replayed' };
}

/**
 * A store of used tokens in this process's memory, for one server and for tests. It forgets a token once it expired,
 * since the verifier refuses it as expired from then on. Servers behind a load balancer need a store they share.
 */
export function memoryReplayStore(now: () => number = Date.now): ReplayStore {
  const used = new Map<string, number>();
  return {
    use(id, expiresAt) {
      const time = now();
      for (const [kept, until] of used) {
        if (until <= time) {
          used.delete(kept);
        }
      }
      if (used.has(id)) {
        return false;
      }
      used.set(id, expiresAt);
      return true;
    },
  };
}
