import assert from 'node:assert/strict';
import { createHmac, createSecretKey, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { issueApprovalToken, memoryReplayStore, verifyApprovalToken } from './approvalToken.ts';
import type { ApprovedCall, ReplayStore } from './approvalToken.ts';

const KEY = randomBytes(32);
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
const REFUND: ApprovedCall = { tool: 'refund_order', arguments: { order: 'A-1042', amount: 25 }, visitor: 'user-7' };

function verifier(store: ReplayStore = memoryReplayStore(() => NOW)) {
  return (token: string, call: ApprovedCall = REFUND, now = NOW) => verifyApprovalToken(token, call, {
    key: KEY, store, now,
  });
}

test('a token approves the call it was issued for', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  assert.deepEqual(await verifier()(token), { ok: true });
});

test('the arguments match whatever the order of their keys, nested ones too', async () => {
  const call = { ...REFUND, arguments: { order: 'A-1042', lines: [{ sku: 'b', qty: 1 }], amount: 25 } };
  const token = issueApprovalToken(call, { key: KEY, now: NOW });
  const reordered = { ...REFUND, arguments: { amount: 25, lines: [{ qty: 1, sku: 'b' }], order: 'A-1042' } };
  assert.deepEqual(await verifier()(token, reordered), { ok: true });
});

test('a token is refused for another tool, other arguments or another visitor', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  const verify = verifier();
  assert.deepEqual(await verify(token, { ...REFUND, tool: 'delete_account' }), { ok: false, reason: 'tool' });
  assert.deepEqual(await verify(token, { ...REFUND, arguments: { order: 'A-1042', amount: 2500 } }), {
    ok: false, reason: 'arguments',
  });
  assert.deepEqual(await verify(token, { ...REFUND, arguments: { order: 'A-1042', amount: '25' } }), {
    ok: false, reason: 'arguments',
  });
  assert.deepEqual(await verify(token, { ...REFUND, visitor: 'user-8' }), { ok: false, reason: 'visitor' });
  // A token refused for another call is not spent, so it still approves its own.
  assert.deepEqual(await verify(token), { ok: true });
});

test('a token is refused once it expired', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW, ttlSeconds: 60 });
  const verify = verifier();
  assert.deepEqual(await verify(token, REFUND, NOW + 59_999), { ok: true });
  const later = issueApprovalToken(REFUND, { key: KEY, now: NOW, ttlSeconds: 60 });
  assert.deepEqual(await verify(later, REFUND, NOW + 60_000), { ok: false, reason: 'expired' });
});

test('a token lasts five minutes when no lifetime is given', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  assert.deepEqual(await verifier()(token, REFUND, NOW + 299_999), { ok: true });
  assert.deepEqual(await verifier()(token, REFUND, NOW + 300_000), { ok: false, reason: 'expired' });
});

test('a token is used once', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  const verify = verifier();
  assert.deepEqual(await verify(token), { ok: true });
  assert.deepEqual(await verify(token), { ok: false, reason: 'replayed' });
  // Two tokens for the same call are two approvals.
  assert.deepEqual(await verify(issueApprovalToken(REFUND, { key: KEY, now: NOW })), { ok: true });
});

test('a token used at once on two requests passes on one only', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  const verify = verifier();
  const verdicts = await Promise.all([verify(token), verify(token)]);
  assert.deepEqual(verdicts.map((verdict) => verdict.ok).toSorted(), [false, true]);
});

test('a store that answers asynchronously, as a shared database does, is awaited', async () => {
  const used = new Set<string>();
  const store: ReplayStore = {
    use: async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return used.has(id) ? false : Boolean(used.add(id));
    },
  };
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  assert.deepEqual(await verifier(store)(token), { ok: true });
  assert.deepEqual(await verifier(store)(token), { ok: false, reason: 'replayed' });
});

// The token's payload, read without the verifier, and a token made from a payload and a signature.
function payloadOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
}

