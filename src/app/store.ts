// The app's state: 0.2's AppModel. It holds the hosts, the selection, history, remembered
// folders and what is going on, and carries out intents. The decisions are in
// src/core/store-rules.ts and attention.ts; Electron's pieces come in through `Platform`.

import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import type { AgentPane, AgentState } from '../core/agents';
import { agentTitle } from '../core/agents';
import { linkNote, startAgainOffer } from '../core/agent-link';
import * as AT from '../core/agent-tabs';
import { agentTitles, type AgentKind, type Conversation } from '../core/conversation';
import { copiedText, previewSource } from '../core/conversation-actions';
import { conversationLink, visibleControls, type ToPage } from '../core/conversation-page';
import { pictureForViewer, pictureSource, pictureType, type PicturePlace } from '../core/conversation-pictures';
import { snippetFile, snippetPolicy, viewerNeedsMac } from '../core/conversation-preview';
import { noQueue, type QueueView } from '../core/prompt-queue';
import { cannotType, editorFolder, editorSession, isAFolder, noSessionForEditor } from '../core/editor-tab';
import type { PreviewCard } from '../core/hover-preview';
import type { AgentRow, AgentTabRow, Answers, AnswerTo, Confirm, FileAction, FileRef, HostCheck, HostRow, Intent, Overlay, Query, ScreenPath, SessionRow, Snapshot } from '../core/api';
import { Attention, merge, nextJump, onScreen, waitingOrder, attentionKey, type AttentionOut, type HostAgents } from '../core/attention';
import { via } from '../core/cli';
import { isReady } from '../core/connection';
import { isLocal, type HostConfig } from '../core/host-config';
import { agents as installable, binFolder, cliScript, socketFolder } from '../core/host-setup';
import { previewModes, type PreviewMode } from '../core/path-preview';
import { parseAppearance, type Appearance } from '../core/appearance';
import { SessionThemes, themeState } from '../core/session-themes';
import { overlayShown } from '../core/overlays';
import { moveSteps, type TerminalMove } from '../core/terminal-moves';
import { hostSide, type Profile } from '../core/profile';
import { defaultTemplate } from '../core/setup-prompt';
import type { SSHSetup } from '../core/ssh';
import { emptyState, parseState, stateText, type SavedState } from '../core/state-file';
import * as R from '../core/store-rules';
import * as T from '../core/transfer-list';
import { TransferList } from '../core/transfer-list';
import { typedPaths, type FocusedPane } from '../core/transfer';
import { attachProblems } from '../core/host-sessions';
import * as F from '../core/folder-completion';
import { isoSeconds, logFile, noteLine, webLogLine } from '../core/logs';
import { paletteRun } from '../core/palette';
import * as Sh from '../core/sheets';
import { trimWhitespace } from '../core/text';
import { NavHistory } from '../core/navigation';
import { abbreviate, displayPathForName, nameForDisplayPath } from '../core/session-name';
import * as S from '../core/sidebar';
import { tabShown } from '../core/tabs';
import { actionId, conversationIds, countedWhenDone, linkIds, queueActId, runId, type Via } from '../core/usage';
import { callerSocket } from '../core/socket-paths';
import { HostAgentLink } from '../host/agent-link';
import { CommandServer } from '../host/command-server';
import { Host, type HostDeps, type HostEvents, type HostTiming } from '../host/host';
import type { OlderDev } from '../host/data-start';
import { installZellij, runOnce } from '../host/installs';
import { macRelay } from '../host/relay';
import { appLogs, type Logs } from '../host/logs';
import { itemName, localSize, TransferJob, type PasteItem } from '../host/transfers';
import { writeAttachFile } from '../host/attach-terminal';
import { runCLI } from './cli-runner';
import { ConversationFiles, type LoadedPicture } from './conversation-files';
import { Conversations, type AgentLink } from './conversations';
import { plainText } from './copy-text';
import { hoverPreview } from './hover-preview';
import { MacFiles } from './mac-files';
import type { Platform } from './platform';
import { Usage } from './usage';
import { Viewer } from './viewer';

export interface StoreOptions {
  profile: Profile;
  platform: Platform;
  /** The environment for every command on this Mac. */
  env: Record<string, string>;
  isolated: SSHSetup['isolated'];
  /** The "Written by" stamp in hosts' config.kdl; `tessera context` shows it as the app. */
  writtenBy: string;
  /** This Mac's home: mac.sock, the hosts' sockets and the Mac's `tessera` go under it. */
  home: string;
  timing?: Partial<HostTiming & { wakeMs: number; networkMs: number; viewerMs: number }>;
  /** The app's version, for the agents' programs (`initialize`). */
  appVersion?: string;
  /** The link to a host's agent for its tabs; tests give a stand-in. */
  agentLink?: (host: Host, kind: AgentKind) => AgentLink;
  /** Tessera's own holder is switched on, with its binaries in this folder (`HostDeps.hold`); main decides it with the profile. */
  hold?: { binaries: string } | null;
  /** Told before each write in the data folder (`DataStamp.saving`). */
  saving?: () => void;
  /** The dev profile's older data versions, for each host to end what they left there (`HostDeps.olderDev`). */
  olderDev?: OlderDev | null;
  /** Makes a host; tests give a stand-in. */
  host?: (config: HostConfig, deps: HostDeps, events: HostEvents) => Host;
  /** The viewer's Markdown, drawn away from main (`ViewerDeps.drawMarkdown`); without it, in main. */
  drawMarkdown?: (text: string) => Promise<string | null>;
}

type Ref = R.SessionRef;
const key = R.refKey;

export class Store {
  private saved: SavedState = emptyState();
  private hostList: Host[] = [];
  private selection: Ref | null = null;
  private readonly history: NavHistory<string>;
  private navigating = false;
  /** At launch, show the session last looked at once its host lists (unless something else was chosen first). */
  private restorePending = true;
  private readonly refused = new Set<string>();
  private readonly ending = new Map<string, string>();
  private readonly sharing = new Set<string>();
  private readonly shareTried = new Set<string>();
  /** Terminals attached to each refused session, for its panel's steps (null until counted). */
  private readonly clients = new Map<string, number | null>();
  /** Sessions with a terminal in the app, by host. */
  private readonly attached = new Map<string, Set<string>>();
  private alert: string | null = null;
  private confirmInstall: { host: string; agent: string | null } | null = null;
  private readonly attention = new Attention();
  private lastJump: string | null = null;
  /** The line ⌘] ⌘[ last went to, in which session (`refKey`): agents split in one tab are all on screen. */
  private lastStep: { session: string; paneID: number } | null = null;
  private lastAgent: string;
  private fontDelta: number;
  private previewMode: PreviewMode;
  private appearance: Appearance;
  /** Whether the pages draw Night now, as main last said (`hueChanged`); Night until it does. */
  private dark = true;
  /** Which sessions' zellij to tell Day or Night, and when. */
  private readonly themes = new SessionThemes();
  private sidebarHidden: boolean;
  private sidebarWidth: number;
  /** Favourites, in their order, and the order rows were dragged into: kept in the settings. */
  private favourites: Ref[];
  private order: Ref[];
  private overlay: Overlay | null = null;
  private paletteNonce = 0;
  private confirm: Confirm | null = null;
  private hints = false;
  /** The files open beside the terminal. */
  readonly viewer: Viewer;
  /** A host's files on this Mac: Open on This Mac, Copy “name”, Download. */
  private readonly macFiles: MacFiles;
  readonly transfers = new TransferList();
  private readonly jobs = new Map<string, TransferJob>();
  private transferTimer: NodeJS.Timeout | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly listeners = new Set<(s: Snapshot) => void>();
  private emitQueued = false;
  private saving: Promise<void> = Promise.resolve();
  private stopped = false;
  readonly logs: Logs;
  private readonly p: Platform;
  private readonly server: CommandServer;
  /** Each ssh host's socket on this Mac, by host id: its path once listening, else null. */
  private readonly sockets = new Map<string, Promise<string | null>>();
  /** The agent tabs (M5). */
  readonly conversations: Conversations;
  /** Conversations' pictures, and the files Open in Viewer writes. */
  private readonly conversationFiles: ConversationFiles;
  /** How often each thing is done, and how (`src/core/usage.ts`). */
  readonly usage: Usage;
  /** The agent tab each session shows in place of its terminal, by session key. */
  private readonly shownTabs = new Map<string, number>();
  /** Each host's tabs as attention was last told of them, for the next update's `before`. */
  private readonly toldTabs = new Map<string, AgentPane[]>();
  private readonly conversationWatchers = new Set<(tab: AT.TabRef) => void>();

  private constructor(private readonly o: StoreOptions) {
    this.p = o.platform;
    const s = this.p.settings;
    const num = (k: string, d: number) => { const v = s.get(k); return typeof v === 'number' && Number.isFinite(v) ? v : d; };
    this.sidebarHidden = s.get('SidebarHidden') === true;
    this.sidebarWidth = num('SidebarWidth', R.settingsDefaults.SidebarWidth);
    this.fontDelta = R.clamp(Math.trunc(num('TerminalFontDelta', 0)), R.fontDeltas);
    const mode = s.get('HoverPreviewMode');
    this.previewMode = previewModes.find((m) => m === mode) ?? 'automatic';
    this.appearance = parseAppearance(s.get('Appearance'));
    const last = s.get('LastAgent');
    this.lastAgent = typeof last === 'string' && last !== '' ? last : R.settingsDefaults.LastAgent;
    const recent = s.get('RecentSessions');
    this.history = new NavHistory(R.parseRecent(Array.isArray(recent) ? recent : []).map(key));
    this.favourites = S.parseRefLines(s.get('FavoriteSessions'));
    this.order = S.parseRefLines(s.get('SessionOrder'));
    this.logs = appLogs(o.profile.folders.logs, o.home);
    this.conversationFiles = new ConversationFiles(`${o.profile.folders.caches}/previews`);
    this.viewer = new Viewer({
      host: (id) => this.host(id), changed: () => { this.changed(); }, watchMs: o.timing?.viewerMs, now: () => this.p.now(), drawMarkdown: o.drawMarkdown,
      // A preview Open in Viewer wrote runs as it does in its frame: nothing from anywhere.
      ownPolicy: (host, path) => snippetPolicy(this.host(host)?.isLocal === true, path, this.conversationFiles.folder),
    });
    this.macFiles = new MacFiles({
      cacheRoot: `${o.profile.folders.caches}/files`, downloads: o.profile.downloads,
      openPath: (path) => this.p.openPath(path),
      copyItem: (path, isDirectory, picture) => this.p.copyItem(path, isDirectory, picture),
      downloadFinished: (path) => { this.p.downloadFinished(path); },
      say: (m) => { this.say(m); },
      offerDownload: (title, message) => this.question('download', title, message),
      begin: (title, total, job) => this.beginTransfer(title, total, job),
      progress: (id, done) => { this.transferProgress(id, done); },
      finish: (id, title, detail, f) => { this.finishTransfer(id, title, detail, f); },
      fail: (id, message, cancelled) => { this.failTransfer(id, message, cancelled); },
      now: () => this.p.now(),
    });
    this.server = new CommandServer((a) => runCLI(this, a), { log: (l) => { this.note(l); } });
    this.conversations = new Conversations({
      file: `${o.profile.dataFolder}/agent-tabs.json`,
      saving: o.saving,
      link: (host, kind) => { const h = this.host(host); return h === undefined ? null : this.agentLink(h, kind); },
      log: (l) => { this.webLog(l); },
      changed: () => { this.changed(); },
      conversationChanged: (tab) => { for (const f of this.conversationWatchers) f(tab); },
      statesChanged: (host) => { this.tabsChanged(host); },
      now: () => this.p.now(),
    });
    this.usage = new Usage({ file: `${o.profile.dataFolder}/usage.json`, saving: o.saving, log: (l) => { this.note(l); }, now: () => this.p.now() });
  }

