// The conversation's page (M5): an agent tab's turns, the approval bar, the queue and the composer. It
// runs in a view of its own with no privileges (src/main/conversation-view.ts): what it shows
// comes from main, and all it can do is ask (src/core/conversation-page.ts).

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { agentTitles, emptyConversation, runningTurn, type AgentKind, type Conversation, type Item, type Turn, type Waiting } from '../core/conversation';
import { agentHTML, settledParts } from '../core/conversation-markdown';
import { approvesOnce, askView, composerHint, fileHref, withUnsent, type ConversationBridge, type ConversationHead, type QueueAct } from '../core/conversation-page';
import { applyPatch } from '../core/conversation-patch';
import { planLine, type PlanLine } from '../core/plan-line';
import { turnChanges, type ChangedFile, type TurnChanges } from '../core/turn-changes';
import { lookRuns, type LookRun } from '../core/look-runs';
import { noQueue, sendNowTitle, type QueueView } from '../core/prompt-queue';

/** Close enough to the end that new text keeps it in view. */
const stickPx = 40;

/**
 * Whether what comes next keeps the end in view: measured as each change arrives, before it is
 * drawn, since a fold opened or the composer grown since the last scroll may have moved the
 * end away.
 */
function atEnd(): boolean {
  const el = document.querySelector('.c-scroll');
  return el === null || el.scrollHeight - el.scrollTop - el.clientHeight < stickPx;
}

export function ConversationPage({ bridge }: { bridge: ConversationBridge }): React.JSX.Element | null {
  const [head, setHead] = useState<ConversationHead | null>(null);
  const [conv, setConv] = useState<Conversation>(emptyConversation);
  const [queue, setQueue] = useState<QueueView>(noQueue);
  const had = useRef<{ seq: number; conv: Conversation; tab: string | null }>({ seq: 0, conv: emptyConversation, tab: null });
  /** Kept at the end while it was there; left where the person scrolled to otherwise. */
  const stick = useRef(true);
  useEffect(() => {
    const stop = bridge.onShow((m) => {
      switch (m.kind) {
        case 'none':
          had.current = { seq: 0, conv: emptyConversation, tab: null };
          setHead(null);
          setConv(emptyConversation);
          setQueue(noQueue);
          break;
        case 'show':
          // Another tab starts at its end.
          stick.current = m.head.tab !== had.current.tab || atEnd();
          // Its queue comes next, if it has one; not the last tab's meanwhile.
          if (m.head.tab !== had.current.tab) setQueue(noQueue);
          had.current = { seq: m.seq, conv: m.conversation, tab: m.head.tab };
          setHead(m.head);
          setConv(m.conversation);
          break;
        case 'queue': if (m.tab === had.current.tab) setQueue(m.queue); break;
        case 'head': if (m.head.tab === had.current.tab) setHead(m.head); break;
        case 'unsent': unsent(m.tab, m.text); break;
        case 'patch': {
          const next = m.seq === had.current.seq + 1 ? applyPatch(had.current.conv, m.patch) : null;
          // Lost track: the whole of it again.
          if (next === null) { had.current = { ...had.current, seq: -1 }; bridge.ask({ kind: 'ready' }); break; }
          had.current = { ...had.current, seq: m.seq, conv: next };
          stick.current = atEnd();
          setConv(next);
          break;
        }
      }
    });
    bridge.ask({ kind: 'ready' });
    return stop;
  }, [bridge]);
  if (head === null) return null;
  return <Shown key={head.tab} head={head} conv={conv} queue={queue} bridge={bridge} stick={stick} />;
}

