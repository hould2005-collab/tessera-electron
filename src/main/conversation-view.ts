// The conversation's view (M5): one view at the detail's place, showing the agent tab the
// selected session shows (src/core/detail.ts, `agentTab`). Its page is the app's own but has
// no privileges: a partition of its own, a preload that only passes the conversation in and the
// composer's asks out (src/core/conversation-page.ts), and links decided here.
//
// The conversation reaches it whole when a tab is shown, then as patches
// (src/core/conversation-patch.ts), at most one a frame, never in the store's snapshots.

import { join } from 'node:path';
import { ipcMain, Menu, session, WebContentsView, type WebContents } from 'electron';
import type { Store } from '../app/store';
import { tabKey, type TabRef } from '../core/agent-tabs';
import type { Snapshot } from '../core/api';
import type { Conversation } from '../core/conversation';
import type { QueueView } from '../core/prompt-queue';
import { fileStepKey } from '../core/app-keys';
import { servedPreview } from '../core/conversation-actions';
import {
  askAllowed, conversationChannels, fileStepTake, gestureStep, linkAllowed, pageProxy, pageRequestAllowed, parseFromPage, pictureScheme, reloadDelay, webRTCPolicy,
  type ConversationHead, type FileStepKey, type Gesture, type GestureEvent, type GestureVia, type ToPage,
} from '../core/conversation-page';
import { parsePictureURL, picturePolicy } from '../core/conversation-pictures';
import { parsePreviewURL, previewPolicy, previewScheme } from '../core/conversation-preview';
import { conversationPatch } from '../core/conversation-patch';
import { detailState, viewerFills } from '../core/detail';
import type { Layout } from '../core/layout';
import { displayPathForName } from '../core/session-name';
import type { AppWindow } from './window';
import { background } from './appearance';

export const conversationPartition = 'zm-conversation';
/** The most often a changing conversation is sent to the page. */
const frameMs = 32;

export const conversationPreload = (): string => join(import.meta.dirname, '../preload/conversation.cjs');
const rendererDir = (): string => join(import.meta.dirname, '../renderer');
/** Where the page comes from: Vite's server in `npm run dev`, else the app's own files. */
const pageSource = (): { origin: string } | { dir: string } => {
  const dev = process.env.ELECTRON_RENDERER_URL;
  return dev !== undefined ? { origin: dev.replace(/\/+$/, '') } : { dir: rendererDir() };
};

export interface ConversationViewDeps {
  store: Store;
  window: AppWindow;
  /** A web page or mail link, to the person's browser. */
  openExternal(url: string): void;
  log(line: string): void;
}

interface Shown { ref: TabRef; key: string; head: ConversationHead }

/** The tabs in the snapshot, by key: what a message from the page may name. */
function tabsIn(s: Snapshot | null): Map<string, TabRef> {
  const m = new Map<string, TabRef>();
  for (const h of s?.hosts ?? []) {
    for (const r of h.sessions) {
      for (const t of r.agentTabs) {
        const ref = { host: h.id, session: r.item.name, number: t.number };
        m.set(tabKey(ref), ref);
      }
    }
  }
  return m;
}

export class ConversationView {
  readonly view: WebContentsView;
  private readonly wc: WebContents;
  private snapshot: Snapshot | null = null;
  private shown: Shown | null = null;
  /** The page is loaded and listening. */
  private ready = false;
  /** What the page has: the conversation last sent whole or patched to, and its number. */
  private sent: { key: string; conversation: Conversation; seq: number; queue: QueueView | null } | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Hidden under the viewer filling the window. */
  private covered = false;
  /** When a link was last followed, and when the page last crashed or failed to load. */
  private lastLink: number | null = null;
  /** When the person last clicked or typed in the page: a link follows only from that. */
  private lastInput: number | null = null;
  /** The person's last click, Return or Space in the page, until a Copy, Branch or Edit takes it (`gestureStep`). */
  private gesture: Gesture | null = null;
  /** The last ⌥⌘→ or ⌥⌘← that went to the page, until a step the page asks for takes it (`fileStepTake`). */
  private fileKey: FileStepKey | null = null;
  private crashes: number[] = [];

