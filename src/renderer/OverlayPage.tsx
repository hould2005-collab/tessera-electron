// The full-window overlay view: the palette (0.2's CommandPalette), the New Session, Add Host
// and Open File sheets, and the question on top (an alert, an install's OK, Remove Host, full
// access, a paste). Main shows the view while any of these is up and gives it the keys; the
// decisions are in core (palette, sheets, overlays), and the store answers what needs a host.

import { Fragment, useEffect, useRef, useState } from 'react';
import type { HostCheck, Intent, ScreenPath, Snapshot } from '../core/api';
import { isReady } from '../core/connection';
import { zellijInstallNote } from '../core/detail';
import * as F from '../core/folder-completion';
import { zellijVersion } from '../core/host-setup';
import { ghostText, parsePaletteInput } from '../core/navigation';
import { question, type Question } from '../core/overlays';
import * as P from '../core/palette';
import { displayPathForName } from '../core/session-name';
import * as Sh from '../core/sheets';
import { leaf, parent, sessionAgents, stateLabel, title } from '../core/sidebar';
import { sameRef } from '../core/store-rules';
import { trimWhitespace } from '../core/text';
import type { Page } from './bridge';
import { Check, Close, Doc, Folder, Laptop, Server, Warning } from './icons';
import { AgentGlyph, topAgent } from './Sidebar';

/** The overlay and the corner draw over the window: their pages have no background. */
export function useClearPage(): void {
  useEffect(() => { document.documentElement.classList.add('clear'); }, []);
}

export function OverlayPage({ page }: { page: Page }): React.JSX.Element {
  useClearPage();
  const s = page.snapshot;
  const q = question(s);
  const o = s.overlay;
  const asking = q !== null;
  const sheetKey = o === null ? 'none' : o.kind === 'palette' ? `palette${String(o.nonce)}` : o.kind;
  // The sheet's field takes the keys when it comes up, and again once a question over it goes.
  useEffect(() => {
    if (!asking) document.querySelector<HTMLElement>('.sheet [data-autofocus]')?.focus();
  }, [sheetKey, asking]);
  // Text typed as the view is shown can reach the page while its focus is nowhere (`strayKeyForField`).
  useEffect(() => {
    const stray = (e: KeyboardEvent): void => {
      if (asking || e.target !== document.body) return;
      if (!Sh.strayKeyForField({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, composing: e.isComposing })) return;
      document.querySelector<HTMLElement>('.sheet [data-autofocus]')?.focus();
    };
    document.addEventListener('keydown', stray, true);
    return () => { document.removeEventListener('keydown', stray, true); };
  }, [asking]);
  let sheet: React.JSX.Element | null = null;
  if (o !== null) {
    switch (o.kind) {
      case 'palette': sheet = <Palette key={sheetKey} page={page} seed={o.seed} />; break;
      case 'newSession': sheet = <NewSessionSheet key={sheetKey} page={page} first={o.host} />; break;
      case 'addHost': sheet = <AddHostSheet key={sheetKey} page={page} />; break;
      case 'openFile': sheet = <OpenFileSheet key={sheetKey} page={page} />; break;
    }
  }
  return (
    <div className="overlay-page">
      {/* A click beside the palette closes it, as clicking away from a menu would; the sheets wait for their buttons. */}
      <div className="backdrop" onMouseDown={() => { if (o?.kind === 'palette' && !asking) page.send({ kind: 'closeOverlay' }); }} />
      <div className="overlay-strip drag" />
      {sheet !== null && <div className="sheet-place" inert={asking}>{sheet}</div>}
      {q !== null && (
        <>
          {sheet !== null && <div className="backdrop over-sheet" />}
          <QuestionBox key={`${q.title}\n${q.message}`} q={q} send={page.send} overSheet={sheet !== null} />
        </>
      )}
    </div>
  );
}

// MARK: Pieces

/** The keys a field hands to its sheet. */
type Key = Sh.FieldKey | 'enter';

function keyOf(e: React.KeyboardEvent<HTMLInputElement>, ghost: boolean): Key | null {
  // While an input method composes, its keys are its own (Return picks a candidate).
  if (e.nativeEvent.isComposing || e.metaKey || e.altKey) return null;
  const el = e.currentTarget;
  switch (e.key) {
    case 'ArrowDown': return 'down';
    case 'ArrowUp': return 'up';
    case 'Tab': return e.shiftKey ? 'backTab' : 'tab';
    case 'Enter': return 'enter';
    case 'ArrowRight':
      return ghost && !e.shiftKey && el.selectionStart === el.value.length && el.selectionEnd === el.value.length ? 'acceptGhost' : null;
    case 'n': return e.ctrlKey ? 'down' : null;
    case 'p': return e.ctrlKey ? 'up' : null;
    default: return null;
  }
}

