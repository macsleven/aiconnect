// How the pieces of a streamed answer join: within a step end to end, across a tool call as paragraphs. And an
// answer that ends without a word, which fails with the words of an answer that stopped before the end.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runConversation } from '@tensorpass/aiconnect';
import type { ChatMessage, ChatResponse, ProviderSession, ToolSource } from '@tensorpass/aiconnect';
import { appendAnswer, EmptyAnswerError, withAnswer } from './answerSteps.ts';
import { builtInFailureMessages, failureText } from './messages.ts';

test('pieces of one step join end to end', () => {
  assert.equal(appendAnswer('Let me pull up how it ', 'works.', false), 'Let me pull up how it works.');
});

test('the first piece after a tool call opens a paragraph', () => {
  assert.equal(appendAnswer('Let me pull up how it works.', 'You start with', true),
    'Let me pull up how it works.\n\nYou start with');
});

test('no break before the first words, nor after white space', () => {
  assert.equal(appendAnswer('', 'You start', true), 'You start');
  assert.equal(appendAnswer('Here it is.\n', 'You start', true), 'Here it is.\nYou start');
});

// An answer of the model, as the session gives it.
function reply(content: string, finishReason: ChatResponse['finishReason'], calls = false): ChatResponse {
  const toolCalls = calls ? { toolCalls: [{ id: 'c1', name: 'search', arguments: {} }] } : {};
  return { message: { role: 'assistant', content, ...toolCalls }, finishReason, model: 'm' };
}

// A session that gives its answers in turn.
function playedSession(answers: ChatResponse[]): ProviderSession {
  let asked = 0;
  return { providerId: 'aiwallet', model: 'm', chat: async () => answers[asked++] };
}

const search: ToolSource = {
  listTools: async () => [{ name: 'search', description: 'Search the books', inputSchema: { type: 'object' } }],
  callTool: async () => '{"title":"A Calm Book"}',
};

const question: ChatMessage[] = [{ role: 'user', content: 'Which book should I read?' }];

test('an answer with text is kept with the steps before it', async () => {
  const added = await runConversation({
    session: playedSession([reply('', 'toolCalls', true), reply('Read A Calm Book.', 'stop')]),
    tools: search,
    messages: question,
  });
  assert.equal(withAnswer(added), added);
});

test('an answer the token limit cut before its text fails, and the visitor reads that it stopped', async () => {
  const added = await runConversation({
    session: playedSession([reply('', 'length')]),
    messages: question,
  });
  assert.deepEqual(added, [{ role: 'assistant', content: '' }]);
  const context = { account: 'Claude', host: 'extension' as const, messages: builtInFailureMessages.en };
  assert.throws(() => withAnswer(added), (error) => error instanceof EmptyAnswerError
    && failureText(error, context) === builtInFailureMessages.en.codes.answer_interrupted);
});

test('an answer of white space, or one that ran a tool and then wrote nothing, fails as well', async () => {
  assert.throws(() => withAnswer([{ role: 'assistant', content: ' \n' }]), EmptyAnswerError);
  const added = await runConversation({
    session: playedSession([reply('', 'toolCalls', true), reply('', 'contentFilter')]),
    tools: search,
    messages: question,
  });
  assert.equal(added.length, 3);
  assert.throws(() => withAnswer(added), EmptyAnswerError);
});