  private agentLink(h: Host, kind: AgentKind): AgentLink {
    if (this.o.agentLink !== undefined) return this.o.agentLink(h, kind);
    const local = isLocal(h.config);
    return new HostAgentLink({
      name: h.name,
      get up() { return local || isReady(h.state); },
      startAgent: (k) => h.startAgent(k),
      agentFound: (k, found) => { h.agentFound(k, found); },
    }, kind, {
      appVersion: this.o.appVersion ?? '1.0.0',
      log: (l) => { this.webLog(l); },
      later: (ms, f) => { const t = setTimeout(f, ms); return () => { clearTimeout(t); }; },
      now: () => this.p.now(),
    });
  }

  /** Reads state.json and the settings, and connects every host. */
  static async start(o: StoreOptions): Promise<Store> {
    const store = new Store(o);
    store.saved = await store.load();
    await store.usage.load();
    store.p.terminals.look({ fontDelta: store.fontDelta, previewMode: store.previewMode });
    store.p.appearance(store.appearance);
    // Listening before any host connects, so `tessera` works as soon as a host is ready.
    await store.server.listen('mac', `${store.macSockets}/mac.sock`);
    await store.writeMacScript();
    store.hostList = store.saved.hosts.map((c) => store.makeHost(c));
    const unreadTabs = await store.conversations.load(store.hostList.map((h) => h.id));
    if (unreadTabs !== null && store.alert === null) store.alert = unreadTabs;
    await Promise.all(store.sockets.values());
    for (const h of store.hostList) h.connect();
    return store;
  }

  private get macSockets(): string { return `${this.o.home}/${socketFolder(hostSide(this.o.profile, this.o.writtenBy))}`; }