function Shown({ head, conv, queue, bridge, stick }: {
  head: ConversationHead; conv: Conversation; queue: QueueView; bridge: ConversationBridge; stick: React.RefObject<boolean>;
}): React.JSX.Element {
  const tab = head.tab;
  const agent = agentTitles[head.kind];
  const working = runningTurn(conv) !== undefined;
  const plan = useMemo(() => planLine(conv), [conv]);
  // Kept here, not in the line: open stays open while a plan goes for a moment and comes back.
  const [planOpen, setPlanOpen] = useState(false);
  /** Whether the turns were at their end as the plan opened or shut: they stay there. */
  const planFollow = useRef(false);
  const first = conv.waiting[0];
  // The question's buttons, and ⌘Return, wait a moment (`armMs`) after it comes to the front,
  // and again after the page comes back into view or gets the keys (the viewer filling the
  // window, another app): a click or a key meant for something else doesn't answer it unread.
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  // Set at once, not when React next draws: a key straight after the focus is still too soon.
  const calmUntil = useRef(0);
  useEffect(() => {
    const again = (): void => { calmUntil.current = performance.now() + armMs; setShown((n) => n + 1); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, []);
  const firstKey = first?.key;
  useEffect(() => {
    if (firstKey === undefined) return;
    const t = setTimeout(() => { if (document.visibilityState === 'visible') setArmedKey(firstKey); }, armMs);
    return () => { clearTimeout(t); setArmedKey(null); };
  }, [firstKey, shown]);
  const armed = firstKey !== undefined && armedKey === firstKey;
  const answer = useCallback((approve: boolean, via: 'key' | 'mouse') => {
    if (firstKey !== undefined && performance.now() >= calmUntil.current) bridge.ask({ kind: 'answer', tab, key: firstKey, approve, via });
  }, [bridge, tab, firstKey]);
  const send = useCallback((text: string) => { bridge.ask({ kind: 'send', tab, text }); }, [bridge, tab]);
  const interrupt = useCallback((via: 'key' | 'mouse') => { bridge.ask({ kind: 'interrupt', tab, via }); }, [bridge, tab]);

  // Esc or ⌘. stops the turn, wherever the keys are in the page; not while an input method composes.
  useEffect(() => {
    const keys = (e: KeyboardEvent): void => {
      if (e.isComposing || e.defaultPrevented) return;
      const esc = e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      const dot = e.key === '.' && e.metaKey && !e.ctrlKey && !e.altKey;
      if (!esc && !dot) return;
      e.preventDefault();
      if (working) interrupt('key');
    };
    window.addEventListener('keydown', keys);
    return () => { window.removeEventListener('keydown', keys); };
  }, [working, interrupt]);

  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null && stick.current) el.scrollTop = el.scrollHeight;
  }, [conv, stick]);
  // The plan opening takes room from the turns: what was at their end stays in view.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null && planFollow.current) el.scrollTop = el.scrollHeight;
    planFollow.current = false;
  }, [planOpen]);

  const clicked = (e: React.MouseEvent): void => {
    const a = e.target instanceof Element ? e.target.closest('a') : null;
    if (a === null) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (href !== null && e.button === 0) bridge.ask({ kind: 'link', tab, href });
  };

  return (
    <div className="c-page">
      <header className="c-head">
        <div className="c-title">{head.title === '' ? `New ${agent} conversation` : head.title}</div>
        <div className="c-where">{`${agent} · ${head.folder} · ${head.host}`}</div>
      </header>
      {/* A new offer, or none, starts unasked. */}
      <LinkNote key={JSON.stringify(head.startAgain)} head={head} startAgain={() => { bridge.ask({ kind: 'startAgain', tab }); }} />
      <div className="c-scroll" ref={scroller} onClick={clicked} onAuxClick={clicked}>
        <div className="c-turns">
          {conv.dropped > 0 ? <div className="c-dropped">{`${String(conv.dropped)} earlier ${conv.dropped === 1 ? 'item' : 'items'} left out`}</div> : null}
          {conv.turns.length === 0 ? <div className="c-empty">{`Ask ${agent} to do something in ${head.folder}.`}</div> : null}
          {conv.turns.map((t) => <TurnView key={t.id} turn={t} send={send} />)}
        </div>
      </div>
      {plan === null ? null : (
        <PlanBar plan={plan} open={planOpen} toggle={(open) => { setPlanOpen(open); }} willToggle={() => { planFollow.current = atEnd(); }} />
      )}
      {first === undefined ? null : (
        // One question at a time, each in a bar of its own: a new one starts at its top, its
        // buttons waiting a moment, never with the last one's scroll.
        <div className="c-asks" key={first.key}>
          <AskBar waiting={first} host={head.host} armed={armed} answer={answer} />
          {conv.waiting.length > 1 ? <div className="c-ask-more">{`${String(conv.waiting.length - 1)} more waiting`}</div> : null}
        </div>
      )}
      {queue.rows.length === 0 ? null : (
        <QueueRows queue={queue} title={sendNowTitle(head.kind, working)}
          act={(id, act) => { bridge.ask({ kind: 'queued', tab, id, act }); }} />
      )}
      {/* Between turns, with one of the queue on its way, a prompt is queued too. */}
      <Composer key={tab} tab={tab} kind={head.kind} working={working} queues={working || queue.sending} send={send} interrupt={interrupt}
        approve={armed ? () => { answer(true, 'key'); } : null} />
    </div>
  );
}

