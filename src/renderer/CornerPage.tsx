// The corner view at the bottom right of the terminal: 0.2's TransferPanel. The view is as big
// as its rows, so the terminal beside it keeps its clicks; the page measures them and main
// sizes the view (core cornerSize).

import { useEffect, useRef } from 'react';
import type { TransferItem } from '../core/transfer-list';
import { progressText } from '../core/transfer-list';
import type { Page } from './bridge';
import { Check, Close, Warning } from './icons';
import { useClearPage } from './OverlayPage';

export function CornerPage({ page }: { page: Page }): React.JSX.Element {
  useClearPage();
  const { request, send } = page;
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rows.current;
    if (el === null) return;
    const o = new ResizeObserver(() => { request({ kind: 'cornerSize', width: el.offsetWidth, height: el.offsetHeight }); });
    o.observe(el);
    return () => { o.disconnect(); };
  }, [request]);
  return (
    <div className="corner-scroll">
      <div className="corner" ref={rows} role="region" aria-label="Transfers">
        {page.snapshot.transfers.map((t) => <TransferRow key={t.id} item={t} act={(i) => { send(i); request({ kind: 'restoreFocus' }); }} />)}
      </div>
    </div>
  );
}

/** `act` sends an intent and gives the keys back to the terminal, as a click in the sidebar does. */
function TransferRow({ item, act }: { item: TransferItem; act: Page['send'] }): React.JSX.Element {
  const running = item.state === 'running';
  const share = item.total !== null && item.total > 0 ? Math.min(item.done / item.total, 1) : null;
  return (
    <div className="transfer">
      <span className="transfer-symbol">
        {running ? <span className="mini-spinner" /> : item.state === 'finished' ? <Check size={13} className="done" /> : <Warning size={12} className="failed" />}
      </span>
      <div className="transfer-text">
        <div className="transfer-title">{item.title}</div>
        {running ? (
          <>
            <div className={`bar${share === null ? ' unknown' : ''}`} role="progressbar" aria-label={item.title}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={share === null ? undefined : Math.round(share * 100)}>
              <div style={share === null ? undefined : { width: `${String(share * 100)}%` }} />
            </div>
            <div className="transfer-bytes">{progressText(item.done, item.total)}</div>
          </>
        ) : item.detail !== '' && (
          <div className={`transfer-detail selectable${item.state === 'failed' ? ' failed' : ''}`}>{item.detail}</div>
        )}
        {item.reveal !== null && (
          <button type="button" className="link" onClick={() => { act({ kind: 'revealTransfer', id: item.id }); }}>Show in Finder</button>
        )}
      </div>
      <button type="button" className="icon-button transfer-close" title={running ? 'Cancel' : 'Dismiss'} aria-label={running ? 'Cancel' : 'Dismiss'}
        onClick={() => { act(running ? { kind: 'cancelTransfer', id: item.id } : { kind: 'dismissTransfer', id: item.id }); }}>
        <Close size={9} />
      </button>
    </div>
  );
}
