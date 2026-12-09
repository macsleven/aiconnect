// The connect window a site shows: one card over the page that connects the visitor's AI through the
// visitor's wallet, named as the visitor knows it (AI Wallet, or TensorPass in the app and over the local
// connection). It says what happens, waits while the wallet asks the visitor, explains how to get the wallet
// on this device when it is missing (and, in Safari, how to allow a wallet already added on every website),
// and lets the visitor try again after a refusal. The wallet's accounts stay in the wallet,
// which the site cannot read. A visitor without the wallet can sign in to a web account on the page instead
// (WebAccountStep.tsx), whose credential the site keeps. As a modal window, it keeps the Tab key inside the card
// while it is open and gives the focus back to the control that held it once it closes, as the lightbox does.

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AboutView } from './AboutView.tsx';
import { useAiConnect } from './AiConnectProvider.tsx';
import { ConnectRing } from './ConnectRing.tsx';
import { refusalStep, walletWords } from './messages.ts';
import { ProviderMarks } from './ProviderMarks.tsx';
import { useFocusTrap } from './modules/useFocusTrap.ts';
import { linkTarget, namedWalletHost, walletStep } from './walletStep.ts';
import { WebAccountConnected, WebSignIns, WebSigningIn } from './WebAccountStep.tsx';

function useEscapeToClose(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function Step({ live, title, text, children }: { live: boolean; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="aic-step">
      <ConnectRing live={live} />
      <p className="aic-step-title" role="status">{title}</p>
      <p className="aic-hint">{text}</p>
      {children}
    </div>
  );
}

function InstallStep() {
  const { client, messages } = useAiConnect();
  const step = walletStep(client.walletRoute, messages);
  return (
    <Step live={false} title={step.title} text={step.text}>
      {step.handOver ? (
        <button type="button" className="aic-primary" onClick={() => client.handOverToApp()}>{step.handOver}</button>
      ) : null}
      {step.links.map((walletLink) => (
        <a key={walletLink.href} className="aic-primary" href={walletLink.href}
          data-secondary={walletLink.secondary || undefined} {...linkTarget(walletLink)}>
          {walletLink.marks ? <ProviderMarks /> : null}
          {walletLink.label}
        </a>
      ))}
      {step.aside ? <p className="aic-hint">{step.aside}</p> : null}
    </Step>
  );
}

function WalletStep() {
  const { client, state, messages, failureMessages } = useAiConnect();
  const connect = () => client.connect();
  const words = walletWords(messages, namedWalletHost(client.walletHost, client.walletRoute));
  switch (state.status) {
    case 'checking':
      return <Step live={false} title={words.checking} text="" />;
    case 'connecting':
      return <Step live title={words.waitingTitle} text={words.waitingText} />;
    case 'noWallet':
      return <InstallStep />;
    case 'error': {
      const failure = { account: '', host: client.walletHost, messages: failureMessages };
      const refusal = refusalStep(state, messages, failure);
      return (
        <Step live={false} title={refusal.title} text={refusal.text}>
          <button type="button" className="aic-primary" onClick={connect}>{refusal.action}</button>
        </Step>
      );
    }
    default:
      return (
        <Step live={false} title={words.connectTitle} text={words.connectText}>
          <button type="button" className="aic-primary" onClick={connect}>{words.connectButton}</button>
        </Step>
      );
  }
}

// The card's body: the wallet's step, with the sign ins under it when the wallet is missing, the step of a
// sign in in progress, or the web account that answers.
function WindowBody() {
  const { state } = useAiConnect();
  if (state.status === 'signingIn') {
    return <WebSigningIn account={state.account} placement="window" />;
  }
  if (state.status === 'connected' && state.account) {
    return <WebAccountConnected account={state.account} />;
  }
  return (
    <>
      <WalletStep />
      {state.status === 'noWallet' ? <WebSignIns placement="window" /> : null}
    </>
  );
}

export function ConnectModal() {
  const { messages, closePicker } = useAiConnect();
  const [about, setAbout] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(closePicker);
  useFocusTrap(cardRef, true);
  // The control that held the focus when the window opened, read from the card's own root so it works inside a
  // shadow root too, gets it back once the window closes: by Escape, its close button, the backdrop, or a
  // connection that ends it.
  useEffect(() => {
    const root = cardRef.current?.getRootNode() as Document | ShadowRoot | undefined;
    const opener = root?.activeElement instanceof HTMLElement ? root.activeElement : null;
    return () => opener?.focus();
  }, []);
  useEffect(() => cardRef.current?.focus(), [about]);
  return (
    <div className="aic-backdrop" dir={messages.dir} onClick={closePicker}>
      <div ref={cardRef} className="aic-card" role="dialog" aria-modal="true" aria-labelledby="aic-title" tabIndex={-1}
        onClick={(event) => event.stopPropagation()}>
        <header className="aic-header">
          <h2 id="aic-title" className="aic-title">{about ? messages.help : messages.title}</h2>
          <button type="button" className="aic-icon-button" aria-label={messages.close} onClick={closePicker}>×</button>
        </header>
        {about ? <AboutView /> : <WindowBody />}
        <button type="button" className="aic-link" onClick={() => setAbout(!about)}>
          {about ? messages.back : messages.help}
        </button>
      </div>
    </div>
  );
}