  constructor(private readonly d: ConversationViewDeps) {
    const ses = session.fromPartition(conversationPartition);
    ses.setPermissionRequestHandler((_wc, _p, callback) => { callback(false); });
    ses.setPermissionCheckHandler(() => false);
    // Behind the page's own policy, a second wall: nothing loads but the page's own files, its
    // previews' frames and its pictures; a preview's frame loads nothing.
    const source = pageSource();
    ses.webRequest.onBeforeRequest((details, callback) => {
      const ok = pageRequestAllowed(details.url, source, details.resourceType);
      if (!ok) d.log(`conversation page: refused a request (${details.resourceType})`);
      callback({ cancel: !ok });
    });
    // A preview's WebRTC, which no policy covers, goes nowhere (`pageProxy`).
    void ses.setProxy(pageProxy(source)).catch((e: unknown) => { d.log(`conversation page: no proxy set: ${String(e)}`); });
    // A block of HTML, and a picture, of the tab shown: from main's own copy of the conversation.
    ses.protocol.handle(previewScheme, (req) => this.preview(req.url));
    ses.protocol.handle(pictureScheme, (req) => this.picture(req.url));
    this.view = new WebContentsView({
      webPreferences: { partition: conversationPartition, preload: conversationPreload(), sandbox: true, contextIsolation: true, spellcheck: false },
    });
    this.view.setBackgroundColor(background());
    this.view.setVisible(false);
    const wc = this.wc = this.view.webContents;
    wc.setWebRTCIPHandlingPolicy(webRTCPolicy);
    const page = wc.getURL.bind(wc);
    // Only the page itself (Vite reloads it in `npm run dev`); its links come as asks.
    wc.on('will-navigate', (e) => { if (!samePage(e.url, page())) e.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    // A new page, committed: it says when it is ready. (Not a navigation that was refused, or a
    // change of its #: the page is the same one.)
    wc.on('did-navigate', () => { this.ready = false; this.sent = null; });
    wc.on('render-process-gone', (_e, details) => {
      this.ready = false;
      this.sent = null;
      if (details.reason !== 'clean-exit') this.loadAgain(`gone (${details.reason})`);
    });
    // The page didn't load (in `npm run dev`, Vite was down): an error page says nothing is ready.
    wc.on('did-fail-load', (_e, code, description, _url, mainFrame) => {
      if (!mainFrame || code === -3) return;
      this.ready = false;
      this.sent = null;
      this.loadAgain(`didn't load (${description})`);
    });
    // A release counts as well as a press: a click held past a second still follows its link.
    wc.on('input-event', (_e, i) => {
      if (i.type === 'mouseDown' || i.type === 'mouseUp' || i.type === 'keyDown' || i.type === 'rawKeyDown') this.lastInput = Date.now();
      this.step({ kind: 'mouse', type: i.type });
    });
    wc.on('before-input-event', (_e, i) => {
      this.step({ kind: 'key', type: i.type, key: i.key, meta: i.meta, control: i.control, alt: i.alt, isAutoRepeat: i.isAutoRepeat });
      const delta = i.type === 'keyDown' ? fileStepKey({ code: i.code, meta: i.meta, control: i.control, alt: i.alt, shift: i.shift }) : null;
      if (delta !== null) this.fileKey = { at: Date.now(), delta, repeat: i.isAutoRepeat };
    });
    wc.on('context-menu', (_e, p) => { this.contextMenu(p.isEditable, p.selectionText !== ''); });
    ipcMain.on(conversationChannels.fromPage, (e, raw: unknown) => {
      if (e.sender !== wc) return;
      this.asked(raw);
    });
    d.store.watchConversations((tab) => {
      if (this.shown !== null && tabKey(tab) === this.shown.key) this.later();
    });
    d.window.win.contentView.addChildView(this.view, 0);
    d.window.addView(this.view, 'conversation');
    d.window.onLayout((l, s) => { this.place(l, s); });
    this.load();
  }

  /** The page has loaded and said so: its script ran (the packaged app's test reads it). */
  get pageReady(): boolean { return this.ready; }

  /** Loads the page again, sooner the first time, later each time after. */
  private loadAgain(why: string): void {
    const now = Date.now();
    this.crashes = [...this.crashes.filter((t) => now - t < 5 * 60_000), now];
    const wait = reloadDelay(this.crashes, now);
    this.d.log(`conversation page ${why}: loading it again${wait > 0 ? ` in ${String(wait / 1000)} s` : ''}`);
    setTimeout(() => { if (!this.wc.isDestroyed()) this.load(); }, wait);
  }

  private load(): void {
    const dev = process.env.ELECTRON_RENDERER_URL;
    const loaded = dev !== undefined ? this.wc.loadURL(`${dev}/conversation.html`) : this.wc.loadFile(join(rendererDir(), 'conversation.html'));
    // A load that fails is said, and tried again, by did-fail-load.
    loaded.catch(() => undefined);
  }

  private place(l: Layout, s: Snapshot | null): void {
    this.snapshot = s;
    const d = s === null ? null : detailState(s);
    // At the detail's place: unlike a terminal, it has no smallest size.
    this.view.setBounds(l.detail);
    if (d?.kind !== 'agentTab') {
      this.view.setVisible(false);
      // The page clears what it had: shown again, it is sent whole.
      if (this.shown !== null) { this.shown = null; this.sent = null; this.send({ kind: 'none' }); }
      return;
    }
    const ref = { host: d.host.id, session: d.session.item.name, number: d.tab.number };
    const head: ConversationHead = {
      tab: tabKey(ref), kind: d.tab.kind, title: d.tab.title, host: d.host.name,
      folder: displayPathForName(d.session.item.name) ?? d.session.item.name, link: d.tab.link,
      words: d.tab.words, startAgain: d.tab.startAgain,
    };
    const was = this.shown;
    this.shown = { ref, key: head.tab, head };
    // Under the viewer filling the window it keeps its tab, hidden, and never takes the keys.
    const covered = s !== null && viewerFills(s);
    const uncovered = this.covered && !covered;
    this.covered = covered;
    this.view.setVisible(!covered);
    if (was?.key !== head.tab) {
      this.flush();
      if (!covered) this.d.window.focusView(this.wc);
    } else {
      if (JSON.stringify(was.head) !== JSON.stringify(head)) this.send({ kind: 'head', head });
      // The fill ended: nothing else of the detail is on screen to have the keys.
      if (uncovered) this.d.window.focusView(this.wc);
    }
  }

  private later(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, frameMs);
  }

  /** Sends the shown tab's conversation: whole when the page hasn't it, else what changed. */
  private flush(): void {
    const shown = this.shown;
    if (shown === null || !this.ready) return;
    const c = this.d.store.conversationOf(shown.ref);
    // Not one the store has: the page mustn't go on showing another tab's.
    if (c === null) { this.sent = null; this.send({ kind: 'none' }); return; }
    const sent = this.sent;
    const queue = this.d.store.queueOf(shown.ref);
    let now: NonNullable<typeof sent>;
    if (sent?.key === shown.key) {
      now = sent;
      if (sent.conversation !== c) {
        now = { ...sent, conversation: c, seq: sent.seq + 1 };
        this.send({ kind: 'patch', seq: now.seq, patch: conversationPatch(sent.conversation, c) });
      }
    } else {
      now = { key: shown.key, conversation: c, seq: (sent?.seq ?? 0) + 1, queue: null };
      this.send({ kind: 'show', seq: now.seq, head: shown.head, conversation: c });
    }
    // The same object until the queue changes (`queueView`).
    if (now.queue !== queue) {
      now = { ...now, queue };
      this.send({ kind: 'queue', tab: shown.key, queue });
    }
    this.sent = now;
  }

  /** A preview's frame: the block's HTML, under its policy, or nothing. */
  private preview(url: string): Response {
    const shown = this.shown;
    const html = shown === null ? null : servedPreview(this.d.store.conversationOf(shown.ref), parsePreviewURL(url), shown.key);
    if (html === null) return new Response(null, { status: 404 });
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': previewPolicy, ...plainHeaders } });
  }

  /** A picture of the tab shown, read through its host: an image's bytes, or nothing. */
  private async picture(url: string): Promise<Response> {
    const p = parsePictureURL(url);
    const shown = this.shown;
    const got = shown === null || p?.tab !== shown.key ? null
      : await this.d.store.conversationPicture(shown.ref, p).catch((e: unknown) => { this.d.log(`conversation picture: ${String(e)}`); return null; });
    if (got === null) return new Response(null, { status: 404 });
    return new Response(Buffer.from(got.bytes), { headers: { 'Content-Type': got.type, 'Content-Security-Policy': picturePolicy, ...plainHeaders } });
  }

  private send(m: ToPage): void {
    if (this.ready && !this.wc.isDestroyed()) this.wc.send(conversationChannels.toPage, m);
  }

  private asked(raw: unknown): void {
    const m = parseFromPage(raw);
    if (m === null) { this.d.log('conversation page: a message it may not send'); return; }
    if (m.kind === 'ready') {
      this.ready = true;
      this.sent = null;
      if (this.shown === null) this.send({ kind: 'none' }); else this.flush();
      return;
    }
    if (!askAllowed(m, this.shown?.key ?? null)) {
      // Sent as the tab changed: the prompt goes back to its composer rather than elsewhere.
      if (m.kind === 'send') this.send({ kind: 'unsent', tab: m.tab, text: m.text });
      return;
    }
    const tab = tabsIn(this.snapshot).get(m.tab);
    if (tab === undefined) return;
    const fail = (e: unknown): void => { this.d.log(`conversation ${m.kind}: ${String(e)}`); };
    switch (m.kind) {
      case 'send':
        // A prompt that didn't go goes back to the composer: the page cleared it on sending.
        this.d.store.pagePrompt(tab, m.tab, m.text).then((back) => { if (back !== null) this.send(back); }, fail);
        break;
      case 'interrupt': this.d.store.dispatch({ kind: 'agentInterrupt', tab }, m.via).catch(fail); break;
      // Its only way is a button.
      case 'startAgain': this.d.store.dispatch({ kind: 'agentStartAgain', tab }, 'mouse').catch(fail); break;
      case 'answer': this.d.store.dispatch({ kind: 'agentAnswer', tab, key: m.key, approve: m.approve }, m.via).catch(fail); break;
      // Its buttons are the only way.
      case 'queued': this.d.store.pageQueued(tab, m.tab, m.id, m.act, 'mouse').then((back) => { if (back !== null) this.send(back); }, fail); break;
      case 'edit': {
        const via = this.gestured(m.kind);
        if (via === null) { this.send({ kind: 'unsent', tab: m.tab, text: m.text }); break; }
        // Not sent goes back to the composer, as a prompt does.
        this.d.store.pageEdit(tab, m.tab, m.turn, m.text, via).then((back) => { if (back !== null) this.send(back); }, fail);
        break;
      }
      case 'branch': {
        const via = this.gestured(m.kind);
        if (via !== null) this.d.store.pageBranch(tab, m.turn, via).catch(fail);
        break;
      }
      case 'copy': {
        const via = this.gestured(m.kind);
        if (via !== null) this.d.store.pageCopy(tab, m.turn, m.item, m.block, via);
        break;
      }
      // Open in Viewer, and a picture clicked: as Copy, only from the person.
      case 'preview': {
        const via = this.gestured(m.kind);
        if (via !== null) this.d.store.pagePreview(tab, m.turn, m.item, m.block, via).catch(fail);
        break;
      }
      case 'picture': {
        const via = this.gestured(m.kind);
        const which = m.n !== null ? { n: m.n } : { src: m.src ?? '' };
        if (via !== null) this.d.store.pagePicture(tab, { turn: m.turn, item: m.item, which }, via).catch(fail);
        break;
      }
      // What the page did by itself: only counted.
      case 'used': this.d.store.used(m.id, m.via); break;
      case 'link': {
        // Only as fast as a person clicks: a page clicking for itself doesn't get a browser full of tabs.
        const now = Date.now();
        if (this.covered || !linkAllowed(this.lastLink, this.lastInput, now)) { this.d.log('conversation page: a link not from a click'); break; }
        this.lastLink = now;
        const url = this.d.store.followAgentLink(tab, m.href, 'mouse');
        if (url !== null) this.d.openExternal(url);
        break;
      }
      case 'fileStep': {
        const k = fileStepTake(this.fileKey, m.delta, this.covered, Date.now());
        this.fileKey = null;
        if (k === null) { this.d.log('conversation page: a file step not from its key'); break; }
        // Held down, it counts once, as main's keys do.
        this.d.store.dispatch({ kind: 'viewerStep', delta: m.delta, repeat: k.repeat }, k.repeat ? undefined : 'key').catch(fail);
        break;
      }
    }
  }

  private step(e: GestureEvent): GestureVia | null {
    const r = gestureStep(this.gesture, e, Date.now());
    this.gesture = r.gesture;
    return r.allowed;
  }

  /**
   * Copy, Branch and Edit only from the person (`gestureStep`): a page acting for itself (its
   * agent's text gone wrong) can't fill the clipboard, or branch over and over. How it was
   * done, to count it, or null when it wasn't.
   */
  private gestured(kind: string): GestureVia | null {
    const via = this.step({ kind: 'ask', covered: this.covered });
    if (via === null) this.d.log(`conversation page: a ${kind} not from a click`);
    return via;
  }

  /** The text's menu: copy what is selected; in the composer, cut and paste too. */
  private contextMenu(editable: boolean, selected: boolean): void {
    const items: Electron.MenuItemConstructorOptions[] = editable
      ? [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }]
      : selected ? [{ role: 'copy' }] : [];
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: this.d.window.win });
  }
}

/** nosniff: a response is only ever what its type says. Never kept: main reads it again. */
const plainHeaders = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } as const;

function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a), y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
}