/**
 * Where the tab's agent stands, when that isn't simply running: starting, or why it stopped,
 * with what it last wrote; and, where it won't go on by itself, Start Again, which asks first
 * when other tabs share its program.
 */
function LinkNote({ head, startAgain }: { head: ConversationHead; startAgain: () => void }): React.JSX.Element | null {
  const [asking, setAsking] = useState(false);
  const offer = head.startAgain;
  const note = offer?.note ?? head.link;
  if (note === null) return null;
  return (
    <div className="c-link" role="status">
      <div className="c-link-line">
        <span>{note}</span>
        {offer === null || asking ? null : (
          <button type="button" className="c-again-start" onClick={() => { if (offer.ask === null) startAgain(); else setAsking(true); }}>Start Again</button>
        )}
      </div>
      {head.words === null ? null : <pre className="c-words">{head.words}</pre>}
      {offer === null || !asking || offer.ask === null ? null : (
        <div className="c-link-ask">
          <span>{offer.ask}</span>
          <button type="button" onClick={() => { setAsking(false); }}>Cancel</button>
          <button type="button" className="primary" onClick={() => { setAsking(false); startAgain(); }}>Start Again</button>
        </div>
      )}
    </div>
  );
}

/**
 * The last turn's newest plan, as a line that opens to its steps: in view while the turn runs
 * on below it. Open or not, it stays so as the plan changes.
 */
const PlanBar = memo(function PlanBar({ plan, open, toggle, willToggle }: {
  plan: PlanLine; open: boolean; toggle: (open: boolean) => void; willToggle: () => void;
}): React.JSX.Element {
  return (
    <details className={`c-planline${plan.live ? ' live' : ''}`} open={open} onToggle={(e) => { toggle(e.currentTarget.open); }}>
      <summary onClick={willToggle}><span>{plan.summary}</span></summary>
      {open ? (
        <div className="c-planline-body">
          {plan.text === '' ? null : <div className="c-planline-text">{plan.text}</div>}
          {plan.steps.length === 0 ? null : (
            <ol>{plan.steps.map((s, n) => <li key={String(n)} className={s.status}>{s.step}</li>)}</ol>
          )}
        </div>
      ) : null}
    </details>
  );
// Drawn again only when what it shows changes, not with every word of the turn.
}, (a, b) => a.open === b.open && a.plan.summary === b.plan.summary && a.plan.live === b.plan.live && a.plan.steps === b.plan.steps && a.plan.text === b.plan.text);