function tokenOf(payload: Record<string, unknown>, key: Uint8Array): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${createHmac('sha256', key).update(encoded).digest('base64url')}`;
}

test('a forged signature is refused: another key, a changed payload or a changed signature', async () => {
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  const verify = verifier();
  assert.deepEqual(await verify(issueApprovalToken(REFUND, { key: randomBytes(32), now: NOW })), {
    ok: false, reason: 'signature',
  });
  const [, signature] = token.split('.');
  const longer = { ...payloadOf(token), exp: NOW + 86_400_000 };
  const changed = `${Buffer.from(JSON.stringify(longer)).toString('base64url')}.${signature}`;
  assert.deepEqual(await verify(changed, REFUND, NOW + 3_600_000), { ok: false, reason: 'signature' });
  const swapped = signature[5] === 'A' ? 'B' : 'A';
  const flipped = `${token.split('.')[0]}.${signature.slice(0, 5)}${swapped}${signature.slice(6)}`;
  assert.deepEqual(await verify(flipped), { ok: false, reason: 'signature' });
  // The last character of a 32 byte signature carries 2 bits base64url leaves unused: a token that sets them is
  // another spelling of the same signature, and is refused, so each approval has one token.
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const respelled = `${token.slice(0, -1)}${ALPHABET[ALPHABET.indexOf(signature.at(-1)!) ^ 1]}`;
  assert.deepEqual(Buffer.from(respelled.split('.')[1], 'base64url'), Buffer.from(signature, 'base64url'));
  assert.deepEqual(await verify(respelled), { ok: false, reason: 'signature' });
  assert.deepEqual(await verify(`${token.split('.')[0]}.${signature.slice(0, 20)}`), {
    ok: false, reason: 'signature',
  });
});

test('a token that is not one is refused as malformed, its signature checked first', async () => {
  const verify = verifier();
  for (const token of ['', 'abc', 'a.b.c', 'a b.c', `${'x'.repeat(10)}.`]) {
    assert.deepEqual(await verify(token), { ok: false, reason: 'malformed' }, token);
  }
  // A payload signed with the right key but missing a field, or of another version, is refused.
  const { jti, ...noId } = payloadOf(issueApprovalToken(REFUND, { key: KEY, now: NOW }));
  assert.equal(typeof jti, 'string');
  assert.deepEqual(await verify(tokenOf(noId, KEY)), { ok: false, reason: 'malformed' });
  assert.deepEqual(await verify(tokenOf({ ...noId, jti, v: 2 }, KEY)), { ok: false, reason: 'malformed' });
});

test('a key under 32 bytes is refused, and an HMAC KeyObject is taken', async () => {
  assert.throws(() => issueApprovalToken(REFUND, { key: 'change-me' }), /32 bytes or more/);
  await assert.rejects(verifyApprovalToken('a.b', REFUND, { key: randomBytes(16), store: memoryReplayStore() }),
    /32 bytes or more/);
  const key = createSecretKey(randomBytes(32));
  const token = issueApprovalToken(REFUND, { key, now: NOW });
  assert.deepEqual(await verifyApprovalToken(token, REFUND, { key, store: memoryReplayStore(), now: NOW }), {
    ok: true,
  });
});

test('arguments JSON cannot write are refused when issuing and when verifying', async () => {
  assert.throws(() => issueApprovalToken({ ...REFUND, arguments: { amount: Number.NaN } }, { key: KEY }), TypeError);
  assert.throws(() => issueApprovalToken({ ...REFUND, arguments: { at: new Date() } }, { key: KEY }), TypeError);
  const token = issueApprovalToken(REFUND, { key: KEY, now: NOW });
  assert.deepEqual(await verifier()(token, { ...REFUND, arguments: { order: () => 'A-1042' } }), {
    ok: false, reason: 'arguments',
  });
  assert.throws(() => issueApprovalToken(REFUND, { key: KEY, ttlSeconds: 0 }), RangeError);
});

test('the memory store forgets a token once it expired', () => {
  let now = NOW;
  const store = memoryReplayStore(() => now);
  assert.equal(store.use('a', NOW + 1000), true);
  assert.equal(store.use('a', NOW + 1000), false);
  now = NOW + 1000;
  // By then the verifier refuses the token as expired, so the store need not hold it.
  assert.equal(store.use('a', NOW + 2000), true);
});
