// The detail's states (0.2's Detail, SessionDetail, HostStatusView, ZellijMissingView and
// RefusedPanel). The terminal itself is a view main puts here, in the `terminal` state, and the
// conversation's view in `agentTab`.

import { useEffect, useState } from 'react';
import type { HostRow } from '../core/api';
import { hostPanelTexts, refusedTexts, zellijInstallNote, type DetailState } from '../core/detail';
import { zellijVersion } from '../core/host-setup';
import type { Page } from './bridge';
import { Box, Check, Chevron, Copy, Folder, LockScreen, Panes, Resume, Terminal, WarningOutline } from './icons';

export function Detail({ state, page }: { state: DetailState; page: Page }): React.JSX.Element | null {
  switch (state.kind) {
    case 'placeholder':
      return (
        <div className="panel">
          <Panes className="panel-icon quiet-icon" />
          <div className="panel-title">{state.title}</div>
          <div className="panel-detail">{state.detail}</div>
        </div>
      );
    case 'ending':
      return <div className="panel"><div className="spinner" /><div className="panel-detail">{state.doing}</div></div>;
    case 'terminal':
    case 'agentTab':
      return null;
    case 'start': {
      const ref = { host: state.host.id, name: state.name };
      return (
        <div className="panel">
          {state.exited ? <Resume className="panel-icon" /> : <Folder className="panel-icon" />}
          <div className="panel-path">{state.path}</div>
          <div className="panel-detail">
            {state.exited ? 'This session ended. Resuming brings back its tabs and panes.' : `No session is running in this folder on ${state.host.name}.`}
          </div>
          <button type="button" className="primary" disabled={state.host.state.kind !== 'ready'}
            onClick={() => { page.send({ kind: 'start', ref }); }}>
            {state.exited ? 'Resume Session' : 'Start Session'}
          </button>
        </div>
      );
    }
    case 'host': return <HostPanel host={state.host} page={page} />;
    case 'refused': return <RefusedPanel state={state} page={page} />;
  }
}

function HostPanel({ host, page }: { host: HostRow; page: Page }): React.JSX.Element | null {
  const retry = <button type="button" className="plain" onClick={() => { page.send({ kind: 'reconnect', host: host.id }); }}>Retry Now</button>;
  const st = host.state;
  if (st.kind === 'connecting') {
    return <div className="panel"><div className="spinner" /><div className="panel-detail">{`${st.step}…`}</div></div>;
  }
  if (st.kind !== 'failed') return null;
  if (host.zellijProblem === null) {
    return (
      <div className="panel">
        <WarningOutline className="panel-icon warn" />
        <div className="panel-title">{hostPanelTexts.cantReach(host.name)}</div>
        <div className="panel-detail selectable">{st.message}</div>
        <div className="quiet">{hostPanelTexts.retrying}</div>
        {retry}
      </div>
    );
  }
  return (
    <div className="panel">
      <Box className="panel-icon warn" />
      <div className="panel-title">{hostPanelTexts.needsZellij(host.name)}</div>
      <div className="panel-detail selectable">{st.message}</div>
      {host.installing !== null ? (
        <div className="busy-line"><span className="mini-spinner" /><span className="panel-detail">{`Installing ${host.installing}…`}</span></div>
      ) : host.canInstallZellij ? (
        <>
          <button type="button" className="primary wide" onClick={() => { page.send({ kind: 'install', host: host.id, agent: null }); }}>
            {`Install zellij ${zellijVersion}`}
          </button>
          <div className="quiet note">{zellijInstallNote(false)}</div>
        </>
      ) : (
        <>
          <div className="panel-detail note">{hostPanelTexts.noBuild(host.system)}</div>
          {retry}
        </>
      )}
    </div>
  );
}

function RefusedPanel({ state, page }: { state: Extract<DetailState, { kind: 'refused' }>; page: Page }): React.JSX.Element {
  const { host, session } = state;
  const ref = session.ref;
  const clients = session.attach?.clients ?? null;
  const command = session.attach?.command ?? '';
  const [byHand, setByHand] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => { setCopied(false); }, 1500);
    return () => { clearTimeout(t); };
  }, [copied]);
  const busy = session.sharing;
  const keys = <><b>Ctrl o</b>, then <b>s</b>, then <b>Space</b>.</>;
  const tryAgain = <button type="button" className="plain small" onClick={() => { page.send({ kind: 'tryAgain', ref }); }}>Try Again</button>;
  return (
    <div className="panel refused">
      <LockScreen className="panel-icon warn" />
      <div className="panel-path">{session.item.displayPath ?? session.item.name}</div>
      <div className="panel-text">{refusedTexts.why}</div>
      {session.shareTried && !busy && <div className="problem">{refusedTexts.stillOff}</div>}
      <div className="busy-wrap">
        <button type="button" className="primary wide" disabled={busy || host.state.kind !== 'ready'}
          onClick={() => { page.request({ kind: 'turnOnSharing', ref }); }}>
          {busy ? 'Turning On Sharing…' : 'Turn On Sharing'}
        </button>
        {busy && <span className="mini-spinner beside" />}
      </div>
      <div className="quiet">{refusedTexts.how(clients)}</div>
      <button type="button" className="disclosure" aria-expanded={byHand} onClick={() => { setByHand(!byHand); }}>
        <Chevron size={12} className={byHand ? 'open' : ''} /> Do it by hand
      </button>
      {byHand && (
        <ol className="steps">
          {clients !== null && clients > 0 ? (
            <>
              <li>In the terminal attached to it, press {keys}</li>
              <li>Then click Try Again.</li>
            </>
          ) : (
            <>
              <li>
                {refusedTexts.openIt(clients)}
                <div className="command selectable">{command}</div>
                <div className="command-buttons">
                  <button type="button" className="plain small" onClick={() => { page.send({ kind: 'openInTerminal', ref }); }}><Terminal /> Open in Terminal</button>
                  <button type="button" className="plain small" onClick={() => { page.send({ kind: 'copyAttachCommand', ref }); setCopied(true); }}>
                    {copied ? <><Check /> Copied</> : <><Copy /> Copy</>}
                  </button>
                </div>
              </li>
              <li>Press {keys} Ctrl o, then d leaves it running.</li>
              <li>Click Try Again.</li>
            </>
          )}
          <div className="steps-action">{tryAgain}</div>
        </ol>
      )}
      <div className="quiet selectable">{refusedTexts.config(host.name)}</div>
    </div>
  );
}
