// ui.tsx holds the small pieces every play screen shares: the truthful
// transaction status line, the error notice, the curtain and a countdown.
import { useEffect, useState, type ReactNode } from 'react';

import { PlayError, type Step } from './chain';
import { txUrl } from './config';
import { copy } from './copy';

/** The steps each kind of write goes through, in order. */
export const TX_STEPS: readonly Step[] = ['signing', 'sent', 'confirmed'];
export const SEAL_STEPS: readonly Step[] = ['encrypting', ...TX_STEPS];
export const SETTLE_STEPS: readonly Step[] = ['decrypting', ...TX_STEPS];

export type Progress = { step: Step; hash?: string } | null;

/** StatusLine lists the steps of one write, marking done and active ones. */
export function StatusLine({ progress, steps = TX_STEPS }: { progress: Progress; steps?: readonly Step[] }) {
  if (!progress) return null;
  const at = steps.indexOf(progress.step);
  return (
    <div className="status" role="status" aria-live="polite">
      {steps.map((step, index) => (
        <span key={step} className={`status-step ${index < at || progress.step === 'confirmed' ? 'is-done' : index === at ? 'is-active' : ''}`}>
          {copy.status[step]}
        </span>
      ))}
      {progress.hash && (
        <a className="hash" href={txUrl(progress.hash)} target="_blank" rel="noreferrer">
          {progress.hash} ↗
        </a>
      )}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const play = error instanceof PlayError ? error : new PlayError('network', String(error));
  const isTxLink = /^0x[0-9a-f]{64}$/i.test(play.detail);
  return (
    <div className="notice notice-error" role="alert">
      <p>{copy.errors[play.code]}</p>
      {play.detail && !isTxLink && <p className="mono dim">{play.detail.slice(0, 240)}</p>}
      {isTxLink && (
        <a className="hash" href={txUrl(play.detail)} target="_blank" rel="noreferrer">
          {play.detail} ↗
        </a>
      )}
      {onRetry && (
        <div>
          <button className="button" onClick={onRetry}>
            {copy.retry}
          </button>
        </div>
      )}
    </div>
  );
}

export function Curtain({ title, body, who, onReady }: { title: string; body: string; who?: string; onReady: () => void }) {
  return (
    <div className="curtain" role="dialog" aria-modal="true" aria-labelledby="curtain-title">
      <div className="curtain-inner">
        <span className="brand-mark" aria-hidden="true" />
        {who && <span className="tag tag-accent">{who}</span>}
        <h2 id="curtain-title">{title}</h2>
        <p className="dim">{body}</p>
        <button className="button button-primary button-wide" onClick={onReady} autoFocus>
          {copy.curtain.ready}
        </button>
      </div>
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="row dim" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** useSecondsLeft counts down to a unix deadline, once a second. */
export function useSecondsLeft(deadline: number) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, deadline - now);
}

/** useAction runs one async write at a time and keeps its progress and error. */
export function useAction() {
  const [progress, setProgress] = useState<Progress>(null);
  const [error, setError] = useState<unknown>(null);
  const [isBusy, setBusy] = useState(false);

  async function run<T>(task: (onStep: (step: Step, hash?: string) => void) => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      return await task((step, hash) => setProgress((previous) => ({ step, hash: hash ?? previous?.hash })));
    } catch (caught) {
      setError(caught);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { progress, error, isBusy, run, clear: () => (setError(null), setProgress(null)) };
}