/** A field with the grey rest of a completion after what is typed (0.2's PaletteField and Ghost). */
function GhostField({ value, onChange, ghost, onKey, placeholder, className, label, readOnly = false }: {
  value: string; onChange: (v: string) => void; ghost: string | null; onKey: (k: Key) => boolean;
  placeholder: string; className: string; label: string; readOnly?: boolean;
}): React.JSX.Element {
  return (
    <div className={`ghost-field ${className}`}>
      <input data-autofocus="" aria-label={label} value={value} placeholder={placeholder} readOnly={readOnly}
        spellCheck={false} autoComplete="off" autoCapitalize="off"
        onChange={(e) => { onChange(e.target.value); }}
        onKeyDown={(e) => { const k = keyOf(e, ghost !== null); if (k !== null && onKey(k)) e.preventDefault(); }} />
      {ghost !== null && (
        <div className="ghost-layer" aria-hidden="true"><span className="ghost-typed">{value}</span><span className="ghost">{ghost}</span></div>
      )}
    </div>
  );
}

/** "⌘J", drawn like a key; with what it does after it. */
function Keycap({ keys, what }: { keys: string; what?: string }): React.JSX.Element {
  return (
    <span className="keycap-pair">
      <span className="keycap">{keys}</span>
      {what !== undefined && <span className="keycap-what">{what}</span>}
    </span>
  );
}

/** A sheet: Esc closes it, wherever its focus is. */
function Sheet({ page, label, className, children }: { page: Page; label: string; className: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={`sheet ${className}`} role="dialog" aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        e.preventDefault();
        page.send({ kind: 'closeOverlay' });
      }}>
      {children}
    </div>
  );
}

const scrollTo = (list: HTMLElement | null, row: number | null): void => {
  if (row !== null) list?.querySelector(`[data-row="${String(row)}"]`)?.scrollIntoView({ block: 'nearest' });
};

// MARK: Palette

