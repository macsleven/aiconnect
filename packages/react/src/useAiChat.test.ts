// The hook's questions, read from its sources: Node runs the .ts files as they are, and the hook below compiles
// the JSX of the .tsx ones with esbuild. The hook runs once under the server renderer, with a client whose
// session records each chat it is asked, so a test reads what reached the visitor's model.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AiConnect, ChatRequest, ChatResponse, ProviderSession } from '@tensorpass/aiconnect';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.tsx')) {
      return nextLoad(url, context);
    }
    const source = readFileSync(fileURLToPath(url), 'utf8');
    const { code } = transformSync(source, { loader: 'tsx', jsx: 'automatic', format: 'esm' });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { AiConnectProvider } = await import('./AiConnectProvider.tsx');
const { useAiChat } = await import('./useAiChat.ts');

type Chat = ReturnType<typeof useAiChat>;

function answer(text: string): ChatResponse {
  return { message: { role: 'assistant', content: text }, finishReason: 'stop', model: 'm' };
}

// A session whose first chat answers only once its signal aborts, or after a while, and whose later chats answer
// at once. Each chat it is asked is kept.
function slowFirstSession() {
  const requests: ChatRequest[] = [];
  const session: ProviderSession = {
    providerId: 'aiwallet',
    model: 'm',
    chat: async (request) => {
      requests.push(request);
      if (requests.length > 1) {
        return answer('Second answer');
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 200);
        request.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      request.signal?.throwIfAborted();
      return answer('First answer');
    },
  };
  return { session, requests };
}

// The hook of a page connected to the session, as one render gives it.
function connectedChat(session: ProviderSession): Chat {
  const state = { status: 'connected', providerName: 'Claude', model: 'm', session };
  const client = { state, subscribe: () => () => undefined, walletHost: 'extension' } as unknown as AiConnect;
  let chat: Chat | undefined;
  function Page() {
    chat = useAiChat({ system: 'You answer about books.' });
    return null;
  }
  renderToStaticMarkup(createElement(AiConnectProvider, { client, locale: 'en', children: createElement(Page) }));
  return chat!;
}

async function waitFor(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

test('a question sent while an answer runs stops that answer, which stays out of the conversation', async () => {
  const { session, requests } = slowFirstSession();
  const chat = connectedChat(session);
  const first = chat.send('Which book first?');
  await waitFor(() => requests.length === 1);
  const second = chat.send('Which book next?');
  await waitFor(() => requests.length === 2);
  assert.equal(requests[0].signal?.aborted, true);
  await Promise.all([first, second]);
  const third = chat.send('And after that?');
  await waitFor(() => requests.length === 3);
  await third;
  const asked = requests[2].messages.filter((message) => message.role !== 'system').map((message) => message.content);
  assert.deepEqual(asked, ['Which book next?', 'Second answer', 'And after that?']);
});
