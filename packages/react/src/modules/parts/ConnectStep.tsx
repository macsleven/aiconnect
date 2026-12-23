// A module's connection step with the web accounts: the wallet's step of ConnectNote, with the sign ins
// under it in the same card while the wallet is missing, or the step of a sign in in progress in its place. On a site
// with a site key, the empty conversation says the first questions are answered for free, and once the free answers
// ended, the invitation to sign in takes the step's place (FreeAnswers.tsx). Once they are back, a question that waits
// carries a button that sends it.

import { useAiConnect } from '../../AiConnectProvider.tsx';
import { WebSignIns, WebSigningIn } from '../../WebAccountStep.tsx';
import { ConnectNote } from './ConnectNote.tsx';
import { answersFree, freeEnded, FreeIntro, FreeInvitation, SendWaiting } from './FreeAnswers.tsx';

interface ConnectStepProps {
  pending: boolean;
  compact?: boolean;
  // Sends the question that waits.
  onSend?: () => void;
}

export function ConnectStep({ pending, compact = false, onSend }: ConnectStepProps) {
  const { state } = useAiConnect();
  if (state.status === 'signingIn') {
    return <WebSigningIn account={state.account} placement="note" />;
  }
  if (state.status !== 'noWallet') {
    return <ConnectNote pending={pending} compact={compact} />;
  }
  if (freeEnded(state)) {
    return <FreeInvitation />;
  }
  if (answersFree(state)) {
    if (pending) {
      return onSend ? <SendWaiting onSend={onSend} /> : null;
    }
    return <FreeIntro />;
  }
  return (
    <div className="aic-connect-card">
      <ConnectNote pending={pending} compact={compact} />
      <WebSignIns placement="note" />
    </div>
  );
}
