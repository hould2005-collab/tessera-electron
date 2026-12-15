// The conversation's page (M5): an agent tab's turns, the approval bar, the queue and the composer. It
// runs in a view of its own with no privileges (src/main/conversation-view.ts): what it shows
// comes from main, and all it can do is ask (src/core/conversation-page.ts). Copy, Branch and
// Edit are asks too (src/core/conversation-actions.ts); finding text (⌘F) and moving by turns
// are the page's own (src/core/conversation-find.ts). A block of HTML or SVG shows its preview
// (src/core/conversation-preview.ts, previews.ts), and pictures are drawn from main
// (src/core/conversation-pictures.ts); opening either in the viewer is an ask.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { agentTitles, emptyConversation, runningTurn, type AgentKind, type Conversation, type Item, type Picture, type Turn, type Waiting } from '../core/conversation';
import { branchNote, editHeld, editKey, editNote, rewindOffers } from '../core/conversation-actions';
import { conversationKey, findFieldKey, findLabel, findMatches, firstInView, stepMatch, turnJump, type FindPiece } from '../core/conversation-find';
import { AgentDrawing, agentHTML, codeFences, type DrawOptions } from '../core/conversation-markdown';
import { pictureName, pictureURL, pictureWhere } from '../core/conversation-pictures';
import { mathBudget } from '../core/markdown-math';
import { showBlock } from './previews';
import { approvesOnce, askView, composerHint, fileHref, withUnsent, type ComposerKey, type ConversationBridge, type ConversationHead, type ConversationUse, type QueueAct } from '../core/conversation-page';
import { fileStepKey } from '../core/app-keys';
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

/** A key as the page's decisions read it. */
const keyOf = (e: KeyboardEvent | React.KeyboardEvent): ComposerKey => {
  const n = 'nativeEvent' in e ? e.nativeEvent : e;
  return { key: n.key, metaKey: n.metaKey, ctrlKey: n.ctrlKey, altKey: n.altKey, shiftKey: n.shiftKey, isComposing: n.isComposing, repeat: n.repeat };
};

/** What a turn's rows may ask of main. The same object while the tab is shown, so turns aren't drawn again for it. */
interface TurnActs {
  /** The tab's key: a preview's and a picture's address name it. */
  tab: string;
  copy: (turn: string, item: string, block: number | null) => void;
  branch: (turn: string) => void;
  edit: (turn: string, text: string) => void;
  /** Text put in the composer, before what is there: an edit that can't go now isn't lost. */
  keep: (text: string) => void;
  /** Open in Viewer on a block's preview. */
  preview: (turn: string, item: string, block: number) => void;
  /** A picture clicked: its own `n`th of the item, or the agent's image at `src`. */
  picture: (turn: string, item: string, n: number | null, src: string | null) => void;
  used: (id: ConversationUse, via: 'key' | 'mouse') => void;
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
  /** What the page did by itself, said to main to count. */
  const used = useCallback((id: ConversationUse, via: 'key' | 'mouse') => { bridge.ask({ kind: 'used', tab, id, via }); }, [bridge, tab]);
  const acts = useMemo<TurnActs>(() => ({
    tab,
    copy: (turn, item, block) => { bridge.ask({ kind: 'copy', tab, turn, item, block }); },
    branch: (turn) => { bridge.ask({ kind: 'branch', tab, turn }); },
    edit: (turn, text) => { bridge.ask({ kind: 'edit', tab, turn, text }); },
    keep: (text) => { unsent(tab, text); },
    preview: (turn, item, block) => { bridge.ask({ kind: 'preview', tab, turn, item, block }); },
    picture: (turn, item, n, src) => { bridge.ask({ kind: 'picture', tab, turn, item, n, src }); },
    used,
  }), [bridge, tab, used]);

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

