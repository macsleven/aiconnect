// The wallet the SDK compatibility tests talk to: each chat gets the next scripted reply, and the wallet records what
// it was asked. A test module, left out of the build, that the SDK tests share.

import type { ChatRequest, ChatResponse, ProviderSession, ToolCall } from '../types.ts';
import { createWalletFetch } from './walletFetch.ts';

export interface Reply {
  texts?: string[];
  response?: ChatResponse;
  error?: Error;
  // Fails once its texts streamed, as a provider that cuts an answer does.
  failure?: Error;
  // Keeps the answer open until the request's signal aborts.
  hang?: boolean;
  // Answers without naming who answers, as no wallet may.
  unnamed?: boolean;
}

// Who answers, as the wallet names it before the first text.
export const ANSWERING = { providerName: 'Claude', model: 'claude-haiku-5-5' };

const USAGE = { inputTokens: 12, outputTokens: 5, cachedInputTokens: 2 };

export function textReply(text: string, model = 'claude-sonnet-5-5'): Reply {
  const middle = Math.ceil(text.length / 2);
  return {
    texts: [text.slice(0, middle), text.slice(middle)],
    response: { message: { role: 'assistant', content: text }, finishReason: 'stop', model, usage: USAGE },
  };
}

export function toolReply(...toolCalls: ToolCall[]): Reply {
  const message = { role: 'assistant' as const, content: '', toolCalls };
  return { response: { message, finishReason: 'toolCalls', model: 'm', usage: USAGE } };
}

function hang(signal?: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
}

// A wallet that answers each chat with the next scripted reply and records what it was asked. Its
// session names no model, as on Auto, where the wallet picks the account for each answer.
export function scriptedWallet(...replies: Reply[]) {
  const requests: ChatRequest[] = [];
  const session: ProviderSession = {
    providerId: 'aiwallet',
    model: '',
    chat: async (request) => {
      requests.push(request);
      const reply = replies.shift()!;
      if (reply.error) {
        throw reply.error;
      }
      if (!reply.unnamed) {
        request.onStart?.(ANSWERING);
      }
      reply.texts?.forEach((text) => request.onText?.(text));
      if (reply.failure) {
        throw reply.failure;
      }
      return reply.hang ? hang(request.signal) : reply.response!;
    },
  };
  const connected = { status: 'connected' as const, providerName: 'Claude', session };
  return { requests, fetch: createWalletFetch(async () => connected) };
}