  /**
   * This Mac's `tessera`, even with no This Mac in the hosts (hosts get theirs as they connect).
   * Rewritten only when it differs.
   */
  private async writeMacScript(): Promise<void> {
    const side = hostSide(this.o.profile, this.o.writtenBy);
    const dir = `${this.o.home}/${binFolder(side)}`, file = `${dir}/tessera`, text = `${cliScript(side)}\n`;
    if (await readFile(file, 'utf8').catch(() => null) === text) return;
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.part`, text, { mode: 0o755 });
      await chmod(`${file}.part`, 0o755);
      await rename(`${file}.part`, file);
    } catch (e) {
      this.note(`couldn't write ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** A line in commands.log. */
  note(line: string): void { void this.logs.commands.write(noteLine(new Date(this.p.now()), line)); }

  /** A line in web.log: what the terminals' pages say. */
  webLog(line: string): void { void this.logs.web.write(webLogLine(new Date(this.p.now()), line)); }

  now(): number { return this.p.now(); }

  /** What `tessera context` calls the app. */
  get appName(): string { return this.o.writtenBy; }

  /** The socket on this Mac a host's `tessera` reaches, listening from the moment the host is added. */
  private hostSocket(c: HostConfig): Promise<string | null> {
    let p = this.sockets.get(c.id);
    if (p === undefined) {
      const path = callerSocket(this.o.profile, this.o.home, c.id);
      p = this.server.listen(via(c.id), path).then((problem) => (problem === null ? path : null));
      this.sockets.set(c.id, p);
    }
    return p;
  }

  // MARK: Snapshots

  /** Called with a snapshot after every change (at most once a tick). */
  subscribe(f: (s: Snapshot) => void): () => void {
    this.listeners.add(f);
    return () => { this.listeners.delete(f); };
  }

  private changed(): void {
    if (this.emitQueued || this.stopped) return;
    this.emitQueued = true;
    queueMicrotask(() => {
      this.emitQueued = false;
      if (this.listeners.size === 0) return;
      const s = this.snapshot();
      for (const f of this.listeners) f(s);
    });
  }

  snapshot(): Snapshot {
    const now = this.p.now();
    return {
      hosts: this.hostList.map((h): HostRow => ({
        id: h.id, name: h.name, kind: h.config.kind, state: h.state, hasHome: h.home !== '', system: h.system, editor: h.editor,
        fullAccess: h.config.fullAccess, installing: h.installing,
        zellijProblem: h.zellijProblem, canInstallZellij: h.canInstallZellij, zellijOutdated: h.zellijOutdated, tools: h.tools, launches: h.launches,
        sessions: this.items(h).map((item): SessionRow => {
          const ref = { host: h.id, name: item.name };
          const shownTab = this.shownTab(ref);
          const tabs = this.conversations.tabsOf(h.id, item.name);
          return {
            ref, item,
            // Its agent tabs among its agents, after its panes, so the sidebar, the inbox and ⌘K list them alike.
            agents: [...(h.agents.get(item.name) ?? []).map((a) => this.agentRow(h, a, shownTab)), ...tabs.map((t) => this.tabAgentRow(h, t, shownTab))],
            agentTabs: tabs.map((t) => this.tabRow(h, t)),
            shownTab,
            refused: this.refused.has(key(ref)), ending: this.ending.get(key(ref)) ?? null, sharing: this.sharing.has(key(ref)),
            shareTried: this.shareTried.has(key(ref)), attached: this.attached.get(h.id)?.has(item.name) ?? false,
            favourite: S.isFavourite(this.favourites, ref),
            attach: this.refused.has(key(ref)) ? { command: h.attachCommand(item.name), clients: this.clients.get(key(ref)) ?? null } : null,
          };
        }),
      })),
      selection: this.selection,
      waiting: this.waitingAgents().map(([a, h]) => ({ host: h.id, session: a.session, paneID: a.paneID })),
      badge: this.attention.badge(this.hostAgents()),
      alert: this.alert,
      confirmInstall: this.confirmInstall,
      transfers: this.transfers.shown(now),
      installLog: abbreviate(logFile(this.o.profile.folders.logs, 'install'), this.o.home),
      settings: { sidebarHidden: this.sidebarHidden, sidebarWidth: this.sidebarWidth, fontDelta: this.fontDelta, previewMode: this.previewMode, appearance: this.appearance },
      tabAgent: this.tabAgent(),
      lastAgent: this.lastAgent,
      favourites: S.shownFavourites(this.favourites, this.hostItems()),
      recent: this.history.recent.map(R.refFromKey),
      viewer: this.viewer.rows(),
      overlay: this.overlay,
      confirm: this.confirm,
      hints: this.hints,
    };
  }

  private agentRow(h: Host, a: AgentPane, shownTab: number | null): AgentRow {
    return {
      paneID: a.paneID, tabID: a.tabID, agent: a.agent, title: agentTitle(a.agent), label: a.label, message: a.message,
      topic: a.topic, tabName: a.tabName, shown: tabShown(h.shownTabs(a.session), a, shownTab !== null),
      state: this.attention.shownState(h.id, a), since: this.attention.since(h.id, a), waiting: this.attention.isWaiting(h.id, a),
    };
  }

  /** An agent tab as a line under its session: a pane id below zero, no zellij tab. */
  private tabAgentRow(h: Host, t: AT.AgentTab, shownTab: number | null): AgentRow {
    const pane = this.conversations.pane(t);
    const state = this.attention.shownState(h.id, pane);
    return {
      paneID: pane.paneID, tabID: pane.tabID, agent: t.kind, title: AT.tabLineTitle(t.kind), label: t.title, topic: null, tabName: '',
      shown: shownTab === t.number, state, message: state === 'working' ? '' : pane.message,
      since: this.attention.since(h.id, pane), waiting: this.attention.isWaiting(h.id, pane),
    };
  }

  private tabRow(h: Host, t: AT.AgentTab): AgentTabRow {
    const pane = this.conversations.pane(t);
    const state = this.attention.shownState(h.id, pane);
    const link = this.conversations.linkState(t);
    const stuck = this.conversations.stuck(t);
    return {
      number: t.number, kind: t.kind, title: t.title, state, waiting: this.attention.isWaiting(h.id, pane),
      message: state === 'working' ? '' : pane.message, link: linkNote(link, agentTitles[t.kind]),
      words: link.kind === 'down' && link.words !== null ? visibleControls(link.words) : null,
      startAgain: stuck === null ? null : startAgainOffer(stuck, t.kind, h.name, link, this.conversations.sharing(t)),
    };
  }

  // MARK: Intents

  /**
   * Carries out an intent. `via`: the person did it, this way, and it is counted; the store's
   * own intents, a palette command's (counted as the command) and `tessera`'s give none.
   */
  async dispatch(i: Intent, via?: Via): Promise<void> {
    const done = () => { if (via !== undefined) this.used(actionId(i), via); };
    if (!countedWhenDone(i)) done();
    switch (i.kind) {
      case 'select': this.select(i.ref); break;
      case 'open': this.showTerminal(i.ref); break;
      case 'back': this.navigate(() => this.history.goBack(this.selectedKey(), (k) => this.exists(R.refFromKey(k)))); break;
      case 'forward': this.navigate(() => this.history.goForward(this.selectedKey(), (k) => this.exists(R.refFromKey(k)))); break;
      case 'lastSession': {
        const k = this.history.alternate(this.selectedKey(), (x) => this.exists(R.refFromKey(x)));
        if (k === null) this.p.beep(); else this.select(R.refFromKey(k));
        break;
      }
      case 'neighbour': case 'selectIndex': {
        const refs = this.allRefs();
        const at = this.selection === null ? null : refs.findIndex((r) => R.sameRef(r, this.selection));
        const n = i.kind === 'neighbour' ? R.neighbour(refs.length, at === -1 ? null : at, i.delta) : R.rowAt(refs.length, i.index);
        const to = n === null ? undefined : refs[n];
        if (to !== undefined) this.select(to);
        break;
      }
      case 'agentStep': this.stepAgent(i.delta); break;
      case 'newSession': this.say(await this.newSession(i.host, i.folder)); break;
      case 'start': await this.startAndOpen(i.ref); break;
      case 'quit': this.say(await this.quitSession(i.ref)); break;
      case 'delete': this.say(await this.deleteSession(i.ref)); break;
      case 'forget': this.forget(i.path, i.host); break;
      case 'turnOnSharing': await this.turnOnSharing(i.ref, i.cols, i.rows); break;
      case 'focusAgent': this.jump(i.host, i.session, i.paneID); break;
      case 'nextWaiting': this.focusNextWaiting(); break;
      case 'markAllSeen': this.markAllSeen(); break;
      case 'newAgentTab': await this.newAgentTab(i.ref, i.command, true); break;
      case 'newTabWithLastAgent': await this.newTabWithLastAgent(); break;
      case 'terminalMove': await this.terminalMove(i.move, i.repeat === true); break;
      case 'newConversation': this.say(await this.newConversation(i.ref, i.agent)); break;
      case 'showAgentTab': this.showTab(i.ref, i.number); break;
      case 'agentSend': await this.sendPrompt(i.tab, i.text); break;
      case 'agentInterrupt': this.say(await this.conversations.interrupt(i.tab)); break;
      case 'agentAnswer': this.say(this.conversations.answer(i.tab, i.key, i.approve)); break;
      case 'agentStartAgain': this.say(this.conversations.startAgain(i.tab)); break;
      case 'closeAgentTab': this.closeTab(i.tab); break;
      case 'addHost': this.addHost({ id: randomUUID().toUpperCase(), name: i.name, kind: i.kindOf, target: i.target, tokenName: null, fullAccess: false }); break;
      case 'removeHost': await this.removeHost(i.host); break;
      case 'moveHost': this.moveHost(i.from, i.to); break;
      case 'setFullAccess': this.host(i.host)?.setFullAccess(i.on); break;
      case 'askInstall': this.confirmInstall = { host: i.host, agent: i.agent }; this.changed(); break;
      case 'confirmInstall': await this.install(i.yes); break;
      case 'install': this.confirmInstall = { host: i.host, agent: i.agent }; await this.install(true); break;
      case 'copySetupPrompt': await this.copySetupPrompt(i.host); break;
      case 'editSetupPrompt': await this.editSetupPrompt(); break;
      case 'fontStep': this.setFontDelta(this.fontDelta + i.by); break;
      case 'fontReset': this.setFontDelta(0); break;
      case 'previewMode': this.setPreviewMode(i.mode); break;
      case 'appearance': this.setAppearance(i.value); break;
      case 'sidebar':
        if (i.hidden !== undefined) { this.sidebarHidden = i.hidden; this.p.settings.set('SidebarHidden', i.hidden); }
        if (i.width !== undefined && Number.isFinite(i.width)) { this.sidebarWidth = R.clamp(i.width, R.sidebarWidths); this.p.settings.set('SidebarWidth', this.sidebarWidth); }
        this.changed();
        break;
      case 'dismissAlert': this.alert = null; this.changed(); break;
      case 'cancelTransfer': this.jobs.get(i.id)?.cancel(); break;
      case 'dismissTransfer': this.transfers.dismiss(i.id); this.transfersChanged(); break;
      case 'revealTransfer': {
        const path = this.transfers.shown(this.p.now()).find((x) => x.id === i.id)?.reveal ?? null;
        if (path !== null) this.p.reveal(path);
        break;
      }
      case 'palette': this.overlay = { kind: 'palette', seed: i.seed, nonce: ++this.paletteNonce }; this.changed(); break;
      case 'sheet': this.showSheet(i); break;
      case 'closeOverlay': this.overlay = null; this.changed(); break;
      case 'confirm': await this.answer(i.yes); break;
      case 'askRemoveHost': this.putUp({ kind: 'removeHost', host: i.host }); break;
      case 'askFullAccess': this.putUp({ kind: 'fullAccess', host: i.host }); break;
      case 'reconnect': this.host(i.host)?.connect(); break;
      case 'favourite': this.setFavourite(i.ref, i.on, i.at ?? null); break;
      case 'moveSession': this.moveSession(i.host, i.from, i.to); break;
      case 'moveFavourite': this.setFavourites(S.moveFavourite(this.favourites, S.shownFavourites(this.favourites, this.hostItems()), i.from, i.to)); break;
      case 'hints': if (this.hints !== i.shown) { this.hints = i.shown; this.changed(); } break;
      case 'markSeen': {
        const h = this.host(i.host);
        // An agent tab's too (a pane id below zero).
        const a = h === undefined ? undefined : this.agentsOf(h).get(i.session)?.find((x) => x.paneID === i.paneID);
        if (h !== undefined && a !== undefined) this.markAgentSeen(h, a);
        break;
      }
      case 'copySessionPath': this.say(this.copySessionPath(i.ref)); break;
      case 'openInTerminal': this.say(await this.openInTerminal(i.ref)); break;
      case 'copyAttachCommand': {
        const h = this.host(i.ref.host);
        if (h !== undefined) this.p.writeClipboard(h.attachCommand(i.ref.name));
        break;
      }
      case 'tryAgain': this.refused.delete(key(i.ref)); this.clients.delete(key(i.ref)); this.open(i.ref); break;
      case 'file': this.fileAction(i.action, i.file); break;
      case 'viewer': this.viewer[i.action](); break;
      case 'viewerTab':
        switch (i.action) {
          case 'select': case 'close': case 'keep': this.viewer[i.action](i.id); break;
          case 'reload': await this.viewer.reload(i.id, true); break;
          case 'edit': {
            const t = this.viewer.tabs.tabs.find((x) => x.id === i.id);
            const h = t === undefined ? undefined : this.host(t.host);
            if (t !== undefined && h !== undefined) this.say(await this.edit(h, t.path, t.line, t.session));
            break;
          }
        }
        break;
      case 'viewerWidth': this.viewer.setWidth(i.width); break;
      case 'viewerStep': {
        const r = await this.viewer.step(i.delta, i.repeat === true);
        if (r.kind === 'moved') done(); else if (r.kind === 'beep') this.p.beep(); else if (r.kind === 'failed') this.say(r.message);
        break;
      }
      case 'viewerSibling': if (this.viewer.goTo(i.id, i.name)) done(); break;
    }
  }

  /** The person did `id` (`src/core/usage.ts`); null is nothing to count. */
  used(id: string | null, via: Via): void {
    if (id !== null) this.usage.add(id, via);
  }

  /** The files beside a viewer tab's, for the menu on its name; null, with a note, when its folder can't be listed. */
  async viewerFolder(id: string): Promise<{ names: string[]; name: string } | null> {
    const r = await this.viewer.siblings(id);
    if (r.kind === 'failed') this.say(r.message);
    return r.kind === 'listed' ? r : null;
  }

  private say(problem: string | null): void {
    if (problem === null) return;
    this.alert = problem;
    this.changed();
  }

  // MARK: Hosts

  get hosts(): readonly Host[] { return this.hostList; }
  host(id: string): Host | undefined { return this.hostList.find((h) => h.id === id); }
  get hasLocalHost(): boolean { return this.saved.hosts.some((h) => h.kind === 'local'); }

  private makeHost(c: HostConfig): Host {
    const p = this.o.profile;
    const deps: HostDeps = {
      profile: p, side: hostSide(p, this.o.writtenBy), env: this.o.env, isolated: this.o.isolated,
      cookies: this.p.cookies(c.id), fetch: this.p.fetch, freePort: () => this.p.freePort(), now: () => this.p.now(),
      log: (line) => { void this.logs.web.write(webLogLine(new Date(this.p.now()), line)); },
      installLog: this.logs.install, downloads: this.p.downloads, timing: this.o.timing,
      note: (line) => { this.note(line); },
      hold: this.o.hold ?? null,
      olderDev: this.o.olderDev ?? null,
    };
    if (!isLocal(c)) {
      const socket = this.hostSocket(c);
      deps.commandSocket = () => socket;
    }
    let runningZellij: string[] = [];
    const events: HostEvents = {
      changed: () => { this.tellThemes(); this.changed(); },
      listed: (h) => {
        // A zellij page can stay painted after its socket closes, without reloading. Only
        // act on transitions: a fresh page can be attaching to a session that still lists as ended.
        if (h.listComplete) {
          const ended = R.endedViews(runningZellij, (name) => h.status(name));
          runningZellij = h.live.filter((session) => session.holder === 'zellij' && !session.exited).map((session) => session.name);
          for (const name of ended) {
            if (this.attached.get(h.id)?.has(name) === true) this.terminalEnded(h.id, name);
          }
        }
        this.hostListed(h);
        this.tellThemes();
        // A list some holder has still to add to lacks sessions that run: their tabs stay.
        if (h.listComplete) this.conversations.sessionsListed(h.id, new Set(this.items(h).map((it) => it.name)));
        this.conversations.hostUp(h.id);
        this.changed();
      },
      configChanged: (h) => { this.hostConfigChanged(h); },
      reloadPages: (h) => {
        for (const name of R.endedViews(this.attached.get(h.id) ?? [], (n) => h.status(n))) {
          void this.p.terminals.drop(h.id, name);
          this.detach(h.id, name);
        }
        this.p.terminals.reload(h.id);
        this.changed();
      },
      agentsChanged: (h, before) => {
        const tabs = this.tabPanes(h);
        const told = AT.withTabPanes(before, this.toldTabs.get(h.id) ?? []);
        this.toldTabs.set(h.id, tabs);
        this.apply(this.attention.update({ id: h.id, name: h.name, agents: AT.withTabPanes(h.agents, tabs) }, told, this.hostAgents(), this.seen, this.p.now()));
      },
      agentsPolled: () => { this.sweep(); },
    };
    return this.o.host === undefined ? new Host(c, deps, events) : this.o.host(c, deps, events);
  }

  addHost(c: HostConfig): Host {
    this.saved.hosts.push(c);
    this.save();
    const h = this.makeHost(c);
    this.hostList.push(h);
    h.connect();
    this.changed();
    return h;
  }

  async removeHost(id: string): Promise<void> {
    const h = this.host(id);
    if (h === undefined) return;
    this.p.terminals.dropAll(id);
    this.viewer.closeHost(id);
    if (this.selection?.host === id) this.select(null);
    this.hostList = this.hostList.filter((x) => x !== h);
    this.saved.hosts = this.saved.hosts.filter((x) => x.id !== id);
    this.saved.folders = Object.fromEntries(Object.entries(this.saved.folders).filter(([k]) => k !== id));
    this.attached.delete(id);
    this.conversations.hostGone(id);
    this.toldTabs.delete(id);
    for (const k of [...this.shownTabs.keys()]) if (R.refFromKey(k).host === id) this.shownTabs.delete(k);
    // A question about it would have nothing to show, and the overlay would stay up empty.
    if (this.confirmInstall?.host === id) this.confirmInstall = null;
    if ((this.confirm?.kind === 'removeHost' || this.confirm?.kind === 'fullAccess') && this.confirm.host === id) this.confirm = null;
    this.save();
    if (this.favourites.some((r) => r.host === id)) this.setFavourites(S.withoutHost(this.favourites, id));
    if (this.order.some((r) => r.host === id)) this.setOrder(S.withoutHost(this.order, id));
    this.changed();
    // Its socket goes first: a request from it now has no host, and is refused anyway.
    if (this.sockets.delete(id)) await this.server.close(via(id));
    await h.stop();
  }

  private moveHost(from: number, to: number): void {
    const h = this.hostList[from];
    if (h === undefined || to < 0 || to >= this.hostList.length) return;
    const list = this.hostList.filter((_, i) => i !== from);
    list.splice(to, 0, h);
    this.hostList = list;
    this.saved.hosts = list.map((x) => x.config);
    this.save();
    this.changed();
  }

  private hostConfigChanged(h: Host): void {
    const i = this.saved.hosts.findIndex((c) => c.id === h.id);
    if (i < 0) return;
    this.saved.hosts[i] = h.config;
    this.save();
    this.changed();
  }

  /** The host the Host menu acts on. */
  get menuHost(): Host | null { return R.menuHost(this.hostList, this.selection?.host ?? null); }

  /** The Mac woke: hosts are checked once it has settled. */
  woke(): void { this.later(this.o.timing?.wakeMs ?? 2000, () => { for (const h of this.hostList) h.wake(); }); }

  /** The network came back or changed. */
  networkChanged(): void { this.later(this.o.timing?.networkMs ?? 1000, () => { for (const h of this.hostList) h.wake(); }); }

  // MARK: Remembered folders and the sidebar

  folders(host: string): readonly { path: string; lastOpened: number | null }[] { return this.saved.folders[host] ?? []; }

  remember(path: string, host: string, opened: boolean): void {
    const next = R.remember(this.folders(host), path, opened, this.p.now());
    if (next === null) return;
    this.saved.folders[host] = next;
    this.save();
    this.changed();
  }

  forget(path: string, host: string): void {
    this.saved.folders[host] = R.forget(this.folders(host), path);
    this.save();
    const name = nameForDisplayPath(path);
    // Its row gone, its agent tabs go too; a running session keeps its row, and them.
    const h = this.host(host);
    if (h !== undefined && !this.items(h).some((it) => it.name === name)) this.sessionGone({ host, name });
    this.dropRef({ host, name });
    if (R.sameRef(this.selection, { host, name: nameForDisplayPath(path) })) this.select(null);
    this.changed();
  }

  /** A host's rows, in the order the person set (favourites among them). */
  items(h: Host): R.SessionItem[] { return S.ordered(h.id, R.sessionItems(this.folders(h.id), h.live), this.order); }

  private hostItems(): S.HostItems[] { return this.hostList.map((h) => ({ id: h.id, items: this.items(h) })); }

  /** Every session row across hosts, in sidebar order: favourites first. */
  allRefs(): Ref[] { return S.sidebarRefs(this.favourites, this.hostItems()); }

  // MARK: Favourites and the order

  private setFavourites(list: Ref[]): void {
    this.favourites = list;
    this.p.settings.set('FavoriteSessions', S.refLines(list));
    this.changed();
  }

  private setOrder(list: Ref[]): void {
    this.order = list;
    this.p.settings.set('SessionOrder', S.refLines(list));
    this.changed();
  }

  /** `at`: its place among the favourites shown. */
  private setFavourite(ref: Ref, on: boolean, at: number | null): void {
    if (!on) { this.setFavourites(S.removeFavourite(this.favourites, ref)); return; }
    if (!this.exists(ref)) return;
    // A place among those shown, as the sidebar counts, put back among them all.
    const shown = S.shownFavourites(this.favourites, this.hostItems());
    const before = at === null ? undefined : shown.filter((f) => !R.sameRef(f, ref))[at];
    const i = before === undefined ? null : this.favourites.findIndex((f) => R.sameRef(f, before));
    this.setFavourites(S.addFavourite(this.favourites, ref, i));
  }

  /** A row dragged within its host's list (as shown: favourites left out). */
  private moveSession(host: string, from: number, to: number): void {
    const h = this.host(host);
    if (h === undefined) return;
    const names = this.items(h).filter((it) => !S.isFavourite(this.favourites, { host, name: it.name })).map((it) => it.name);
    this.setOrder(S.moveSession(this.order, host, names, from, to));
  }

  /** A deleted session, or a forgotten folder, leaves Favourites and the order. */
  private dropRef(ref: Ref): void {
    if (S.isFavourite(this.favourites, ref)) this.setFavourites(S.withoutRef(this.favourites, ref));
    if (this.order.some((r) => R.sameRef(r, ref))) this.setOrder(S.withoutRef(this.order, ref));
  }

  private copySessionPath(ref: Ref): string | null {
    const h = this.host(ref.host);
    const path = displayPathForName(ref.name);
    if (h === undefined || path === null) return 'This session has no folder.';
    this.p.writeClipboard(S.pathToCopy(path, h.home));
    return null;
  }

  // MARK: Overlays

  private showSheet(i: Extract<Intent, { kind: 'sheet' }>): void {
    if (i.sheet === 'newSession') {
      const host = i.host ?? this.selection?.host ?? this.hostList[0]?.id;
      if (host === undefined) return;
      this.overlay = { kind: 'newSession', host };
    } else {
      this.overlay = { kind: i.sheet };
    }
    this.changed();
  }

  // MARK: Queries

  /** A page's question with an answer: the palette's commands and folders, and the sheets. */
  async ask<Q extends Query>(q: Q): Promise<AnswerTo<Q>> {
    return await this.answerQuery(q) as AnswerTo<Q>;
  }

  private async answerQuery(q: Query): Promise<Answers[keyof Answers]> {
    switch (q.kind) {
      case 'run': return this.runCommand(q.command, q.argument);
      case 'folders': {
        const h = this.host(q.host);
        return h === undefined || !isReady(h.state) ? [] : h.folderNames(F.listed(q.parent));
      }
      case 'newSession': return this.closingSheet('newSession', await this.newSession(q.host, q.folder));
      case 'screenPaths': return this.screenPaths();
      case 'openFile': return this.closingSheet('openFile', await this.openTyped(q.input));
      case 'checkHost': return this.checkHost(q);
    }
  }

  /** A sheet's action is done (no problem): the sheet goes, if it is still up. */
  private closingSheet(kind: 'newSession' | 'openFile', problem: string | null): string | null {
    if (problem === null && this.overlay?.kind === kind) { this.overlay = null; this.changed(); }
    return problem;
  }

  /** A palette command: its problem, or null once it is done, and the palette goes. */
  private async runCommand(name: string, arg: string): Promise<string | null> {
    const before = this.overlay;
    const r = paletteRun(this.snapshot(), name, arg);
    // Counted here, or by `dispatch` once it is done (`countedWhenDone`).
    const later = r.kind === 'intent' && countedWhenDone(r.intent);
    if (!later) this.used(runId(r), 'palette');
    let problem: string | null = null;
    switch (r.kind) {
      case 'problem': return r.text;
      case 'intent': await this.dispatch(r.intent, later ? 'palette' : undefined); break;
      case 'newSession': problem = await this.newSession(r.host, r.folder); break;
      case 'agentTab': {
        const t = await this.addAgentTab(r.ref, r.command, { remember: true, show: true });
        if (!t.ok) problem = t.message;
        break;
      }
      case 'openFile': problem = await this.openTyped(r.input); break;
      case 'editFile': problem = await this.editTyped(r.input); break;
      case 'move':
        // The terminal has to be in sight for a move: the palette goes first.
        if (before?.kind === 'palette' && this.overlay === before) { this.overlay = null; this.changed(); }
        await this.terminalMove(r.move, false);
        return null;
    }
    // A command that brought up a sheet (or the palette again) leaves that up.
    if (problem === null && before?.kind === 'palette' && this.overlay === before) { this.overlay = null; this.changed(); }
    return problem;
  }

  /** The files and folders the selected session's terminal shows, newest first (Open File). */
  private async screenPaths(): Promise<ScreenPath[]> {
    const ref = this.selection;
    const h = ref === null ? undefined : this.host(ref.host);
    if (ref === null || h === undefined || !(this.attached.get(h.id)?.has(ref.name) ?? false)) return [];
    const rows = await this.p.terminals.screenRows(h.id, ref.name);
    if (rows.length === 0) return [];
    return Sh.screenPathList(await h.resolvePaths(ref.name, rows).catch(() => []));
  }

  /** A path typed in Open File or after ":open": on the selected session's host (else the first one connected), relative to its folder. */
  private async openTyped(input: string): Promise<string | null> {
    const id = Sh.openFileHost(this.snapshot());
    const h = id === null ? undefined : this.host(id);
    if (h === undefined) return Sh.openFileNote(null, null);
    const session = this.selection?.host === h.id ? this.selection.name : null;
    return this.openFile(input, h, R.openFileBase(this.selection, h.id, h.home), session);
  }

  /** A path typed after ":edit", found as ":open" finds it, opened in the editor. */
  private async editTyped(input: string): Promise<string | null> {
    const id = Sh.openFileHost(this.snapshot());
    const h = id === null ? undefined : this.host(id);
    if (h === undefined) return Sh.openFileNote(null, null);
    const f = R.fileToOpen(input, h.home, R.openFileBase(this.selection, h.id, h.home));
    if ('problem' in f) return f.problem;
    const info = await h.fileInfo(f.path);
    // A new file, in a folder that is there: the editor makes it.
    if (info === null && (await h.fileInfo(editorFolder(f.path)))?.isDirectory !== true) return R.notOnHost(f.path, h.home, h.name);
    if (info?.isDirectory === true) return isAFolder(abbreviate(f.path, h.home));
    return this.edit(h, f.path, f.line, this.selection?.host === h.id ? this.selection.name : null);
  }

  /** Add Host's check of a new entry (0.2's AddHostSheet), which adds it once it passes. */
  private async checkHost(q: Extract<Query, { kind: 'checkHost' }>): Promise<HostCheck> {
    const out: HostCheck = { passed: [], problem: null, warning: null, canInstall: false, added: false };
    const refusal = Sh.addHostRefusal(q.kindOf, q.target, this.saved.hosts.map((h) => ({ kind: h.kind, target: h.target })));
    if (refusal !== null) return { ...out, problem: refusal };
    const target = trimWhitespace(q.target);
    const setup: SSHSetup | null = q.kindOf === 'local' ? null : { target, controlPath: '', isolated: this.o.isolated };
    const probe = async () => Sh.addHostReport(q.kindOf, target, await runOnce(setup, this.o.env, Sh.addHostProbe, { timeoutMs: 40_000 }));
    let report = await probe();
    if (q.install && report.canInstall) {
      const f = this.o.profile.folders;
      const relay = macRelay({ caches: f.caches, temp: f.temp, home: this.o.home, env: this.o.env, fetch: this.p.downloads });
      const r = await installZellij({ setup, env: this.o.env, system: report.system, place: q.kindOf === 'local' ? 'This Mac' : target },
        relay, this.logs.install, () => new Date(this.p.now()), () => undefined);
      if (r.kind === 'failed') return { ...out, passed: report.passed, problem: r.message, canInstall: r.canRetry };
      report = await probe();
    }
    if (report.problem !== null || report.home === null) return { ...out, passed: report.passed, problem: report.problem, canInstall: report.canInstall };
    if (!q.anyway) {
      const warning = Sh.sameMachine(report.home, report.hostname, await this.hostnames(report.home));
      if (warning !== null) return { ...out, passed: report.passed, warning };
    }
    let id = randomUUID().toUpperCase();
    while (Sh.viaTaken(id, this.saved.hosts.map((h) => h.id))) id = randomUUID().toUpperCase();
    this.addHost({ id, name: Sh.hostName(q.name, q.kindOf, target), kind: q.kindOf, target: q.kindOf === 'local' ? null : target, tokenName: null, fullAccess: false });
    return { ...out, passed: report.passed, added: true };
  }

  /** The hosts already added that have this home, and their names for themselves. */
  private async hostnames(home: string): Promise<{ name: string; home: string; hostname: string | null }[]> {
    const same = this.hostList.filter((h) => h.home === home && isReady(h.state));
    return Promise.all(same.map(async (h) => {
      const r = await h.run(Sh.hostnameScript, { timeoutMs: 10_000 }).catch(() => null);
      return { name: h.name, home: h.home, hostname: r === null ? null : trimWhitespace(r.stdout) || null };
    }));
  }

  /** The person answered the question in `confirm`. */
  private async answer(yes: boolean): Promise<void> {
    const c = this.confirm;
    this.confirm = null;
    this.changed();
    if (c?.kind === 'paste' || c?.kind === 'download') {
      this.answers.get(c.id)?.(yes);
      this.answers.delete(c.id);
      return;
    }
    if (!yes || c === null) return;
    switch (c.kind) {
      case 'removeHost': await this.removeHost(c.host); break;
      case 'fullAccess': this.host(c.host)?.setFullAccess(true); break;
    }
  }

  /** A paste or download waiting for the person's OK, by its question's id. */
  private readonly answers = new Map<string, (yes: boolean) => void>();

  private question(kind: 'paste' | 'download', title: string, message: string): Promise<boolean> {
    const id = randomUUID();
    return new Promise((resolve) => {
      this.answers.set(id, resolve);
      this.putUp({ kind, id, title, message });
    });
  }

  /**
   * Puts a question up. A newer question replaces an older one, which counts as No: a paste or
   * download waiting on it is told so. The menu bar works while one is up, so Full Access or
   * Remove Host can come over a paste's question.
   */
  private putUp(next: Confirm): void {
    const c = this.confirm;
    if (c?.kind === 'paste' || c?.kind === 'download') {
      this.answers.get(c.id)?.(false);
      this.answers.delete(c.id);
    }
    this.confirm = next;
    this.changed();
  }

  /** A session (running, or a remembered folder) still there to go to. */
  exists(ref: Ref): boolean {
    const h = this.host(ref.host);
    return h !== undefined && this.items(h).some((it) => it.name === ref.name);
  }

  // MARK: Selection and getting around

  get selected(): Ref | null { return this.selection; }
  private selectedKey(): string | null { return this.selection === null ? null : key(this.selection); }

  select(ref: Ref | null): void {
    if (R.sameRef(ref, this.selection)) return;
    const old = this.selection;
    this.selection = ref;
    this.sweep();
    this.restorePending = false;
    if (!this.navigating) {
      this.history.visit(old === null ? null : key(old), ref === null ? null : key(ref));
      this.saveRecent();
    }
    this.changed();
  }

  private navigate(step: () => string | null): void {
    const k = step();
    if (k === null) { this.p.beep(); return; }
    this.navigating = true;
    this.select(R.refFromKey(k));
    this.navigating = false;
    this.saveRecent();
  }

  private saveRecent(): void {
    this.p.settings.set('RecentSessions', R.recentLines(this.history.recent.map(R.refFromKey)));
  }

  private hostListed(h: Host): void {
    const k = this.history.recent[0];
    const last = k === undefined ? undefined : R.refFromKey(k);
    const r = R.restoreOnListed({
      pending: this.restorePending, selected: this.selection !== null, last, listed: h.id, complete: h.listComplete,
      lastHostKnown: last !== undefined && this.host(last.host) !== undefined, exists: last !== undefined && this.exists(last),
    });
    this.restorePending = r.pending;
    if (r.select !== null) this.select(r.select);
  }

  // MARK: Sessions

  open(ref: Ref): void {
    const h = this.host(ref.host);
    if (h === undefined) return;
    if (this.refused.has(key(ref))) { this.select(ref); return; }
    this.attach(h.id, ref.name);
    const path = displayPathForName(ref.name);
    if (path !== null) this.remember(path, h.id, true);
    this.select(ref);
  }

  private attach(host: string, name: string): void {
    const set = this.attached.get(host) ?? new Set<string>();
    set.add(name);
    this.attached.set(host, set);
  }

  private detach(host: string, name: string): void {
    this.attached.get(host)?.delete(name);
    this.themes.forget(key({ host, name }));
  }

  /** Starts a closed session without showing it. Returns a problem. */
  async startQuietly(ref: Ref): Promise<string | null> {
    const h = this.host(ref.host);
    if (h === undefined) return R.unknownHost;
    const path = R.startFolder(h.status(ref.name), ref.name);
    return path === null ? null : h.startSession(path);
  }

  /** Starts (closed) or resumes (exited, by attaching) a session, and shows it. */
  async startAndOpen(ref: Ref): Promise<void> {
    const problem = await this.startQuietly(ref);
    if (problem !== null) { this.say(problem); return; }
    this.open(ref);
  }

  async newSession(host: string, folderInput: string): Promise<string | null> {
    const h = this.host(host);
    if (h === undefined) return R.unknownHost;
    const r = await h.resolveFolder(folderInput);
    if (!r.ok) return r.message;
    const ref = { host, name: nameForDisplayPath(r.value) };
    this.remember(r.value, host, true);
    if (h.status(ref.name) === 'running') { this.open(ref); return null; }
    await this.startAndOpen(ref);
    return null;
  }

  /** Ends the session's programs; its folder's row stays, to start it again. */
  async quitSession(ref: Ref): Promise<string | null> {
    const h = this.host(ref.host);
    if (h === undefined) return R.unknownHost;
    return this.ended(ref, R.ending.quit, () => h.killSession(ref.name));
  }

  /** Ends the session and forgets it: its row leaves the sidebar. */
  async deleteSession(ref: Ref): Promise<string | null> {
    const h = this.host(ref.host);
    if (h === undefined) return R.unknownHost;
    const problem = await this.ended(ref, R.ending.delete, () => h.deleteSession(ref.name));
    if (problem !== null) return problem;
    this.refused.delete(key(ref));
    this.sessionGone(ref);
    this.dropRef(ref);
    const path = displayPathForName(ref.name);
    if (path !== null) this.forget(path, h.id);
    if (R.sameRef(this.selection, ref)) this.select(null);
    return null;
  }

  private async ended(ref: Ref, label: string, end: () => Promise<string | null>): Promise<string | null> {
    this.ending.set(key(ref), label);
    this.detach(ref.host, ref.name);
    this.changed();
    try {
      // Its page gone first, or it would start the session again (Terminals.drop).
      await this.p.terminals.drop(ref.host, ref.name);
      return await end();
    } finally { this.ending.delete(key(ref)); this.changed(); }
  }

  /** Turns web sharing on for a session started elsewhere, then shows it at that size. */
  async turnOnSharing(ref: Ref, cols: number, rows: number): Promise<void> {
    const h = this.host(ref.host);
    if (h === undefined || this.sharing.has(key(ref))) return;
    this.sharing.add(key(ref));
    this.shareTried.add(key(ref));
    this.changed();
    let problem: string | null;
    try { problem = await h.shareSession(ref.name, cols, rows); } finally { this.sharing.delete(key(ref)); }
    if (problem !== null) { this.say(problem); return; }
    this.refused.delete(key(ref));
    this.open(ref);
  }

  /** Open in Terminal: the user's terminal app attaches to the session (a `.command` file). */
  async openInTerminal(ref: Ref): Promise<string | null> {
    const h = this.host(ref.host);
    if (h === undefined) return R.unknownHost;
    let file: string;
    try {
      file = writeAttachFile(this.o.profile.folders.temp, displayPathForName(ref.name) ?? ref.name, h.name, h.attachCommand(ref.name));
    } catch (e) {
      return attachProblems.prepare(e instanceof Error ? e.message : String(e));
    }
    return (await this.p.openPath(file)) ? null : attachProblems.noApp;
  }

  /**
   * Files or a picture pasted or dropped into a session's terminal (0.2's TerminalPaste): into
   * the pane's folder, or as temporary copies, and their paths typed in as a paste.
   * `cursor` is where the page's terminal has its cursor, which tells the pane apart.
   */
  async paste(o: { host: string; session: string; items: readonly PasteItem[]; mode: T.PasteMode; cursor: { x: number; y: number } | null }): Promise<void> {
    const h = this.host(o.host);
    if (h === undefined || o.items.length === 0) return;
    if (!isReady(h.state)) { this.say(T.pasteNotConnected(h.name)); return; }
    let pane: FocusedPane | null = null;
    if (o.mode !== 'asPaths') {
      pane = await h.focusedPane(o.session, o.cursor);
    }
    const place = T.pastePlace(o.mode, pane);
    if ('problem' in place) { this.say(place.problem); return; }
    const files = o.items.flatMap((i) => (i.kind === 'file' ? [i.path] : []));
    if (T.typesOwnPaths(h.isLocal, place, files.length === o.items.length)) {
      this.p.terminals.paste(o.host, o.session, typedPaths(files));
      return;
    }
    const size = await localSize(o.items);
    const what = T.pasteWhat(o.items.map(itemName));
    const ask = T.pasteAsk(what, size, h.name, place, h.home);
    if (ask !== null && !(await this.question('paste', ask.message, ask.detail))) return;
    const job = new TransferJob();
    const id = this.beginTransfer(T.pasteTitle(h.isLocal, what, place, h.home, h.name), size, job);
    const r = await h.sendFiles(o.items, place, job, (n) => { this.transferProgress(id, n); });
    if (!r.ok) { this.failTransfer(id, T.pasteFailed(r.message), job.cancelled); return; }
    const done = T.pasted(what, place, r.value, h.name, h.home);
    this.p.terminals.paste(o.host, o.session, typedPaths(done.typed));
    this.finishTransfer(id, done.title, done.detail, { quietly: done.quietly });
  }

  // MARK: Events from the terminals

  /**
   * zellij switched a terminal to another session: from inside it (`moved`), or its picker
   * asked for one. Shows that one and keeps the sidebar in step.
   */
  terminalSwitched(host: string, from: string, to: string, moved: boolean): void {
    const h = this.host(host);
    if (h === undefined) return;
    if (moved) {
      this.detach(host, from);
      // The page shows `to` now, with no load of its own.
      this.themes.loaded(key({ host, name: to }));
      this.tellThemes();
    }
    if (R.followSwitch(moved, R.sameRef(this.selection, { host, name: from })) === 'keep') {
      this.attach(host, to);
      const path = displayPathForName(to);
      if (path !== null) this.remember(path, host, true);
    } else {
      this.open({ host, name: to });
    }
    void h.refreshSessions();
  }

  terminalEnded(host: string, name: string): void {
    void this.p.terminals.drop(host, name);
    this.detach(host, name);
    this.changed();
  }

  /** The session turned the web client away (sharing off): a note, not retried. */
  terminalRefused(host: string, name: string): void {
    this.refused.add(key({ host, name }));
    void this.countClients({ host, name });
    void this.p.terminals.drop(host, name);
    this.detach(host, name);
    this.changed();
  }

  /**
   * The page wants to load again by itself (zellij does after its connection drops). Only when
   * the session still runs: otherwise zellij would start an ended one again.
   */
  async mayReload(host: string, name: string): Promise<boolean> {
    const h = this.host(host);
    if (h === undefined || this.ending.has(key({ host, name })) || !isReady(h.state)) return false;
    // A list that failed, or came while the host reconnected, says nothing about the session.
    if (!(await h.refreshSessions()) || !isReady(h.state)) return false;
    return h.status(name) === 'running';
  }

  /** The app came to the front, a window was shown, or hidden. */
  focusChanged(): void {
    this.sweep();
    // Back from a terminal: one may be attached to a refused session now.
    if (this.selection !== null && this.refused.has(key(this.selection))) void this.countClients(this.selection);
  }

  private async countClients(ref: Ref): Promise<void> {
    const n = await this.host(ref.host)?.clientCount(ref.name) ?? null;
    if (!this.refused.has(key(ref))) return;
    this.clients.set(key(ref), n);
    this.changed();
  }

  // MARK: Agents and attention

  private readonly seen = (host: string, a: AgentPane): boolean => {
    const f = this.p.focus();
    const ref = { host, name: a.session };
    const selected = R.sameRef(this.selection, ref);
    const shownTab = this.shownTab(ref);
    if (AT.isTabPane(a.paneID)) return AT.tabOnScreen({ ...f, selected, shownTab }, a);
    // An agent tab shown in its place hides the terminal, and the panes in it.
    return shownTab === null && onScreen({ ...f, selected, tabs: this.host(host)?.shownTabs(a.session) }, a);
  };

  private hostAgents(): HostAgents[] { return this.hostList.map((h) => ({ id: h.id, name: h.name, agents: this.agentsOf(h) })); }

  /** A host's agents, its agent tabs among them. */
  private agentsOf(h: Host): ReadonlyMap<string, readonly AgentPane[]> { return AT.withTabPanes(h.agents, this.tabPanes(h)); }

  /** The host's tabs as attention counts them: once their history is in, and only those with a row to show them in. */
  private tabPanes(h: Host): AgentPane[] {
    const tabs = this.conversations.tabs.filter((t) => t.host === h.id && this.conversations.inAttention(t));
    if (tabs.length === 0) return [];
    const rows = new Set(this.items(h).map((it) => it.name));
    return tabs.filter((t) => rows.has(t.session)).map((t) => this.conversations.pane(t));
  }

  /** A tab of the host changed state: attention hears of it as of a poll. */
  private tabsChanged(host: string): void {
    const h = this.host(host);
    if (h === undefined) return;
    const tabs = this.tabPanes(h);
    const told = AT.withTabPanes(h.agents, this.toldTabs.get(h.id) ?? []);
    this.toldTabs.set(h.id, tabs);
    this.apply(this.attention.update({ id: h.id, name: h.name, agents: AT.withTabPanes(h.agents, tabs) }, told, this.hostAgents(), this.seen, this.p.now()));
  }

  private sweep(): void { this.apply(this.attention.sweep(this.hostAgents(), this.seen)); }

  private apply(out: AttentionOut): void {
    for (const n of out.post) this.p.notifications.post(n);
    if (out.withdraw.length > 0) this.p.notifications.withdraw(out.withdraw);
    // A tab isn't zellij's: only panes are marked there.
    for (const m of out.markSeen) if (!AT.isTabPane(m.paneID)) void this.host(m.host)?.markSeen(m.session, m.paneID);
    this.p.notifications.badge(this.attention.badge(this.hostAgents()));
    this.changed();
  }

  /** Every agent of the sessions in the sidebar, in its order, with its host. */
  private sidebarAgents(): [AgentPane, Host][] {
    return this.hostList.flatMap((h) => {
      const agents = this.agentsOf(h);
      return this.items(h).flatMap((it) => (agents.get(it.name) ?? []).map((a): [AgentPane, Host] => [a, h]));
    });
  }

  /** The agents waiting on the person, most urgent first. */
  waitingAgents(): [AgentPane, Host][] {
    return waitingOrder(this.sidebarAgents(), ([a, h]) => this.attention.shownState(h.id, a), ([a, h]) => this.attention.isWaiting(h.id, a));
  }

  /** Shows a session with one of its agents in front. */
  focus(a: AgentPane, h: Host): void {
    const ref = { host: h.id, name: a.session };
    for (const step of R.focusSteps(this.refused.has(key(ref)), AT.isTabPane(a.paneID))) {
      switch (step) {
        case 'willShow': h.willShow(a.session, a.tabID); break;
        case 'showTab': this.showTab(ref, AT.tabNumberOf(a.paneID)); break;
        // A pane is in the terminal, so the terminal comes back in front of a tab.
        case 'open': this.shownTabs.delete(key(ref)); this.open(ref); break;
        case 'markSeen': {
          // Its notification goes whatever it was.
          const k = attentionKey(h.id, a);
          const out = this.attention.markSeen(h.id, a);
          this.apply(out.withdraw.includes(k) ? out : merge(out, { post: [], withdraw: [k], markSeen: [] }));
          break;
        }
        case 'focus': void h.focus(a.session, a.tabID, a.paneID); break;
      }
    }
  }

  /** From a notification: the agent may have moved on, so it is looked up again. */
  jump(host: string, session: string, paneID: number): void {
    const h = this.host(host);
    if (h === undefined) return;
    const a = R.agentToJump(this.agentsOf(h).get(session), paneID);
    if (a !== null) this.focus(a, h);
    // A tab attention isn't told of yet (its history is loading): shown all the same. One
    // closed since: the session, as it was, like a pane that has gone.
    else if (AT.isTabPane(paneID) && this.conversations.find({ host, session, number: AT.tabNumberOf(paneID) }) !== undefined) this.showTab({ host, name: session }, AT.tabNumberOf(paneID));
    else this.open({ host, name: session });
  }

  /** ⌘] ⌘[: the next or previous line under the selected session, its agents' panes and its conversations. */
  private stepAgent(delta: 1 | -1): void {
    const sel = this.selection;
    const row = sel === null ? undefined : this.snapshot().hosts.find((h) => h.id === sel.host)?.sessions.find((r) => r.ref.name === sel.name);
    if (sel === null || row === undefined) { this.p.beep(); return; }
    const session = R.refKey(sel);
    const to = S.agentStep(S.sessionAgents(row), delta, this.lastStep?.session === session ? this.lastStep.paneID : null);
    if (to === null) { this.p.beep(); return; }
    this.lastStep = { session, paneID: to };
    this.jump(sel.host, sel.name, to);
  }

  /** ⌘J: the most urgent waiting agent; again, the next one. */
  private focusNextWaiting(): void {
    const list = this.waitingAgents();
    const keys = list.map(([a, h]) => attentionKey(h.id, a));
    const i = nextJump(keys, this.lastJump);
    const next = list[i];
    if (next === undefined) { this.p.beep(); return; }
    this.lastJump = keys[i] ?? null;
    this.focus(next[0], next[1]);
  }

  /** Every agent of the running sessions, in the sidebar's order, with its host. */
  allAgents(): [AgentPane, Host][] {
    return this.hostList.flatMap((h) => this.items(h).filter((it) => it.status === 'running')
      .flatMap((it) => (h.agents.get(it.name) ?? []).map((a): [AgentPane, Host] => [a, h])));
  }

  /** How the app shows an agent: its state, whether it waits on the person, and since when. */
  agentView(h: Host, a: AgentPane): { state: AgentState; waiting: boolean; since: number | null } {
    return { state: this.attention.shownState(h.id, a), waiting: this.attention.isWaiting(h.id, a), since: this.attention.since(h.id, a) };
  }

  markAgentSeen(h: Host, a: AgentPane): void { this.apply(this.attention.markSeen(h.id, a)); }

  /** Marks every agent of these hosts seen (all of them: the menu's Mark All Seen). */
  markAllSeen(hosts: readonly Host[] = this.hostList): void {
    const ids = new Set(hosts.map((h) => h.id));
    this.apply(this.attention.markAllSeen(this.hostAgents().filter((x) => ids.has(x.id))));
  }

  /** The agent a new tab in a session of `h` starts: the one last started if `h` has it. */
  agentForTab(h: Host): string | null { return R.tabAgent(this.lastAgent, h.tools); }

  /** What ⌘T starts in the selected session. */
  tabAgent(): string | null {
    const h = this.selection === null ? undefined : this.host(this.selection.host);
    return R.tabAgent(this.lastAgent, h === undefined ? null : h.tools);
  }

  // MARK: Agent tabs (M5)

  /** Called with each tab whose conversation changed: the view showing it reads it again. */
  watchConversations(f: (tab: AT.TabRef) => void): () => void {
    this.conversationWatchers.add(f);
    return () => { this.conversationWatchers.delete(f); };
  }

  /** The tab's conversation as the app has it, or null when there's no such tab. */
  conversationOf(tab: AT.TabRef): Conversation | null {
    const t = this.conversations.find(tab);
    return t === undefined ? null : this.conversations.conversation(t);
  }

  /**
   * A link clicked in the tab's conversation: a file opens in the viewer, on the tab's host and
   * in its folder. Returns a web address for the browser.
   */
  followAgentLink(tab: AT.TabRef, href: string, via?: Via): string | null {
    const t = this.conversations.find(tab);
    const h = t === undefined ? undefined : this.host(t.host);
    if (t === undefined || h === undefined) return null;
    const to = conversationLink(href, t.folder, h.home);
    if (to !== null && via !== undefined) this.used(linkIds.conversationLink, via);
    if (to?.kind === 'external') return to.url;
    if (to?.kind === 'file') this.viewer.open(t.host, to.path, to.line, t.session);
    return null;
  }

  /**
   * A conversation with the agent in a new tab of the session, working in its folder; shown,
   * unless the person went elsewhere while it started.
   */
  async newConversation(ref: Ref, agent: AgentKind): Promise<string | null> {
    const r = await this.addConversation(ref, agent, { show: true });
    return r.ok ? null : r.message;
  }

  /**
   * A new agent tab in a session's folder, with its number. `show`: in place of the terminal
   * (from the app; `tessera new --agent --go`), and shown only if the person stayed.
   */
  async addConversation(ref: Ref, agent: AgentKind, o: { show: boolean }): Promise<{ ok: true; value: number } | { ok: false; message: string }> {
    const no = (message: string) => ({ ok: false as const, message });
    const h = this.host(ref.host);
    if (h === undefined) return no(R.unknownHost);
    const folder = AT.tabFolder(ref.name, h.home);
    if (folder === null) return no(`${h.name} is not connected.`);
    const row = (): boolean => this.items(h).some((it) => it.name === ref.name);
    if (!row()) return no(R.noSuchSession(ref.name));
    const before = this.selection === null ? null : key(this.selection);
    const r = await this.conversations.newTab(h.id, ref.name, agent, folder);
    if (!r.ok) return r;
    const tab = { host: h.id, session: ref.name, number: r.value.number };
    // Deleted or forgotten while it started: the tab has nowhere to be.
    if (this.host(h.id) !== h || !row()) { this.conversations.close(tab); return no(R.noSuchSession(ref.name)); }
    const done = { ok: true as const, value: tab.number };
    if (!o.show) { this.changed(); return done; }
    const here = this.selection === null ? null : key(this.selection);
    if (here === before) { this.showTab(ref, tab.number); return done; }
    this.shownTabs.set(key(ref), tab.number);
    this.changed();
    return done;
  }

  /** Sends a prompt to an agent tab; what went wrong, if it didn't go, is said and returned. */
  async sendPrompt(tab: AT.TabRef, text: string): Promise<string | null> {
    const problem = await this.conversations.send(tab, text);
    this.say(problem);
    return problem;
  }

  /** A prompt from the conversation's page: one that didn't go, and isn't queued, goes back to its composer, and why is said. */
  async pagePrompt(tab: AT.TabRef, key: string, text: string): Promise<ToPage | null> {
    const problem = await this.conversations.send(tab, text);
    this.say(problem);
    return problem === null ? null : { kind: 'unsent', tab: key, text };
  }

  /** Edit, Remove or Send Now on a queued prompt, from the page: Edit's text goes back to the composer. */
  async pageQueued(tab: AT.TabRef, key: string, id: number, act: 'edit' | 'remove' | 'now', via?: Via): Promise<ToPage | null> {
    // Counted once it was done: a prompt already gone, or Send Now refused, isn't.
    const done = () => { if (via !== undefined) this.used(queueActId(act), via); };
    if (act === 'now') {
      const queued = this.queueOf(tab).rows.some((r) => r.id === id);
      const problem = await this.conversations.sendQueuedNow(tab, id);
      if (queued && problem === null) done();
      this.say(problem);
      return null;
    }
    const text = this.conversations.unqueue(tab, id);
    if (text !== null) done();
    return act === 'edit' && text !== null ? { kind: 'unsent', tab: key, text } : null;
  }

  /** The last prompt, edited, from the page (Codex): sent in place of its turn; one that didn't go goes back to the composer, and why is said. */
  async pageEdit(tab: AT.TabRef, key: string, turnId: string, text: string, via?: Via): Promise<ToPage | null> {
    const problem = await this.conversations.editLast(tab, turnId, text);
    if (problem === null && via !== undefined) this.used(conversationIds.edit, via);
    this.say(problem);
    return problem === null ? null : { kind: 'unsent', tab: key, text };
  }

  /** Copy, from the page: an agent's message as its Markdown, or a block of code in it, from the conversation the app has. */
  pageCopy(tab: AT.TabRef, turnId: string, itemId: string, block: number | null, via?: Via): void {
    const c = this.conversationOf(tab);
    const text = c === null ? null : copiedText(c, turnId, itemId, block);
    if (text === null) return;
    this.p.writeClipboard(text);
    if (via !== undefined) this.used(block === null ? conversationIds.copy : conversationIds.copyCode, via);
  }

  /** A picture of the tab's conversation, by its place, for its page; null when there is none there to draw. */
  async conversationPicture(tab: AT.TabRef, p: Omit<PicturePlace, 'tab'>): Promise<LoadedPicture | null> {
    const t = this.conversations.find(tab);
    const h = t === undefined ? undefined : this.host(t.host);
    const c = this.conversationOf(tab);
    const s = t === undefined || h === undefined || c === null ? null : pictureSource(c, p, t.folder, h.home);
    return s === null || h === undefined ? null : this.conversationFiles.picture(h, s);
  }

  /** A file of the app's on This Mac, opened in the viewer; false (and said) when This Mac isn't one of the hosts. */
  private async openWritten(name: string, body: string | Uint8Array): Promise<boolean> {
    const mac = this.hostList.find((h) => h.isLocal);
    if (mac === undefined) { this.say(viewerNeedsMac); return false; }
    this.viewer.open(mac.id, await this.conversationFiles.write(name, body), null, null);
    return true;
  }

  /** Open in Viewer on a block's preview, from the page: the block, from the conversation the app has, as a file in the profile's caches. */
  async pagePreview(tab: AT.TabRef, turnId: string, itemId: string, block: number, via?: Via): Promise<void> {
    const c = this.conversationOf(tab);
    const s = c === null ? null : previewSource(c, turnId, itemId, block);
    if (s === null) return;
    const f = snippetFile(s.kind, s.text);
    if (await this.openWritten(f.name, f.body) && via !== undefined) this.used(conversationIds.openPreview, via);
  }

  /**
   * A picture clicked, from the page: a file opens in the viewer on the tab's host, as a link to
   * it would; data is written to a file in the profile's caches first.
   */
  async pagePicture(tab: AT.TabRef, p: Omit<PicturePlace, 'tab'>, via?: Via): Promise<void> {
    const t = this.conversations.find(tab);
    const h = t === undefined ? undefined : this.host(t.host);
    const c = this.conversationOf(tab);
    const s = t === undefined || h === undefined || c === null ? null : pictureSource(c, p, t.folder, h.home);
    if (s === null || t === undefined) return;
    if (s.kind === 'file') {
      this.viewer.open(t.host, s.path, null, t.session);
      if (via !== undefined) this.used(conversationIds.openPicture, via);
      return;
    }
    const bytes = Buffer.from(s.data, 'base64');
    const type = pictureType(bytes);
    if (type === null) return;
    const f = pictureForViewer(type, bytes);
    if (await this.openWritten(f.name, f.body) && via !== undefined) this.used(conversationIds.openPicture, via);
  }

  /**
   * Branch, from the page (Codex): a new tab in the session with the conversation up to the
   * turn, shown unless the person went elsewhere meanwhile; what went wrong is said.
   */
  async pageBranch(tab: AT.TabRef, turnId: string, via?: Via): Promise<void> {
    const ref = { host: tab.host, name: tab.session };
    const before = this.selection === null ? null : key(this.selection);
    const r = await this.conversations.branch(tab, turnId);
    if (!r.ok) { this.say(r.message); return; }
    if (via !== undefined) this.used(conversationIds.branch, via);
    const n = r.value.number;
    const h = this.host(tab.host);
    // Deleted or forgotten while it branched: the tab has nowhere to be.
    if (h === undefined || !this.items(h).some((it) => it.name === tab.session)) {
      this.conversations.close({ ...tab, number: n });
      this.say(R.noSuchSession(tab.session));
      return;
    }
    const here = this.selection === null ? null : key(this.selection);
    if (here === before) { this.showTab(ref, n); return; }
    this.shownTabs.set(key(ref), n);
    this.changed();
  }

  /** What the page shows of the tab's queue. */
  queueOf(tab: AT.TabRef): QueueView {
    const t = this.conversations.find(tab);
    return t === undefined ? noQueue : this.conversations.queueView(t);
  }

  /** Shows the session's terminal, not one of its agent tabs, and opens the session. */
  showTerminal(ref: Ref): void {
    this.shownTabs.delete(key(ref));
    this.open(ref);
    // What is on screen changed even when the selection didn't.
    this.sweep();
  }

  /** The agent tab shown in the session's place, while it is there: a session listed again by its name has none of its old tabs. */
  private shownTab(ref: Ref): number | null {
    const n = this.shownTabs.get(key(ref));
    return n !== undefined && this.conversations.find({ host: ref.host, session: ref.name, number: n }) !== undefined ? n : null;
  }

  /** Shows the session with one of its agent tabs in place of its terminal, or its terminal (null). */
  showTab(ref: Ref, n: number | null): void {
    const there = n !== null && this.conversations.find({ host: ref.host, session: ref.name, number: n }) !== undefined;
    if (there) this.shownTabs.set(key(ref), n); else this.shownTabs.delete(key(ref));
    this.select(ref);
    // What is on screen changed even when the selection didn't.
    this.sweep();
  }

  private closeTab(tab: AT.TabRef): void {
    const ref = { host: tab.host, name: tab.session };
    if (this.shownTabs.get(key(ref)) === tab.number) this.shownTabs.delete(key(ref));
    this.conversations.close(tab);
    this.sweep();
  }

  /** A session deleted or forgotten: its agent tabs go. */
  private sessionGone(ref: Ref): void {
    this.shownTabs.delete(key(ref));
    this.conversations.sessionGone(ref.host, ref.name);
  }

  async newAgentTab(ref: Ref, command: string, remember: boolean): Promise<void> {
    const r = await this.addAgentTab(ref, command, { remember, show: true });
    if (!r.ok) this.say(r.message);
  }

  /** ⇧⌘], ⌘D and the rest (M7): a zellij tab or pane in the selected session. */
  private async terminalMove(move: TerminalMove, repeat: boolean): Promise<void> {
    const ref = this.selection;
    const h = ref === null ? undefined : this.host(ref.host);
    const steps = ref === null || h === undefined ? 'beep' : moveSteps({
      status: h.status(ref.name), refused: this.refused.has(key(ref)), covered: this.covered(),
      conversationShown: this.shownTab(ref) !== null, repeat, busy: h.moveBusy(ref.name),
    });
    if (steps === 'skip') return;
    if (ref === null || h === undefined || steps === 'beep') { this.p.beep(); return; }
    if (steps.showTerminal) this.showTerminal(ref);
    this.say(await h.terminalMove(ref.name, move));
  }

  /** The terminal is out of sight: under the overlay (`overlayShown`), or the viewer fills the window. */
  private covered(): boolean {
    return overlayShown({ overlay: this.overlay, alert: this.alert, confirm: this.confirm, confirmInstall: this.confirmInstall }) || this.viewer.rows().filling;
  }

  private async newTabWithLastAgent(): Promise<void> {
    const ref = this.selection;
    if (ref === null) { this.p.beep(); return; }
    const agent = this.tabAgent();
    if (agent === null) { this.say(R.noAgent(this.host(ref.host)?.name ?? null)); return; }
    // Standing in for a missing one doesn't make it the one you use.
    await this.newAgentTab(ref, agent, agent === this.lastAgent);
  }

  /**
   * Opens a tab running `command` in the session, starting the session first if it is closed.
   * `show`: and shows it (menus, ⌘T); otherwise what is on screen stays (`tessera`). Answers
   * the new tab's pane.
   */
  async addAgentTab(ref: Ref, command: string, o: { prompt?: string | null; remember: boolean; show: boolean }): Promise<{ ok: true; value: number } | { ok: false; message: string }> {
    const h = this.host(ref.host);
    if (h === undefined) return { ok: false, message: R.unknownHost };
    const problem = R.agentProblem(command, h.name, h.tools[command]);
    if (problem !== null) return { ok: false, message: problem };
    if (o.remember && this.lastAgent !== command) {
      this.lastAgent = command;
      this.p.settings.set('LastAgent', command);
    }
    if (o.show) {
      if (h.status(ref.name) !== 'running') await this.startAndOpen(ref);
      // Its tab is in the terminal: a conversation in front would hide it.
      this.showTerminal(ref);
    } else {
      const p = await this.startQuietly(ref);
      if (p !== null) return { ok: false, message: p };
    }
    return h.newAgentTab(ref.name, command, o.prompt ?? null, o.show);
  }

  // MARK: Files

  /**
   * Opens a file of a host in the viewer: "~/x", "/x", or relative to the absolute folder
   * `base` (else home). `session` is the one its Edit opens an editor in. Answers a problem.
   */
  async openFile(input: string, h: Host, base: string | null, session: string | null): Promise<string | null> {
    const f = R.fileToOpen(input, h.home, base);
    if ('problem' in f) return f.problem;
    if (await h.fileInfo(f.path) === null) return R.notOnHost(f.path, h.home, h.name);
    this.viewer.open(h.id, f.path, f.line, session);
    return null;
  }

  private fileAction(action: FileAction, f: FileRef): void {
    const h = this.host(f.host);
    if (h === undefined) return;
    switch (action) {
      case 'view': this.viewer.open(f.host, f.path, f.line, f.session); break;
      case 'copyPath': this.p.writeClipboard(f.path); break;
      case 'copyPathWithTilde': this.p.writeClipboard(abbreviate(f.path, h.home)); break;
      case 'openOnMac': if (!f.isDirectory) this.reported(this.macFiles.open(h, f.path)); break;
      // Only This Mac's: another host's path names nothing here.
      case 'reveal': if (h.isLocal) this.p.reveal(f.path); break;
      case 'copyItem': this.reported(this.macFiles.copy(h, f.path, f.isDirectory)); break;
      case 'download': this.reported(this.macFiles.download(h, f.path, f.isDirectory)); break;
      case 'copyText': this.reported(this.copyText(h, f.path)); break;
      case 'edit': if (!f.isDirectory) this.reported(this.edit(h, f.path, f.line, f.session).then((p) => { this.say(p); })); break;
    }
  }

  /**
   * Open in Editor (0.2's Edit): a new tab of the file's own session if it runs, else of the
   * selected one on that host, else of its first running one. That session is shown first.
   * Answers a problem.
   */
  private async edit(h: Host, path: string, line: number | null, fileSession: string | null): Promise<string | null> {
    const untypable = cannotType(path);
    if (untypable !== null) return untypable;
    const session = editorSession({
      fileSession,
      selected: this.selection?.host === h.id ? this.selection.name : null,
      running: h.live.filter((x) => !x.exited).map((x) => x.name),
    });
    if (session === null) return noSessionForEditor(h.name);
    this.open({ host: h.id, name: session });
    const r = await h.newEditorTab(session, path, line);
    return r.ok ? null : r.message;
  }

  private async copyText(h: Host, path: string): Promise<void> {
    const r = await plainText(h, path);
    if ('problem' in r) this.say(r.problem); else this.p.writeClipboard(r.text);
  }

  /** Work started from a menu says what went wrong itself; anything it didn't expect is said here. */
  private reported(work: Promise<void>): void {
    work.catch((e: unknown) => { this.say(e instanceof Error ? e.message : String(e)); });
  }

  /**
   * A hover preview for a terminal's page, from that terminal's host: `host` is the view's,
   * never one the page names. null while the host isn't connected.
   */
  async preview(host: string, path: string, isDirectory: boolean, line: number | null): Promise<PreviewCard | null> {
    const h = this.host(host);
    if (h === undefined || !isReady(h.state)) return null;
    return hoverPreview(h, (data, picture, ext) => this.p.thumbnail(data, picture, ext), path, isDirectory, line);
  }

  // MARK: Installs and the setup prompt

  private async install(yes: boolean): Promise<void> {
    const c = this.confirmInstall;
    this.confirmInstall = null;
    this.changed();
    const h = c === null ? undefined : this.host(c.host);
    if (!yes || c === null || h === undefined) return;
    if (c.agent === null) { this.say(await h.installZellij()); return; }
    const a = installable.find((x) => x.command === c.agent);
    if (a !== undefined) this.say(await h.installAgent(a));
  }

  private get setupPromptPath(): string { return `${this.o.profile.dataFolder}/Setup Prompt.md`; }

  private async copySetupPrompt(host: string): Promise<void> {
    const h = this.host(host);
    if (h === undefined) return;
    const file = await readFile(this.setupPromptPath, 'utf8').catch(() => null);
    this.p.writeClipboard(h.setupPrompt(file === null ? defaultTemplate : R.setupTemplate(file)));
    this.say(R.setupPromptCopied(h.name, h.isLocal, this.hasLocalHost));
  }

  private async editSetupPrompt(): Promise<void> {
    const f = this.setupPromptPath;
    // The file is the person's to change from here on: opening it counts as a change to the data.
    this.o.saving?.();
    await mkdir(this.o.profile.dataFolder, { recursive: true });
    await writeFile(f, R.setupPromptFile(defaultTemplate), { flag: 'wx' }).catch(() => undefined);
    // As 0.2: when no app opens .md files, TextEdit does.
    if (!await this.p.openPath(f)) await this.p.openWith(f, 'TextEdit');
  }

  // MARK: View settings

  private setFontDelta(d: number): void {
    // Whole steps, as 0.2 kept it (an integer).
    const next = R.clamp(Math.trunc(d), R.fontDeltas);
    if (!Number.isFinite(next) || next === this.fontDelta) return;
    this.fontDelta = next;
    this.p.settings.set('TerminalFontDelta', next);
    this.p.terminals.look({ fontDelta: next, previewMode: this.previewMode });
    this.changed();
  }

  private setAppearance(a: Appearance): void {
    if (a === this.appearance) return;
    this.appearance = a;
    this.p.settings.set('Appearance', a);
    this.p.appearance(a);
    this.changed();
  }

  /**
   * Main's word on what the pages draw now: after a change of the setting, or of macOS's own
   * (at sunset, under Auto). Each session shown so far follows.
   */
  hueChanged(dark: boolean): void {
    if (dark === this.dark) return;
    this.dark = dark;
    this.tellThemes();
  }

  /**
   * A session's terminal page loaded. Its zellij is told at once, before the page can say
   * whether the session refused it: one started by hand (with a config of its own) takes the
   * switch only if that config names both a theme_dark and a theme_light.
   */
  terminalLoaded(host: string, name: string): void {
    this.themes.loaded(key({ host, name }));
    this.tellThemes();
  }

  /** Tells each session that is due (`SessionThemes`); also when a host changes or lists its sessions. */
  private tellThemes(): void {
    const dark = this.dark;
    const due = this.themes.due(dark, (k) => {
      const ref = R.refFromKey(k), h = this.host(ref.host);
      return themeState({
        host: h === undefined ? undefined : { ready: h.state.kind === 'ready', outdated: h.zellijOutdated, status: h.status(ref.name) },
        refused: this.refused.has(k),
      });
    });
    for (const k of due) {
      const ref = R.refFromKey(k);
      void this.host(ref.host)?.setTheme(ref.name, dark).then((ok) => { if (!ok) this.themes.failed(k, dark); });
    }
  }

  private setPreviewMode(m: PreviewMode): void {
    if (m === this.previewMode) return;
    this.previewMode = m;
    this.p.settings.set('HoverPreviewMode', m);
    this.p.terminals.look({ fontDelta: this.fontDelta, previewMode: m });
    this.changed();
  }

  // MARK: Transfers

  /** A transfer begins; `job` lets the panel cancel it. Answers its id. */
  beginTransfer(title: string, total: number | null, job: TransferJob | null): string {
    const id = randomUUID();
    this.transfers.start(id, title, total, this.p.now());
    if (job !== null) this.jobs.set(id, job);
    this.transfersChanged();
    return id;
  }

  transferProgress(id: string, done: number): void { this.transfers.progress(id, done); this.changed(); }

  finishTransfer(id: string, title: string, detail: string, o: { reveal?: string; quietly?: boolean } = {}): void {
    this.jobs.delete(id);
    this.transfers.finish(id, title, detail, this.p.now(), o);
    this.transfersChanged();
  }

  /** A cancelled transfer just goes. */
  failTransfer(id: string, message: string, cancelled: boolean): void {
    this.jobs.delete(id);
    if (cancelled) this.transfers.dismiss(id); else this.transfers.fail(id, message, this.p.now());
    this.transfersChanged();
  }

  private transfersChanged(): void {
    if (this.transferTimer !== null) clearTimeout(this.transferTimer);
    this.transferTimer = null;
    const now = this.p.now();
    const at = this.transfers.nextChange(now);
    if (at !== null && !this.stopped) this.transferTimer = setTimeout(() => { this.transferTimer = null; this.transfersChanged(); }, at - now);
    this.changed();
  }

  // MARK: state.json

  private get statePath(): string { return `${this.o.profile.dataFolder}/state.json`; }

  private async load(): Promise<SavedState> {
    const text = await readFile(this.statePath, 'utf8').catch(() => null);
    if (text === null) return emptyState();
    const s = parseState(text);
    if (s !== null) return s;
    // Not a state 1.0 can read: kept aside rather than written over.
    const aside = `${this.o.profile.dataFolder}/state ${isoSeconds(new Date(this.p.now())).replaceAll(':', '-')} unreadable.json`;
    await rename(this.statePath, aside).catch(() => undefined);
    this.alert = `Tessera couldn't read its list of hosts, so it starts with none. The file is kept as “${aside.slice(aside.lastIndexOf('/') + 1)}”.`;
    return emptyState();
  }

  /** Writes state.json (in order, whole: a new file renamed over the old). */
  private save(): void {
    const text = stateText(this.saved);
    const dir = this.o.profile.dataFolder;
    this.saving = this.saving.then(async () => {
      this.o.saving?.();
      await mkdir(dir, { recursive: true });
      const part = `${this.statePath}.${String(process.pid)}.part`;
      await writeFile(part, text);
      await rename(part, this.statePath);
    }).catch((e: unknown) => { void this.logs.web.write(webLogLine(new Date(this.p.now()), `could not save state: ${String(e)}`)); });
  }

  /** Waits for state.json to be written. */
  async flushed(): Promise<void> { await this.saving; }

  // MARK: Timers and quitting

  private later(ms: number, f: () => void): void {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.stopped) f(); }, ms);
    this.timers.add(t);
  }

  /** Quitting: every host revokes its token and closes its connection. */
  async shutdown(): Promise<void> {
    this.stopped = true;
    // Begun first: main stops waiting for the hosts after a while (`quitWaitMs`).
    const usage = this.usage.stop();
    this.viewer.stop();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.transferTimer !== null) clearTimeout(this.transferTimer);
    for (const j of this.jobs.values()) j.cancel();
    await this.server.closeAll();
    this.sockets.clear();
    await this.conversations.stop();
    await Promise.all(this.hostList.map((h) => h.stop()));
    await usage;
    // And what was done while the hosts were let go.
    await this.usage.flush();
    await this.saving;
  }
}