function Palette({ page, seed }: { page: Page; seed: string }): React.JSX.Element {
  const s = page.snapshot;
  const { ask, send } = page;
  const [text, setText] = useState(seed);
  const [pick, setPick] = useState({ highlighted: 0, moved: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [folders, setFolders] = useState<P.PaletteState['folders']>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const typed: P.PaletteState = { text, highlighted: pick.highlighted, moved: pick.moved, folders };
  const list = P.rows(s, typed);
  // The rows change with the snapshot: the highlight stays on one of them.
  const st = { ...typed, highlighted: Math.max(0, Math.min(pick.highlighted, list.length - 1)) };
  const line = P.tabLine(s, st, list);
  const req = P.folderRequest(s, text);
  const reqHost = req?.host ?? null;
  const reqParent = req?.parent ?? null;

  useEffect(() => {
    if (reqHost === null || reqParent === null) return;
    let live = true;
    void ask({ kind: 'folders', host: reqHost, parent: reqParent }).then((names) => {
      if (live) setFolders({ key: `${reqHost}\n${reqParent}`, names });
    });
    return () => { live = false; };
  }, [ask, reqHost, reqParent]);
  useEffect(() => { scrollTo(listRef.current, st.highlighted); }, [st.highlighted]);

  const type = (t: string) => { setText(t); setPick({ highlighted: 0, moved: false }); setProblem(null); };
  const go = (at: P.PaletteState) => {
    if (busy) return;
    const a = P.submit(s, at, list);
    switch (a.kind) {
      case 'close': send({ kind: 'closeOverlay' }); break;
      case 'go':
        send(a.row.kind === 'session' ? { kind: 'select', ref: a.row.ref }
          : { kind: 'focusAgent', host: a.row.host, session: a.row.session, paneID: a.row.paneID });
        send({ kind: 'closeOverlay' });
        break;
      case 'text': type(a.text); break;
      case 'problem': setProblem(a.text); break;
      case 'run':
        // The store closes the palette once it's done; a problem stays to be read.
        setBusy(true);
        void ask({ kind: 'run', command: a.command, argument: a.argument }).then((p) => { setBusy(false); setProblem(p); });
        break;
      case 'nothing': break;
    }
  };
  const onKey = (k: Key): boolean => {
    const n = list.length;
    const move = (h: number) => { setPick({ highlighted: h, moved: true }); };
    switch (k) {
      case 'down': if (n > 0) move(Math.min(st.highlighted + 1, n - 1)); return true;
      case 'up': case 'backTab': if (n > 0) move(Math.max(st.highlighted - 1, 0)); return true;
      // Nothing to complete when going somewhere: Tab moves on.
      case 'tab': if (line !== null) type(line); else if (n > 0) move((st.highlighted + 1) % n); return true;
      case 'acceptGhost': if (line !== null) type(line); return true;
      case 'enter': go(st); return true;
    }
  };

  const mode = parsePaletteInput(text).mode;
  const foot = P.footer(text);
  return (
    <Sheet page={page} label="Palette" className="palette">
      <div className="palette-line">
        <span className={`mode-chip mode-${mode}`}>{P.modeLabel(text)}</span>
        <GhostField className="palette-field" label="Go to or run" value={text} onChange={type} ghost={ghostText(text, line)}
          placeholder={P.placeholder(text)} onKey={onKey} />
        {busy && <span className="spinner small" />}
      </div>
      <div className="rule" />
      {problem !== null && <div className="palette-problem selectable">{problem}</div>}
      <div className="palette-list" ref={listRef} role="listbox" aria-label="Results">
        {list.map((r, i) => {
          const heading = P.groupHeading(list, i);
          return (
            <Fragment key={P.rowID(r)}>
              {heading !== null && <div className="palette-group" role="presentation">{heading}</div>}
              <div data-row={i} role="option" aria-selected={i === st.highlighted}
                className={`palette-row${i === st.highlighted ? ' highlighted' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); }}
                onClick={() => { setPick({ highlighted: i, moved: true }); go({ ...st, highlighted: i, moved: true }); }}>
                <PaletteRowView s={s} row={r} text={text} />
              </div>
            </Fragment>
          );
        })}
        {list.length === 0 && <div className="palette-empty">{P.emptyNote(text)}</div>}
      </div>
      <div className="rule" />
      <div className="palette-footer">
        {foot.left.map(([k, w]) => <Keycap key={k} keys={k} what={w} />)}
        <span className="spacer" />
        {foot.right.map(([k, w]) => <Keycap key={k} keys={k} what={w} />)}
      </div>
    </Sheet>
  );
}

function PaletteRowView({ s, row, text }: { s: Snapshot; row: P.PaletteRow; text: string }): React.JSX.Element | null {
  switch (row.kind) {
    case 'session': {
      const f = P.findSession(s, row.ref);
      if (f === null) return null;
      const running = f.item.status === 'running';
      // As the sidebar has it: a conversation needs no running session.
      const top = topAgent(sessionAgents(f));
      const t = title(f.item);
      const up = parent(t);
      return (
        <>
          <span className="state-column">
            {top !== null && top.state !== 'idle' ? <AgentGlyph state={top.state} />
              : running ? null : <span className={`session-mark ${f.item.status}`} />}
          </span>
          <span className={`p-name${running ? '' : ' off'}`}>{leaf(t)}</span>
          {up !== null && <span className="p-quiet p-shrink">{`  ${up}`}</span>}
          <span className="spacer" />
          {sameRef(row.ref, s.selection) && <span className="tag">here</span>}
          <span className="p-quiet">{f.host.name}</span>
        </>
      );
    }
    case 'agent': {
      const h = s.hosts.find((x) => x.id === row.host);
      const a = h?.sessions.find((x) => x.ref.name === row.session)?.agents.find((x) => x.paneID === row.paneID);
      if (h === undefined || a === undefined) return null;
      return (
        <>
          <span className="state-column"><AgentGlyph state={a.state} /></span>
          <span className="p-name">{a.title}</span>
          {a.label !== '' && <span className="p-label p-shrink">{` · ${a.label}`}</span>}
          <span className="p-quiet p-shrink">{`  ${leaf(displayPathForName(row.session) ?? row.session)} · ${h.name}`}</span>
          <span className="spacer" />
          {a.state !== 'idle' && <span className={`p-state state-${a.state}`}>{stateLabel[a.state]}</span>}
        </>
      );
    }
    case 'command': {
      const c = P.paletteCommands(s.tabAgent).find((x) => x.name === row.name);
      if (c === undefined) return null;
      const alias = P.shortAlias(c);
      return (
        <>
          <span className="state-column p-colon">:</span>
          <span className="p-command">{c.name}</span>
          {alias !== null && <span className="p-alias">{`  :${alias}`}</span>}
          <span className="p-detail p-shrink">{`   ${P.commandDetail(c, s, text)}`}</span>
          <span className="spacer" />
          {c.keys !== null && <Keycap keys={c.keys} />}
        </>
      );
    }
    case 'choice': return <><span className="state-column" /><span className="p-mono">{row.value}</span></>;
    case 'folder': return <><span className="state-column p-folder"><Folder size={12} /></span><span className="p-mono p-shrink">{row.path}</span></>;
    case 'shortcut': return <><span className="p-keys"><Keycap keys={row.keys} /></span><span className="p-what">{row.what}</span></>;
  }
}

// MARK: New Session

function NewSessionSheet({ page, first }: { page: Page; first: string }): React.JSX.Element {
  const s = page.snapshot;
  const { ask, send } = page;
  const [hostID, setHostID] = useState(first);
  const [folder, setFolder] = useState('~/');
  const [picked, setPicked] = useState<number | null>(null);
  const [listed, setListed] = useState<{ key: string; names: string[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const h = s.hosts.find((x) => x.id === hostID);
  const ready = h !== undefined && isReady(h.state);
  const up = F.splitTyped(folder).parent;
  const listKey = `${hostID}\n${String(ready)}\n${up}`;
  const field: Sh.FolderField = { folder, picked, names: listed?.key === listKey ? listed.names : null };
  const matches = Sh.fieldMatches(field);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    void ask({ kind: 'folders', host: hostID, parent: up }).then((names) => {
      if (live) setListed({ key: `${hostID}\n${String(ready)}\n${up}`, names });
    });
    return () => { live = false; };
  }, [ask, hostID, ready, up]);
  useEffect(() => { scrollTo(listRef.current, picked); }, [picked]);

  const type = (t: string) => { setFolder(t); setPicked(null); setProblem(null); };
  const open = async () => {
    if (working || !ready || trimWhitespace(folder) === '') return;
    setWorking(true);
    // The store closes the sheet once the session is there.
    const p = await ask({ kind: 'newSession', host: hostID, folder: Sh.folderTarget(field) });
    setWorking(false);
    setProblem(p);
  };
  const onKey = (k: Key): boolean => {
    if (k === 'enter') { void open(); return true; }
    const r = Sh.folderKey(k, field);
    // ⇧⇥ with nothing picked moves focus back, as usual.
    if (r === null) return false;
    if (r.field.folder !== folder) type(r.field.folder);
    else setPicked(r.field.picked);
    return true;
  };

  return (
    <Sheet page={page} label="New Session" className="new-session">
      <div className="sheet-title">New Session</div>
      <div className="sheet-note">{Sh.newSessionNote}</div>
      <div className="sheet-grid">
        {s.hosts.length > 1 && (
          <>
            <label htmlFor="new-session-host">Host</label>
            <select id="new-session-host" className="field" value={hostID} onChange={(e) => { setHostID(e.target.value); setPicked(null); setProblem(null); }}>
              {s.hosts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </>
        )}
        <span className="grid-label">Folder</span>
        <GhostField className="field mono" label="Folder" value={folder} onChange={type} ghost={ghostText(folder, Sh.tabResult(field))}
          placeholder="~/code/project" onKey={onKey} />
      </div>
      <div className="folder-list" ref={listRef} role="listbox" aria-label="Folders">
        {matches.map((name, i) => (
          <div key={name} data-row={i} role="option" aria-selected={i === picked} className={`folder-row${i === picked ? ' picked' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); }} onClick={() => { type(`${up}${name}/`); }}>
            <Folder size={12} className="folder-icon" /><span className="p-shrink">{up + name}</span>
          </div>
        ))}
        {field.names !== null && matches.length === 0 && <div className="folder-empty">{Sh.emptyFolderNote(folder)}</div>}
      </div>
      {problem !== null && <div className="sheet-problem warned"><Warning size={11} /><span className="selectable">{problem}</span></div>}
      <div className="sheet-buttons">
        {working ? <span className="spinner small" /> : <><Keycap keys="⇥" what="complete" /><Keycap keys="↑↓" what="choose" /></>}
        <span className="spacer" />
        <button type="button" className="plain" onClick={() => { send({ kind: 'closeOverlay' }); }}>Cancel</button>
        <button type="button" className="primary" disabled={working || trimWhitespace(folder) === '' || !ready} onClick={() => { void open(); }}>Open</button>
      </div>
    </Sheet>
  );
}

// MARK: Add Host

function AddHostSheet({ page }: { page: Page }): React.JSX.Element {
  const { ask, send } = page;
  const [kind, setKind] = useState<Sh.HostKind>('ssh');
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [check, setCheck] = useState<HostCheck | null>(null);
  const [checking, setChecking] = useState<'check' | 'install' | null>(null);
  const clean = trimWhitespace(target);

  const first = useRef(true);
  useEffect(() => {
    // The overlay focuses the first field; after that, a change of kind does.
    if (first.current) { first.current = false; return; }
    document.querySelector<HTMLElement>('.add-host [data-autofocus]')?.focus();
  }, [kind]);

  const run = async (install: boolean, anyway: boolean) => {
    if (checking !== null) return;
    setChecking(install ? 'install' : 'check');
    if (!install) setCheck(null);
    const r = await ask({ kind: 'checkHost', kindOf: kind, target: clean, name, install, anyway });
    setChecking(null);
    setCheck(r);
    // Long enough to see what passed.
    if (r.added) window.setTimeout(() => { send({ kind: 'closeOverlay' }); }, 700);
  };
  const primary = check?.added === true ? null
    : check?.canInstall === true ? { label: 'Install zellij and Add', install: true, anyway: false }
      : check !== null && check.warning !== null ? { label: 'Add Anyway', install: false, anyway: true }
        : { label: 'Add Host', install: false, anyway: false };
  const busy = checking !== null;
  const lines = check !== null && (check.passed.length > 0 || check.problem !== null || check.warning !== null);

  return (
    <Sheet page={page} label="Add Host" className="add-host">
      <form className="sheet-form" onSubmit={(e) => {
        e.preventDefault();
        if (primary !== null && !(kind === 'ssh' && clean === '')) void run(primary.install, primary.anyway);
      }}>
        <div className="sheet-title">Add Host</div>
        <div className="segments" role="radiogroup" aria-label="Kind of host">
          {([['ssh', 'SSH Host', <Server key="i" size={13} />], ['local', 'This Mac', <Laptop key="i" />]] as const).map(([k, label, icon]) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={`segment${kind === k ? ' on' : ''}`} disabled={busy}
              onClick={() => { setKind(k); setCheck(null); }}>{icon}{label}</button>
          ))}
        </div>
        <div className="sheet-grid">
          {kind === 'ssh' && (
            <>
              <label htmlFor="add-host-target">Destination</label>
              <input id="add-host-target" className="field mono" data-autofocus="" value={target} placeholder={Sh.destinationPlaceholder}
                readOnly={busy} spellCheck={false} autoComplete="off" autoCapitalize="off"
                onChange={(e) => { setTarget(e.target.value); setCheck(null); }} />
            </>
          )}
          <label htmlFor="add-host-name">Name</label>
          <input id="add-host-name" className="field" data-autofocus={kind === 'local' ? '' : undefined} value={name}
            placeholder={Sh.defaultHostName(kind, clean)} readOnly={busy} spellCheck={false} autoComplete="off"
            onChange={(e) => { setName(e.target.value); }} />
        </div>
        <div className="sheet-note">{Sh.addHostNote(kind)}</div>
        {check !== null && lines && (
          <div className="check-lines">
            {check.passed.map((l) => <div key={l} className="check-line passed"><Check size={12} /><span>{l}</span></div>)}
            {check.problem !== null && <div className="check-line failed"><Close size={9} /><span className="selectable">{check.problem}</span></div>}
            {check.warning !== null && <div className="check-line warned"><Warning size={11} /><span className="selectable">{check.warning}</span></div>}
            {check.canInstall && checking !== 'install' && <div className="sheet-note">{zellijInstallNote(false)}</div>}
          </div>
        )}
        <div className="sheet-buttons">
          {busy && (
            <>
              <span className="spinner small" />
              <span className="sheet-note">{checking === 'install' ? `Installing zellij ${zellijVersion}…` : 'Checking…'}</span>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="plain" onClick={() => { send({ kind: 'closeOverlay' }); }}>Cancel</button>
          {primary !== null && (
            <button type="submit" className="primary" disabled={busy || (kind === 'ssh' && clean === '')}>{primary.label}</button>
          )}
        </div>
      </form>
    </Sheet>
  );
}

// MARK: Open File

/** What a path seen on screen is opened as: its line after a colon, as typed paths are. */
const screenInput = (p: ScreenPath): string => (p.line === null ? p.path : `${p.path}:${String(p.line)}`);

function OpenFileSheet({ page }: { page: Page }): React.JSX.Element {
  const s = page.snapshot;
  const { ask, send } = page;
  const [path, setPath] = useState('');
  const [chosen, setChosen] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [onScreen, setOnScreen] = useState<ScreenPath[] | null>(null);

  useEffect(() => {
    let live = true;
    void ask({ kind: 'screenPaths' }).then((p) => { if (live) setOnScreen(p); });
    return () => { live = false; };
  }, [ask]);

  const hostID = Sh.openFileHost(s);
  const h = s.hosts.find((x) => x.id === hostID);
  const matches = Sh.openFileMatches(onScreen ?? [], path);
  const type = (t: string) => { setPath(t); setChosen(0); setProblem(null); };
  const open = async (input: string) => {
    if (busy || h === undefined) return;
    setBusy(true);
    // The store closes the sheet once it's open.
    const p = await ask({ kind: 'openFile', input });
    setBusy(false);
    setProblem(p);
  };
  const submit = () => {
    const m = matches[chosen];
    if (m !== undefined) void open(screenInput(m));
    else if (trimWhitespace(path) !== '') void open(path);
  };

  return (
    <Sheet page={page} label="Open File" className="open-file">
      <div className="sheet-title small">Open File</div>
      <div className="sheet-note">{Sh.openFileNote(h?.name ?? null, Sh.openFileBase(s, hostID))}</div>
      <input className="field mono" data-autofocus="" aria-label="Path" value={path} placeholder={Sh.openFilePlaceholder}
        spellCheck={false} autoComplete="off" autoCapitalize="off"
        onChange={(e) => { type(e.target.value); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setChosen(Sh.moveChosen(chosen, e.key === 'ArrowDown' ? 1 : -1, matches.length));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }} />
      {matches.length > 0 ? (
        <div className="screen-list" role="listbox" aria-label="On screen, newest first">
          <div className="screen-head">On screen, newest first</div>
          {matches.map((m, i) => (
            <div key={`${m.path}:${String(m.line ?? 0)}`} role="option" aria-selected={i === chosen} className={`screen-row${i === chosen ? ' chosen' : ''}`}
              onMouseEnter={() => { setChosen(i); }} onMouseDown={(e) => { e.preventDefault(); }} onClick={() => { void open(screenInput(m)); }}>
              {m.isDirectory ? <Folder size={12} /> : <Doc size={12} />}
              <span className="p-shrink">{Sh.screenLabel(m)}</span>
              <span className="spacer" />
              {i === chosen && <span className="screen-return">↩</span>}
            </div>
          ))}
        </div>
      ) : onScreen === null ? (
        <div className="looking"><span className="mini-spinner" />Looking at the terminal…</div>
      ) : null}
      {problem !== null && <div className="problem selectable">{problem}</div>}
      <div className="sheet-buttons">
        <span className="spacer" />
        <button type="button" className="plain" onClick={() => { send({ kind: 'closeOverlay' }); }}>Cancel</button>
        <button type="button" className="primary" disabled={(trimWhitespace(path) === '' && matches.length === 0) || h === undefined || busy}
          onClick={submit}>Open</button>
      </div>
    </Sheet>
  );
}

// MARK: The question

/** An alert or a confirmation: Return answers its first button, Esc the other (or OK). */
function QuestionBox({ q, send, overSheet }: { q: Question; send: (i: Intent) => void; overSheet: boolean }): React.JSX.Element {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => { yes.current?.focus(); }, []);
  return (
    <div className={`question${overSheet ? ' over-sheet' : ''}`} role="alertdialog" aria-labelledby="question-title" aria-describedby="question-message"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); send((q.no ?? q.yes).intent); } }}>
      <div id="question-title" className="question-title">{q.title}</div>
      <div id="question-message" className="question-message selectable">{q.message}</div>
      <div className="question-buttons">
        {q.no !== null && <button type="button" className="plain" onClick={() => { if (q.no !== null) send(q.no.intent); }}>{q.no.label}</button>}
        <button ref={yes} type="button" className={`primary${q.yes.destructive ? ' destructive' : ''}`} onClick={() => { send(q.yes.intent); }}>
          {q.yes.label}
        </button>
      </div>
    </div>
  );
}