  // ⌥⌘→ ⌥⌘←, the viewer's next and previous file: main leaves them to this page, which asks for
  // the step out of its boxes (main takes it only for the key it saw, `fileStepTake`).
  useEffect(() => {
    const keys = (e: KeyboardEvent): void => {
      if (e.isComposing || e.defaultPrevented) return;
      const delta = fileStepKey({ code: e.code, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
      const t = e.target;
      if (delta === null || (t instanceof HTMLElement && (t.isContentEditable || t.closest('textarea, input') !== null))) return;
      e.preventDefault();
      bridge.ask({ kind: 'fileStep', tab, delta });
    };
    window.addEventListener('keydown', keys);
    return () => { window.removeEventListener('keydown', keys); };
  }, [bridge, tab]);

  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null && stick.current) el.scrollTop = el.scrollHeight;
  }, [conv, stick]);
  const find = useFind(scroller, conv, used);
  /** Away from the end: Jump to the End is offered. (What comes next stays at the end or not as `atEnd` finds it then.) */
  const [away, setAway] = useState(false);
  const toEnd = (): void => {
    const el = scroller.current;
    if (el === null) return;
    el.scrollTop = el.scrollHeight;
    used('conversation.jumpToEnd', 'mouse');
  };

  // ⌘F, ⌘G and ⇧⌘G, ⌥⌘↑ and ⌥⌘↓, wherever the keys are in the page.
  const { open: openFind, step: findStep } = find;
  useEffect(() => {
    const keys = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return;
      const what = conversationKey(keyOf(e));
      if (what === null) return;
      e.preventDefault();
      switch (what) {
        case 'find': openFind('key'); break;
        case 'findNext': case 'findPrevious': findStep(what === 'findPrevious', 'key'); break;
        case 'previousTurn': case 'nextTurn': {
          const el = scroller.current;
          if (el === null) break;
          const top = el.getBoundingClientRect().top;
          const tops = [...el.querySelectorAll('.c-turn')].map((t) => t.getBoundingClientRect().top - top + el.scrollTop);
          const to = turnJump(tops, el.scrollTop, el.scrollHeight - el.clientHeight, what === 'nextTurn');
          if (to === null) break;
          el.scrollTop = to;
          used(what === 'nextTurn' ? 'conversation.turn.next' : 'conversation.turn.previous', 'key');
          break;
        }
      }
    };
    window.addEventListener('keydown', keys);
    return () => { window.removeEventListener('keydown', keys); };
  }, [openFind, findStep, used]);

  // A prompt on its way counts as a turn running: what Branch and Edit count may still change.
  const offers = useMemo(() => rewindOffers(head.kind, conv, queue.sending), [head.kind, conv, queue.sending]);
  /** Why an edit already open can't be sent for now, or null when it can. */
  const held = useMemo(() => editHeld(head.kind, conv, queue.sending), [head.kind, conv, queue.sending]);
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
      {find.shown ? <FindBar find={find} /> : null}
      <div className="c-scroll-place">
        <div className="c-scroll" ref={scroller} onClick={clicked} onAuxClick={clicked} onScroll={() => { setAway(!atEnd()); }}>
          <div className="c-turns">
            {conv.dropped > 0 ? <div className="c-dropped">{`${String(conv.dropped)} earlier ${conv.dropped === 1 ? 'item' : 'items'} left out`}</div> : null}
            {conv.turns.length === 0 ? <div className="c-empty">{`Ask ${agent} to do something in ${head.folder}.`}</div> : null}
            {conv.turns.map((t, i) => {
              const edit = offers.edit?.turn === t.id ? offers.edit : null;
              return (
                <TurnView key={t.id} turn={t} send={send} acts={acts} last={i === conv.turns.length - 1} held={i === conv.turns.length - 1 ? held : null}
                  branch={offers.branch.has(t.id)} branchRefused={offers.branch.get(t.id) ?? null}
                  edit={edit?.text ?? null} editRefused={edit?.refused ?? null} />
              );
            })}
          </div>
        </div>
        {away ? <button type="button" className="c-jump" aria-label="Jump to the end" title="Jump to the end" onClick={toEnd}>↓</button> : null}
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

