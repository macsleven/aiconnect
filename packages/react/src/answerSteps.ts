// The answer of a turn as the visitor reads it: the text the model writes before a tool call and the text
// it writes after the result are two paragraphs, where streaming them end to end ran a sentence into the
// next one ("how it works.You start"). An answer that ends without a word fails, so the turn never stays blank.

import { finalAnswer } from '@tensorpass/aiconnect';
import type { ChatMessage, WalletFailureCode } from '@tensorpass/aiconnect';

const ENDS_IN_SPACE = /\s$/;

// Adds a streamed piece to the answer. The first piece of a step that follows a tool call opens a new
// paragraph, unless the answer is still empty or already ends in white space.
export function appendAnswer(answer: string, delta: string, newStep: boolean): string {
  if (!newStep || !answer || ENDS_IN_SPACE.test(answer)) {
    return answer + delta;
  }
  return `${answer}\n\n${delta}`;
}

// An answer that ended without a word: the token limit cut it before its text, the provider's filter stopped
// it, or its last step held only a tool call the loop left out. It fails as an answer that stopped before the
// end, whose words tell the visitor to ask again.
export class EmptyAnswerError extends Error {
  readonly code: WalletFailureCode = 'answer_interrupted';

  constructor() {
    super('The answer ended without any text');
    this.name = 'EmptyAnswerError';
  }
}

// The messages a conversation added, once its answer holds text; an answer without any throws.
export function withAnswer(added: ChatMessage[]): ChatMessage[] {
  if (!finalAnswer(added)?.content.trim()) {
    throw new EmptyAnswerError();
  }
  return added;
}