/** Prompts waiting for the turn to end, first to go at the top. */
function QueueRows({ queue, title, act }: { queue: QueueView; title: string; act: (id: number, act: QueueAct) => void }): React.JSX.Element {
  return (
    <div className="c-queue" role="list" aria-label="Queued prompts">
      {queue.note === null ? null : <div className="c-queue-note" role="status">{queue.note}</div>}
      {queue.rows.map((r, n) => (
        <div key={r.id} className="c-queued" role="listitem">
          <div className="c-queued-text">{r.text}</div>
          <div className="c-queued-buttons">
            {n === 0 ? <button type="button" className="c-now" title={title} disabled={queue.sending} onClick={() => { act(r.id, 'now'); }}>Send Now</button> : null}
            <button type="button" className="c-edit" title="Back into the box below" onClick={() => { act(r.id, 'edit'); }}>Edit</button>
            <button type="button" className="c-remove" onClick={() => { act(r.id, 'remove'); }}>Remove</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Drafts kept while another tab is shown. */
const drafts = new Map<string, string>();
/** The composer on screen, told of a prompt that didn't go or is to be edited. */
const composers = new Map<string, (text: string) => void>();

/** A prompt back from main goes to its tab's composer, before what is there now. */
function unsent(tab: string, text: string): void {
  const shown = composers.get(tab);
  if (shown !== undefined) shown(text);
  else drafts.set(tab, withUnsent(drafts.get(tab) ?? '', text));
}

function Composer({ tab, kind, working, queues, send, interrupt, approve }: {
  tab: string; kind: AgentKind; working: boolean; queues: boolean; send: (text: string) => void; interrupt: (via: 'key' | 'mouse') => void;
  /** Approve Once for the question shown; null until its buttons are armed. */
  approve: (() => void) | null;
}): React.JSX.Element {
  const [text, setText] = useState(() => drafts.get(tab) ?? '');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => { if (text === '') drafts.delete(tab); else drafts.set(tab, text); }, [tab, text]);
  useEffect(() => {
    composers.set(tab, (back) => { setText((now) => withUnsent(now, back)); box.current?.focus(); });
    return () => { composers.delete(tab); };
  }, [tab]);
  // As tall as its text, up to a third of the page.
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(el.scrollHeight, Math.round(window.innerHeight / 3)))}px`;
  }, [text]);
  const go = (): void => {
    // While a turn runs, main puts it in the queue.
    if (text.trim() === '') return;
    send(text);
    setText('');
  };
  return (
    <div className="c-composer">
      <textarea ref={box} className="c-input" rows={1} value={text} spellCheck={false}
        placeholder={composerHint(kind, queues)}
        onChange={(e) => { setText(e.target.value); }}
        onKeyDown={(e) => {
          const k = { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, repeat: e.repeat };
          if (approve !== null && approvesOnce(k, text, true)) {
            e.preventDefault();
            approve();
            return;
          }
          // Return sends; ⇧Return is a new line; an input method composing keeps its Return.
          if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          go();
        }} />
      {working ? <button type="button" className="c-stop" title="Stop (Esc)" onClick={() => { interrupt('mouse'); }}>Stop</button> : null}
      <button type="button" className="c-send" title={queues ? 'Queue (Return)' : 'Send (Return)'} disabled={text.trim() === ''} onClick={go}>{queues ? 'Queue' : 'Send'}</button>
    </div>
  );
}

const TurnView = memo(function TurnView({ turn, send }: { turn: Turn; send: (text: string) => void }): React.JSX.Element {
  const prompt = turn.items.find((i) => i.kind === 'user');
  // Worked out again only when the turn changes (TurnView is drawn again only then).
  const changes = turnChanges(turn);
  return (
    <section className="c-turn">
      {lookRuns(turn.items).map((p) => (p.kind === 'item' ? <ItemView key={p.item.id} item={p.item} /> : <LookRow key={`looks:${p.id}`} run={p} />))}
      {changes === null ? null : <ChangesRow changes={changes} />}
      {turn.state === 'running' ? <div className="c-working"><span className="mini-spinner" />Working…</div> : null}
      {turn.state === 'interrupted' ? <div className="c-end">Stopped.</div> : null}
      {turn.state === 'failed' || turn.state === 'cutOff' ? (
        <div className="c-end error">
          {turn.state === 'cutOff' ? 'Cut off: the connection went.' : turn.error ?? 'It failed.'}
          {/* Not a prompt cut short to fit: that isn't what was sent. */}
          {prompt?.kind === 'user' && prompt.cut === 0 && prompt.text.trim() !== ''
            ? <button type="button" className="c-again" onClick={() => { send(prompt.text); }}>Send Again</button> : null}
        </div>
      ) : null}
    </section>
  );
});

/** Reads, listings and searches in a row, as one: "Read 4 files, 2 searches", opening to each. */
function LookRow({ run }: { run: LookRun }): React.JSX.Element {
  const end = run.running ? 'running' : run.failed > 0 ? `${String(run.failed)} failed` : '';
  return (
    <Fold className="c-looks" status={run.failed > 0 && !run.running ? 'failed' : undefined} summary={<><span>{run.line}</span><span className="c-status">{end}</span></>}>
      {run.items.map((i) => <ItemView key={i.id} item={i} />)}
    </Fold>
  );
}

/** +12 −4, coloured as a diff's lines are. */
function Counts({ added, removed }: { added: number; removed: number }): React.JSX.Element {
  return <span className="c-counts"><span className="add">{`+${String(added)}`}</span> <span className="del">{`\u2212${String(removed)}`}</span></span>;
}

/**
 * What the turn changed, at its end: "3 files changed +12 −4", opening to the files, each to
 * its diff. A file's name is a link, followed as one in the agent's text is.
 */
function ChangesRow({ changes }: { changes: TurnChanges }): React.JSX.Element {
  const n = changes.files.length;
  return (
    <Fold className="c-changes" summary={<><span>{`${String(n)} ${n === 1 ? 'file' : 'files'} changed`}</span><Counts added={changes.added} removed={changes.removed} /></>}>
      {changes.cut > 0 ? <div className="c-cut">{`${changes.cut.toLocaleString('en-US')} characters of the diffs left out, for size; the counts are of the rest.`}</div> : null}
      {changes.files.map((f) => <ChangedFileView key={f.path} file={f} />)}
    </Fold>
  );
}

function ChangedFileView({ file: f }: { file: ChangedFile }): React.JSX.Element {
  const name = f.path.split('/').at(-1) ?? f.path;
  const how = f.change === 'add' ? 'added' : f.change === 'delete' ? 'deleted' : f.movedTo === null ? null : `moved to ${f.movedTo}`;
  // Where it is now, which its name opens; a file deleted is nowhere.
  const now = f.movedTo ?? f.path;
  const diffs = f.diffs.filter((d) => d.trim() !== '');
  return (
    <Fold className="c-changed" summary={
      <>
        {f.change === 'delete'
          ? <span className="c-changed-name gone" title={f.path}>{name}</span>
          : <a className="c-changed-name" href={fileHref(now)} title={now}>{name}</a>}
        {how === null ? null : <span className="c-changed-how" title={how}>{how}</span>}
        <Counts added={f.added} removed={f.removed} />
      </>
    }>
      {diffs.length === 0 ? <div className="c-meta">No lines changed.</div> : null}
      {diffs.map((d, i) => <Diff key={String(i)} text={d.replace(/\n+$/, '')} />)}
    </Fold>
  );
}

/** "123 characters left out above." */
function Cut({ n }: { n: number }): React.JSX.Element | null {
  return n > 0 ? <div className="c-cut">{`${n.toLocaleString('en-US')} characters left out above.`}</div> : null;
}

const statusWords = { running: 'running', done: '', failed: 'failed', declined: 'declined' } as const;

const ItemView = memo(function ItemView({ item }: { item: Item }): React.JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return <div className="c-user"><Cut n={item.cut} />{item.text}</div>;
    case 'agent':
      return (
        <div className="c-agent">
          <Cut n={item.cut} />
          <AgentText text={item.text} running={item.status === 'running'} />
        </div>
      );
    case 'reasoning':
      return item.text.trim() === '' ? null : <Fold summary="Thinking" className="c-reasoning"><Cut n={item.cut} /><div className="c-text">{item.text}</div></Fold>;
    case 'command': {
      const end = item.status === 'running' ? 'running' : item.exitCode === null ? statusWords[item.status] : `exit ${String(item.exitCode)}`;
      return (
        <Fold className="c-command" status={item.status} summary={<><code className="c-code">{firstLine(item.command)}</code><span className="c-status">{end}</span></>}>
          <div className="c-meta">{item.cwd}</div>
          <pre className="c-full">{item.command}</pre>
          <Cut n={item.cut} />
          {item.output === '' ? null : <pre className="c-output">{item.output}</pre>}
        </Fold>
      );
    }
    case 'fileChange': {
      const names = item.changes.map((c) => c.path.split('/').at(-1) ?? c.path).join(', ');
      return (
        <Fold className="c-files" status={item.status} summary={<><span>{`Changed ${item.changes.length === 1 ? names : `${String(item.changes.length)} files: ${names}`}`}</span><span className="c-status">{statusWords[item.status]}</span></>}>
          <Cut n={item.cut} />
          {item.changes.map((c, n) => (
            <div key={`${String(n)}:${c.path}`} className="c-file">
              <div className="c-meta">{`${c.change === 'add' ? 'Added' : c.change === 'delete' ? 'Deleted' : 'Changed'} ${c.path}${c.movedTo === null ? '' : ` → ${c.movedTo}`}`}</div>
              <Diff text={c.diff} />
            </div>
          ))}
        </Fold>
      );
    }
    case 'tool':
      return (
        <Fold className="c-tool" status={item.status} summary={<><span>{item.name}</span><span className="c-status">{statusWords[item.status]}</span></>}>
          {item.detail === '' ? null : <pre className="c-full">{item.detail}</pre>}
          <Cut n={item.cut} />
          {item.output === '' ? null : <pre className="c-output">{item.output}</pre>}
        </Fold>
      );
    case 'plan':
      return (
        <div className="c-plan">
          {item.text === '' ? null : <div className="c-text">{item.text}</div>}
          <ul>{item.steps.map((s, n) => <li key={String(n)} className={s.status}>{s.step}</li>)}</ul>
        </div>
      );
    case 'note':
      return <div className={`c-note${item.error ? ' error' : ''}`}>{item.text}</div>;
    // At the turn's end, with what else it changed (`ChangesRow`).
    case 'turnDiff':
      return null;
  }
});

/**
 * The agent's Markdown. Raw HTML in it is escaped, and images aren't loaded
 * (conversation-markdown.ts). While it is written, what has settled is drawn once and kept, so
 * it can be selected and isn't drawn again with every word; only the rest is.
 */
function AgentText({ text, running }: { text: string; running: boolean }): React.JSX.Element {
  if (!running) return <div className="c-md" dangerouslySetInnerHTML={{ __html: agentHTML(text) }} />;
  const { parts, rest } = settledParts(text);
  return (
    <div className="c-md">
      {parts.map((p, n) => <SettledPart key={String(n)} text={p} />)}
      <div className="c-md-part" dangerouslySetInnerHTML={{ __html: agentHTML(rest) }} />
    </div>
  );
}

/** A block that has ended: drawn once, its nodes kept as words come after it. */
const SettledPart = memo(function SettledPart({ text }: { text: string }): React.JSX.Element {
  return <div className="c-md-part" dangerouslySetInnerHTML={{ __html: agentHTML(text) }} />;
});

/** Folded until opened; what is in it is drawn only while open. */
function Fold({ summary, className, status, children }: {
  summary: React.ReactNode; className: string; status?: string; children: React.ReactNode;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <details className={`c-fold ${className}${status === undefined ? '' : ` ${status}`}`} open={open}
      onToggle={(e) => { setOpen(e.currentTarget.open); }}>
      <summary>{summary}</summary>
      {open ? <div className="c-fold-body">{children}</div> : null}
    </details>
  );
}

/** The most lines of a diff drawn before "Show All". */
const diffLines = 2000;

function Diff({ text }: { text: string }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const lines = text.split('\n');
  const shown = all ? lines : lines.slice(0, diffLines);
  return (
    <pre className="c-diff">
      {shown.map((l, n) => <span key={String(n)} className={diffClass(l)}>{`${l}\n`}</span>)}
      {shown.length < lines.length
        ? <button type="button" className="c-more" onClick={() => { setAll(true); }}>{`Show ${String(lines.length - shown.length)} More Lines`}</button> : null}
    </pre>
  );
}

function diffClass(line: string): string | undefined {
  if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  if (line.startsWith('@@')) return 'hunk';
  return undefined;
}

/** How long a new question's buttons wait: a second click meant for the last one doesn't answer it unread. */
const armMs = 600;

function AskBar({ waiting, host, armed, answer }: { waiting: Waiting; host: string; armed: boolean; answer: (approve: boolean, via: 'key' | 'mouse') => void }): React.JSX.Element {
  // The agent's words, shown as text: never Markdown, controls and bidi marks made visible. The
  // body in full, before the buttons: what is approved is never out of sight below them.
  const v = askView(waiting.ask, host);
  return (
    <div className="c-ask" role="group" aria-label={v.title}>
      <div className="c-ask-head">
        <div className="c-ask-title">{v.title}</div>
        {v.extent === null ? null : <div className="c-ask-extent">{v.extent}</div>}
      </div>
      {v.body === null ? null : <pre className="c-ask-body">{v.body}</pre>}
      {v.rows.length === 0 ? null : (
        <dl className="c-ask-rows">
          {v.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
        </dl>
      )}
      <div className="c-ask-buttons">
        <button type="button" className="c-deny" disabled={!armed} onClick={() => { answer(false, 'mouse'); }}>Deny</button>
        <button type="button" className="primary c-approve" title="Approve Once (⌘Return, with nothing typed)" disabled={!armed} onClick={() => { answer(true, 'mouse'); }}>Approve Once</button>
      </div>
    </div>
  );
}

function firstLine(s: string): string {
  const line = s.trim().split('\n')[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}