/** What the find field shows and does (`useFind`). */
interface Find {
  shown: boolean;
  query: string;
  label: string;
  /** How many times the field was asked for: each time it takes the keys. */
  opened: number;
  /** ⌘F: the field shown, its text chosen. */
  open: (via: 'key' | 'mouse') => void;
  close: () => void;
  search: (query: string) => void;
  /** ⌘G, ⇧⌘G: the next or previous match. */
  step: (back: boolean, via: 'key' | 'mouse') => void;
}

/** Elements whose text is a block of its own: a match doesn't run from one into the next. */
const blocks = 'p, li, pre, td, th, h1, h2, h3, h4, h5, h6, summary, blockquote, dt, dd, div, section';

/** The places `query` is in what the turns draw: the text, not the buttons or a box being typed in. */
function findRanges(root: Element, query: string): Range[] {
  const nodes: Text[] = [];
  const pieces: FindPiece[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // Not a block's code hidden under its preview.
    acceptNode: (n) => (n.parentElement?.closest('button, textarea, .previewing > pre') == null ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  let last: Element | null = null;
  for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
    if (!(n instanceof Text)) continue;
    const block = n.parentElement?.closest(blocks) ?? null;
    pieces.push({ text: n.data, apart: block !== last });
    nodes.push(n);
    last = block;
  }
  return findMatches(pieces, query).flatMap((m) => {
    const from = nodes[m.from.piece], to = nodes[m.to.piece];
    if (from === undefined || to === undefined) return [];
    const r = new Range();
    r.setStart(from, m.from.at);
    r.setEnd(to, m.to.at);
    return [r];
  });
}

/** Scrolls the match into view, a third of the way down, unless it is in view already. */
function reveal(el: HTMLElement | null, r: Range): void {
  if (el === null) return;
  const box = r.getBoundingClientRect(), view = el.getBoundingClientRect();
  if (box.top >= view.top + 8 && box.bottom <= view.bottom - 8) return;
  el.scrollTop += box.top - view.top - view.height / 3;
}

/**
 * ⌘F in the page: the matches marked with the CSS Custom Highlight API (no change to the
 * turns' nodes, nothing the policy refuses), the one shown marked apart and scrolled to. Marked
 * again as the conversation changes, keeping the one shown.
 */
function useFind(scroller: React.RefObject<HTMLDivElement | null>, conv: Conversation, used: (id: ConversationUse, via: 'key' | 'mouse') => void): Find {
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState({ index: -1, count: 0 });
  const ranges = useRef<Range[]>([]);
  const at = useRef(-1);
  /** The query, for what runs outside a draw. */
  const asked = useRef('');
  const [opened, setOpened] = useState(0);

  const show = useCallback((i: number, scroll: boolean) => {
    at.current = i;
    const r = ranges.current[i];
    CSS.highlights.set('c-find-now', r === undefined ? new Highlight() : new Highlight(r));
    if (scroll && r !== undefined) reveal(scroller.current, r);
    setFound({ index: i, count: ranges.current.length });
  }, [scroller]);

  /** Marks the matches; a new search (`fresh`) starts at what is in view. */
  const mark = useCallback((fresh: boolean) => {
    const el = scroller.current;
    const turns = el?.querySelector('.c-turns') ?? null;
    ranges.current = turns === null || asked.current === '' ? [] : findRanges(turns, asked.current);
    CSS.highlights.set('c-find', new Highlight(...ranges.current));
    if (!fresh) { show(Math.min(at.current, ranges.current.length - 1), false); return; }
    show(firstInView(ranges.current.map((r) => r.getBoundingClientRect().top), el?.getBoundingClientRect().top ?? 0), true);
  }, [scroller, show]);

  const open = useCallback((via: 'key' | 'mouse') => {
    setShown(true);
    setOpened((n) => n + 1);
    // The last search again, from what is in view now.
    if (asked.current !== '') mark(at.current === -1);
    used('conversation.find', via);
  }, [mark, used]);
  const close = useCallback(() => {
    setShown(false);
    ranges.current = [];
    at.current = -1;
    CSS.highlights.delete('c-find');
    CSS.highlights.delete('c-find-now');
  }, []);
  const search = useCallback((q: string) => {
    asked.current = q;
    setQuery(q);
    mark(true);
  }, [mark]);
  const step = useCallback((back: boolean, via: 'key' | 'mouse') => {
    if (asked.current === '') { open(via); return; }
    if (!shown) { setShown(true); mark(false); }
    show(stepMatch(at.current, ranges.current.length, back), true);
    // Counted only when there was a match to go to.
    if (ranges.current.length > 0) used(back ? 'conversation.findMatch.previous' : 'conversation.findMatch.next', via);
  }, [open, shown, mark, show, used]);

  // The turns changed: marked again once they settle.
  useEffect(() => {
    if (!shown || asked.current === '') return;
    const t = setTimeout(() => { mark(false); }, 100);
    return () => { clearTimeout(t); };
  }, [conv, shown, mark]);
  // Another tab's page has none of these.
  useEffect(() => () => { CSS.highlights.delete('c-find'); CSS.highlights.delete('c-find-now'); }, []);

  return { shown, query, label: findLabel(query, found.index, found.count), opened, open, close, search, step };
}

/** The find field, over the turns: Return and ⇧Return go through the matches, Esc closes it. */
function FindBar({ find }: { find: Find }): React.JSX.Element {
  const field = useRef<HTMLInputElement>(null);
  // It takes the keys each time it is asked for, its text chosen to type over.
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [find.opened]);
  const done = (): void => {
    find.close();
    document.querySelector<HTMLTextAreaElement>('.c-composer .c-input')?.focus();
  };
  return (
    <div className="c-find" role="search">
      <input ref={field} className="c-find-input" type="text" value={find.query} placeholder="Find in the conversation" spellCheck={false}
        aria-label="Find in the conversation"
        onChange={(e) => { find.search(e.target.value); }}
        onKeyDown={(e) => {
          const k = findFieldKey(keyOf(e));
          if (k === null) return;
          // Esc here closes the field: it isn't Stop.
          e.preventDefault();
          if (k === 'close') done(); else find.step(k === 'previous', 'key');
        }} />
      <span className="c-find-count" aria-live="polite">{find.label}</span>
      <button type="button" className="c-find-step" aria-label="Previous match" title="Previous match (⇧⌘G)" onClick={() => { find.step(true, 'mouse'); }}>↑</button>
      <button type="button" className="c-find-step" aria-label="Next match" title="Next match (⌘G)" onClick={() => { find.step(false, 'mouse'); }}>↓</button>
      <button type="button" className="c-find-done" onClick={done}>Done</button>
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

const TurnView = memo(function TurnView({ turn, send, acts, last, held, branch, branchRefused, edit, editRefused }: {
  turn: Turn; send: (text: string) => void; acts: TurnActs;
  /** The conversation's last turn: an edit of its prompt may go. */
  last: boolean;
  /** Why an edit already open can't be sent for now (a turn running, a prompt on its way), or null when it can: the last turn's only. */
  held: string | null;
  /** Branch shown on this turn, and why it is refused (null when it may). */
  branch: boolean; branchRefused: string | null;
  /** The prompt to edit and send in its place, when that is offered (the last turn's), and why it is refused. */
  edit: string | null; editRefused: string | null;
}): React.JSX.Element {
  const prompt = turn.items.find((i) => i.kind === 'user');
  const [editing, setEditing] = useState(false);
  // Worked out again only when the turn changes (TurnView is drawn again only then).
  const changes = turnChanges(turn);
  return (
    <section className="c-turn">
      {lookRuns(turn.items).map((p) => {
        if (p.kind !== 'item') return <LookRow key={`looks:${p.id}`} run={p} />;
        const i = p.item;
        if (i.kind === 'agent') return <AgentItem key={i.id} item={i} turnId={turn.id} acts={acts} />;
        // An image it looked at, made or was given: in view, under its row.
        if (i.kind === 'tool' && i.pictures !== undefined) {
          return (
            <div key={i.id} className="c-pictured">
              <ItemView item={i} />
              <Pictures pictures={i.pictures} turn={turn.id} item={i.id} acts={acts} />
            </div>
          );
        }
        if (i.kind !== 'user') return <ItemView key={i.id} item={i} />;
        // Open while it can't go for now, keeping what is written; once the turn isn't the last, that goes to the composer.
        if (editing && i === prompt) {
          return (
            <EditPrompt key={i.id} text={edit ?? i.text} why={held} gone={!last}
              cancel={() => { setEditing(false); }} keep={acts.keep}
              send={(text) => { setEditing(false); acts.edit(turn.id, text); }} />
          );
        }
        // What the person attached, over their words.
        const attached = i.pictures === undefined ? null : <Pictures key={`${i.id}:pictures`} pictures={i.pictures} turn={turn.id} item={i.id} acts={acts} mine />;
        const bubble = i.text === '' && attached !== null ? null : <div key={i.id} className="c-user"><Cut n={i.cut} />{i.text}</div>;
        if (i !== prompt || edit === null) return attached === null ? bubble : <div key={i.id} className="c-user-pictured">{attached}{bubble}</div>;
        return (
          <div key={i.id} className="c-user-pictured">
            {attached}
            <div className="c-user-row">
              <button type="button" className="c-edit-prompt" disabled={editRefused !== null} title={editRefused ?? 'Edit this prompt and send it again'}
                onClick={() => { setEditing(true); }}>Edit</button>
              {bubble}
            </div>
          </div>
        );
      })}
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
      {branch ? <BranchRow refused={branchRefused} branch={() => { acts.branch(turn.id); }} /> : null}
    </section>
  );
});

/** Branch, which says first what it does: a new conversation, the files as they are. Refused, it says why. */
function BranchRow({ refused, branch }: { refused: string | null; branch: () => void }): React.JSX.Element {
  const [asking, setAsking] = useState(false);
  if (!asking || refused !== null) {
    return (
      <div className="c-turn-actions">
        <button type="button" className="c-branch" disabled={refused !== null} title={refused ?? 'A new conversation from this turn'}
          onClick={() => { setAsking(true); }}>Branch</button>
      </div>
    );
  }
  return (
    <div className="c-branch-ask" role="group" aria-label="Branch">
      <span>{branchNote}</span>
      <button type="button" onClick={() => { setAsking(false); }}>Cancel</button>
      <button type="button" className="primary" onClick={() => { setAsking(false); branch(); }}>Branch</button>
    </div>
  );
}

/**
 * The last prompt, being edited: Return sends it in place of its turn, Esc leaves it as it
 * was. While it can't go (`why`), Send waits; once its turn is no longer the last (`gone`),
 * it closes, and what was written, if changed, goes to the composer.
 */
function EditPrompt({ text, why, gone, cancel, send, keep }: {
  text: string; why: string | null; gone: boolean; cancel: () => void; send: (text: string) => void; keep: (text: string) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(text);
  const [first] = useState(text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    if (!gone) return;
    // Untouched, it is the prompt already sent: nothing to keep.
    if (draft !== first && draft.trim() !== '') keep(draft);
    cancel();
  }, [gone, draft, first, keep, cancel]);
  // As tall as its text, up to a third of the page.
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(el.scrollHeight, Math.round(window.innerHeight / 3)))}px`;
  }, [draft]);
  const go = (): void => { if (why === null && draft.trim() !== '') send(draft); };
  return (
    <div className="c-editing" role="group" aria-label="Edit the prompt">
      <textarea ref={box} className="c-input" rows={1} value={draft} spellCheck={false} aria-label="The prompt"
        onChange={(e) => { setDraft(e.target.value); }}
        onKeyDown={(e) => {
          const k = editKey(keyOf(e));
          if (k === null) return;
          // Esc here isn't Stop.
          e.preventDefault();
          if (k === 'send') go(); else cancel();
        }} />
      <div className={`c-editing-note${why === null ? '' : ' held'}`}>{why ?? editNote}</div>
      <div className="c-editing-buttons">
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="button" className="primary" disabled={why !== null || draft.trim() === ''} onClick={go}>Send</button>
      </div>
    </div>
  );
}

/** How long Copy says Copied. */
const copiedMs = 1500;

/**
 * The agent's message, with Copy (its Markdown) under it, and Copy on each block of code in
 * it (drawn with the Markdown, `agentHTML`): main copies either from the conversation it has.
 * A block of HTML or SVG that has ended has Code and Preview, and its preview Open in Viewer;
 * an image of a file in it is drawn, and opens in the viewer.
 */
const AgentItem = memo(function AgentItem({ item, turnId, acts }: {
  item: Item & { kind: 'agent' }; turnId: string; acts: TurnActs;
}): React.JSX.Element {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (copied === 0) return;
    const t = setTimeout(() => { setCopied(0); }, copiedMs);
    return () => { clearTimeout(t); };
  }, [copied]);
  /** The blocks showing their preview, by their place in the message. */
  const [previewing, setPreviewing] = useState<ReadonlySet<number>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const { tab } = acts;
  const draw = useMemo<DrawOptions>(() => ({ picture: (src) => pictureURL({ tab, turn: turnId, item: item.id, which: { src } }) }), [tab, turnId, item.id]);
  // After each draw, each block as its state says: one drawn again keeps its preview.
  const text = item.text;
  useLayoutEffect(() => {
    const blocks = [...(root.current?.querySelectorAll<HTMLElement>('.c-block') ?? [])];
    blocks.forEach((b, n) => {
      if (b.classList.contains('c-previewable')) showBlock(b, previewing.has(n), { tab, turn: turnId, item: item.id, block: n }, () => codeFences(text)[n]?.content ?? null);
    });
  });
  // An image of a file that can't be drawn (gone, or not an image) is its name. `error` doesn't bubble.
  useEffect(() => {
    const el = root.current;
    if (el === null) return;
    const failed = (e: Event): void => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.classList.contains('c-md-picture')) return;
      const name = document.createElement('span');
      name.className = 'c-image';
      name.title = `Couldn’t show ${img.title}`;
      name.textContent = `[image: ${img.alt}]`;
      img.replaceWith(name);
    };
    el.addEventListener('error', failed, true);
    return () => { el.removeEventListener('error', failed, true); };
  }, []);
  const clicked = (e: React.MouseEvent<HTMLDivElement>): void => {
    const t = e.target instanceof Element ? e.target : null;
    const blockOf = (b: Element | null | undefined): number => [...e.currentTarget.querySelectorAll('.c-block')].indexOf(b?.closest('.c-block') ?? e.currentTarget);
    // A click from Return or Space on a button has no count of clicks.
    const via = e.detail === 0 ? 'key' : 'mouse';
    const picture = t?.closest('img.c-md-picture');
    if (picture instanceof HTMLImageElement) {
      // Not the link it may be in: the picture opens.
      e.preventDefault();
      e.stopPropagation();
      acts.picture(turnId, item.id, null, picture.dataset.src ?? '');
      return;
    }
    const b = t?.closest('.c-copy-block, .c-switch-code, .c-switch-preview, .c-open-preview');
    if (b == null) return;
    const n = blockOf(b);
    if (b.classList.contains('c-open-preview')) { acts.preview(turnId, item.id, n); return; }
    if (b.classList.contains('c-copy-block')) {
      acts.copy(turnId, item.id, [...e.currentTarget.querySelectorAll('.c-copy-block')].indexOf(b));
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = 'Copy'; }, copiedMs);
      return;
    }
    const on = b.classList.contains('c-switch-preview');
    if (previewing.has(n) === on) return;
    const next = new Set(previewing);
    if (on) next.add(n); else next.delete(n);
    setPreviewing(next);
    acts.used(on ? 'conversation.showPreview' : 'conversation.showCode', via);
  };
  return (
    <div className="c-agent" onClick={clicked} ref={root}>
      <Cut n={item.cut} />
      <AgentText text={item.text} running={item.status === 'running'} draw={draw} />
      {item.text.trim() === '' ? null : (
        <div className="c-actions">
          <button type="button" className="c-copy" title="Copy the message as Markdown" onClick={() => { acts.copy(turnId, item.id, null); setCopied((n) => n + 1); }}>
            {copied > 0 ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
    </div>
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

/**
 * A row of pictures: each drawn from main as it comes into view, opening in the viewer when
 * clicked. One that can't be drawn (a file gone, data too large to keep, a web address, which is
 * never loaded) is its name.
 */
function Pictures({ pictures, turn, item, acts, mine = false }: {
  pictures: readonly Picture[]; turn: string; item: string; acts: TurnActs; mine?: boolean;
}): React.JSX.Element {
  return (
    <div className={`c-pictures${mine ? ' mine' : ''}`}>
      {pictures.map((p, n) => (
        <Thumb key={String(n)} picture={p} url={pictureURL({ tab: acts.tab, turn, item, which: { n } })} open={() => { acts.picture(turn, item, n, null); }} />
      ))}
    </div>
  );
}

function Thumb({ picture, url, open }: { picture: Picture; url: string; open: () => void }): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  const name = pictureName(picture);
  const where = pictureWhere(picture);
  if (failed || picture.kind === 'web' || (picture.kind === 'data' && picture.data === '')) {
    return <span className="c-picture-name" title={failed ? `Couldn’t show ${where}` : where}>{picture.kind === 'web' ? `[image: ${name}]` : name}</span>;
  }
  return (
    <button type="button" className="c-picture" title={where} aria-label={`Open ${name} in the viewer`} onClick={open}>
      <img src={url} alt={name} loading="lazy" onError={() => { setFailed(true); }} />
    </button>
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
    // A turn draws it as `AgentItem`, with its Copy.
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
 * The agent's Markdown. Raw HTML in it is escaped, and an image is drawn only from the app's
 * address for a file (conversation-markdown.ts). While it is written, what has settled is drawn
 * once and kept, so it can be selected and isn't drawn again with every word; only the rest is
 * (`AgentDrawing`). Without `draw`, as ItemView draws a message, its images are words.
 */
function AgentText({ text, running, draw = {} }: { text: string; running: boolean; draw?: DrawOptions }): React.JSX.Element {
  const [drawing] = useState(() => new AgentDrawing());
  if (!running) return <div className="c-md" dangerouslySetInnerHTML={{ __html: agentHTML(text, mathBudget(), { ...draw, previews: true }) }} />;
  const { parts, rest } = drawing.draw(text, draw);
  return (
    <div className="c-md">
      {parts.map((html, n) => <SettledPart key={String(n)} html={html} />)}
      <div className="c-md-part" dangerouslySetInnerHTML={{ __html: rest }} />
    </div>
  );
}

/** A block that has ended: drawn once, its nodes kept as words come after it. */
const SettledPart = memo(function SettledPart({ html }: { html: string }): React.JSX.Element {
  return <div className="c-md-part" dangerouslySetInnerHTML={{ __html: html }} />;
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
