// The port against 0.2 itself: test/oracle/cases.json holds generated inputs and what 0.2's
// ZMCore answered for them (test/oracle/generate.mjs). Every function here must answer the same.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as FC from '../../src/core/folder-completion';
import * as nav from '../../src/core/navigation';
import * as parsing from '../../src/core/parsing';
import * as preview from '../../src/core/path-preview';
import * as prompt from '../../src/core/setup-prompt';
import * as names from '../../src/core/session-name';
import * as agents from '../../src/core/agents';
import { webInspection } from '../../src/core/web-process';
import * as cli from '../../src/core/cli';
import * as hs from '../../src/core/host-scripts';
import * as setup from '../../src/core/host-setup';
import * as tr from '../../src/core/transfer';
import * as vw from '../../src/core/viewer';
import type { AgentState } from '../../src/core/agents';
import { hostSide, standardProfile } from '../../src/core/profile';
import { shq } from '../../src/core/shell';
import { same } from '../../src/core/text';

// 0.2's host side: the standard profile's, in the folder 0.2 had (1.0's has a name of its own,
// docs/ISOLATION.md). Its default stamp, for the scripts that don't set one.
const folder02 = '.config/zellij-manager';
const std = (writtenBy = 'Tessera (development build)') => ({ ...hostSide(standardProfile('/Users/me', '/tmp'), writtenBy), folder: folder02 });

type Fn = (...args: never[]) => unknown;
const ported: Record<string, Fn> = {
  shq,
  sessions: parsing.sessions,
  createdToken: parsing.createdToken,
  portInStatus: parsing.portInStatus,
  version: parsing.version,
  keyValues: parsing.keyValues,
  nameForDisplayPath: names.nameForDisplayPath,
  displayPathForName: names.displayPathForName,
  abbreviate: names.abbreviate,
  expand: names.expand,
  normalize: names.normalize,
  problemWithDisplayPath: names.problemWithDisplayPath,
  urlPathComponent: names.urlPathComponent,
  fuzzyScore: nav.fuzzyScore,
  fuzzyTerms: nav.fuzzyTerms,
  ghostText: nav.ghostText,
  parsePaletteInput: nav.parsePaletteInput,
  splitTyped: FC.splitTyped,
  listed: FC.listed,
  matches: FC.matches,
  tab: FC.tab,
  target: FC.target,
  mayHoldSecrets: preview.mayHoldSecrets,
  previewWindow: preview.previewWindow,
  linesScript: (path: string, from: number, to: number) => preview.linesScript(path, [from, to]),
  previewLines: preview.previewLines,
  previewEntries: (list: [string, boolean][], limit: number) =>
    preview.previewEntries(list.map(([name, isDirectory]) => ({ name, isDirectory })), limit),
  modeScript: preview.modeScript,
  sshCommand: prompt.sshCommand,
  fillSetupPrompt: (template: string | null, host: string, ssh: string | null, system: string, zsh: string) =>
    prompt.fillSetupPrompt(template ?? prompt.defaultTemplate, { host, ssh, system, zsh }, `${folder02}/config.kdl`),
  writeConfig: (stamp: string) => setup.preferredShell + setup.writeConfig(std(stamp)),
  cliScript: () => setup.cliScript(std()),
  writeCLI: () => setup.writeCLI(std()),
  socketPath: (home: string, via: string) => setup.socketPath(std(), home, via),
  prepareSocket: setup.prepareSocket,
  zellijTarget: setup.zellijTarget,
  installZellij: () => setup.installZellij,
  installZellijFromInput: setup.installZellijFromInput,
  installAgent: (i: number) => {
    const a = setup.agents[i];
    if (a === undefined) throw new Error(`no agent ${String(i)}`);
    return setup.installAgent(std(), a);
  },
  tools: () => setup.tools(std()),
  parseTools: setup.parseTools,
  agentForNewTab: setup.agentForNewTab,
  probe: () => hs.probe,
  ensureWebServer: (z: string, stamp: string) => hs.ensureWebServer(std(stamp), z),
  freshToken: hs.freshToken,
  revokeToken: hs.revokeToken,
  listSessions: hs.listSessions,
  resolveFolder: hs.resolveFolder,
  createSession: (z: string, name: string, folder: string, stamp: string) => hs.createSession(std(stamp), z, name, folder),
  terminalEnvironment: () => setup.terminalEnvironment(std()),
  shareSession: hs.shareSession,
  waitForClient: hs.waitForClient,
  killSession: hs.killSession,
  deleteSession: hs.deleteSession,
  listFolders: hs.listFolders,
  agentTitle: agents.agentTitle,
  agentIn: agents.agentIn,
  agentInCommand: agents.agentInCommand,
  agentInTitle: agents.agentInTitle,
  topicInTitle: agents.topicInTitle,
  tabLabel: agents.tabLabel,
  labeled: (list: [string, string, string | null][]) => agents.labeled(list.map(([agent, tabName, topic], i) => ({
    session: 's', paneID: i, tabID: 0, tabPosition: 0, tabName, agent, state: 'idle', message: '', kind: null, seen: false,
    focused: false, cwd: null, changedAt: null, attentionNews: false, topic, label: topic ?? tabName,
  }))).map((p) => p.label),
  listPanesScript: agents.listPanesScript,
  splitSessions: agents.splitSessions,
  watchedTabs: (json: string) => { const t = agents.watchedTabs(json); return t === null ? null : [...t].sort((a, b) => a - b); },
  // Swift's Date keeps seconds since 2001, so its seconds since 1970 go through that.
  parsePanes: (session: string, json: string) => agents.parsePanes(session, json)?.map((p) => ({
    ...p, changedAt: p.changedAt === null ? null : p.changedAt / 1000 - 978307200 + 978307200,
  })) ?? null,
  focusScript: agents.focusScript,
  markSeenScript: agents.markSeenScript,
  newTabScript: agents.newTabScript,
  newestShellPane: agents.newestShellPane,
  typeScript: agents.typeScript,
  decodeForm: cli.decodeForm,
  requestFromForm: cli.requestFromForm,
  parseHTTP: (bytes: number[]) => {
    const r = cli.parseHTTP(Uint8Array.from(bytes));
    return r.kind === 'request' ? { kind: r.kind, request: { ...r.request, body: [...r.request.body] } } : r;
  },
  httpResponse: (status: number, body: string) => [...cli.httpResponse(cli.reply(status, body))],
  reply: (body: string) => cli.reply(200, body).body,
  // In 0.2's shape: what 1.0 added to read, wait, new and send is left out when it is 0.2's behaviour.
  parseCLI: (args: string[]) => {
    const r = cli.parseCLI(args);
    // new's usage line names --agent (M5), send's --now (M6): the rest of the answer is 0.2's.
    if (!r.ok) return { ...r, message: r.message.replace(' [--agent AGENT]', '').replace(' [--now]', '') };
    const c = r.value.command;
    if (c.kind === 'send' && !c.now) { const { now: _n, ...rest } = c; return { ...r, value: { ...r.value, command: rest } }; }
    if (c.kind === 'read' && !c.ansi) { const { ansi: _a, ...rest } = c; return { ...r, value: { ...r.value, command: rest } }; }
    if (c.kind === 'wait' && c.until.kind === 'agent') { const { until: _u, ...rest } = c; return { ...r, value: { ...r.value, command: rest } }; }
    if (c.kind === 'new' && c.agent === null) { const { agent: _g, ...rest } = c; return { ...r, value: { ...r.value, command: rest } }; }
    return r;
  },
  helpText: cli.helpText,
  handle: cli.handle,
  via: cli.via,
  targetID: (host: string, session: string, pane: number | null) => cli.targetID({ name: host, home: '/' }, session, pane),
  splitHost: (text: string, hosts: [string, string][]) => cli.splitHost(text, hosts.map(([name, home]) => ({ name, home }))),
  absolutePath: cli.absolutePath,
  standardize: cli.standardize,
  // An agent tab (M5) is 1.0's: a target naming none is 0.2's.
  resolveTarget: (input: string, hosts: [string, string][], sessions: [number, string][], here: [number | null, string | null, string | null]) => {
    const r = cli.resolveTarget(input, hosts.map(([name, home]) => ({ name, home })), sessions.map(([host, name]) => ({ host, name })), cli.place(...here));
    if (!r.ok || r.value.tab !== null) return r;
    const { tab: _t, ...rest } = r.value;
    return { ...r, value: rest };
  },
  ago: (date: number | null, now: number) => cli.ago(date === null ? null : date * 1000, now * 1000),
  table: cli.table,
  agentsJSON: (rows: Row[]) => cli.prettyJSON(rows.map(agentRow)),
  sessionsJSON: (rows: SRow[]) => cli.prettyJSON(rows.map(sessionRow)),
  contextJSON: (c: (string | null)[]) => cli.prettyJSON(context(c)),
  contextText: (c: (string | null)[]) => cli.contextText(context(c)),
  iso: (date: number | null) => cli.iso(date === null ? null : date * 1000),
  agentsText: (rows: Row[], now: number) => cli.agentsText(rows.map(agentRow), now * 1000),
  sessionsText: (rows: SRow[]) => cli.sessionsText(rows.map(sessionRow)),
  screen: cli.screen,
  waitLine: cli.waitLine,
  startLine: cli.startLine,
  agentWait: (start: number, initial: AgentState | null, steps: [AgentState | null, number | null, number][]) => {
    const w = new cli.AgentWait(start * 1000, initial);
    return steps.map(([st, changed, now]) => w.step(st, changed === null ? null : changed * 1000, now * 1000));
  },
  paneSend: cli.paneSend,
  paneRead: cli.paneRead,
  paneFocus: cli.paneFocus,
  channelLoop: () => tr.channelLoop,
  channelRequest: (script: string) => [...tr.channelRequest(script)],
  channelParse: (chunks: number[][]) => {
    const p = new tr.ChannelParser();
    return chunks.map((c) => ({
      answers: p.feed(Uint8Array.from(c)).map((a) => ({ status: a.status, out: [...a.out], err: [...a.err] })),
      ready: p.isReady,
    }));
  },
  placeScript: (folder: string | null) => tr.placeScript(folder === null ? { kind: 'temporary' } : { kind: 'folder', path: folder }),
  catScript: tr.catScript,
  tarScript: tr.tarScript,
  sizeScript: tr.sizeScript,
  freeName: (name: string, taken: string[]) => tr.freeName(name, (n) => taken.some((t) => same(t, n))),
  focusedPaneScript: tr.focusedPaneScript,
  parseFocusedPane: (output: string, session: string, cursor: [number, number] | null) =>
    tr.parseFocusedPane(output, session, cursor === null ? null : { x: cursor[0], y: cursor[1] }),
  placeFor: (kind: tr.FocusedPane['kind'] | null, cwd: string | null) => {
    const p = tr.placeFor(kind === null ? null : { id: 1, kind, cwd, command: null });
    return p.kind === 'folder' ? p.path : 'temporary';
  },
  escapedPath: tr.escapedPath,
  typedPaths: tr.typedPaths,
  fileKind: (path: string) => { const k = vw.fileKind(path); return [k.kind === 'code' ? `code:${k.lang}` : k.kind, vw.isText(k)]; },
  pathToken: vw.pathToken,
  escapeHTML: vw.escapeHTML,
  escapeAttribute: vw.escapeAttribute,
  statScript: vw.statScript,
  readScript: vw.readScript,
  readWithinScript: vw.readWithinScript,
  isWithin: vw.isWithin,
  listScript: vw.listScript,
  existScript: vw.existScript,
  editScript: vw.editScript,
  parsePaneSpots: vw.parsePaneSpots,
  foldersAt: (column: number, row: number, json: string) => vw.foldersAt(column, row, vw.parsePaneSpots(json)),
};

type Row = [string, string, string, boolean, string | null, string, string];
type SRow = [string, string, string | null, string, [number, string, string][]];
const agentRow = ([id, agent, state, waiting, since, label, message]: Row): cli.AgentRow => ({ id, agent, state, waiting, since, label, message });
const sessionRow = ([id, host, folder, status, list]: SRow): cli.SessionRow =>
  ({ id, host, folder, status, agents: list.map(([pane, agent, state]) => ({ pane, agent, state })) });
const context = (c: (string | null)[]): cli.Context => ({ host: c[0] ?? null, session: c[1] ?? null, pane: c[2] ?? null, cwd: c[3] ?? null, app: c[4] ?? '' });

interface Case { fn: string; args: unknown[]; want: unknown }

// Where 1.0 deliberately answers differently from 0.2: the cases left out, and why.
const fixedIn10: Record<string, { why: string; skip: (args: unknown[]) => boolean }> = {
  previewLines: {
    why: '0.2 showed a file with \\r\\n line endings as one line (path-preview.test.ts)',
    skip: (args) => String(args[0]).includes('\r\n'),
  },
  parseCLI: {
    why: "read and wait's usage lines name 1.0's new options (cli.test.ts)",
    skip: ([a]) => {
      const args = a as string[];
      const w = (args[0] ?? '').toLowerCase();
      return (w === 'read' || w === 'wait') && !cli.parseCLI(args).ok;
    },
  },
  readWithinScript: {
    why: "0.2's never let an HTML page load anything on a busybox host (viewer.test.ts, files-suite.ts)",
    skip: () => true,
  },
  newTabScript: {
    why: "0.2 took the newest tab of the name, which is an older one when the new tab isn't listed yet; and `--name -x` is refused (agents.test.ts)",
    skip: () => true,
  },
  fillSetupPrompt: {
    why: "1.0's built-in prompt sets up neovim with LazyVim (setup-prompt.test.ts); a Setup Prompt.md of the user's own is filled as 0.2 filled it",
    skip: ([template]) => template === null,
  },
  placeScript: {
    why: "0.2's mktemp template had four X's, which busybox refuses: pastes to the temporary place failed there",
    skip: ([folder]) => folder === null,
  },
  helpText: {
    why: "1.0's tessera has keys, type, write and watch, more options for read and wait, and conversations for new and send (cli.test.ts)",
    skip: ([c]) => c === null || ['nope', 'x', '-h', 'read', 'wait', 'new', 'send'].includes(c as string),
  },
  // The scripts that carry config.kdl are checked below: they differ from 0.2's by its keys and Day alone.
  writeConfig: { why: "1.0's config.kdl has the ⌃Space prefix (M7 step 2) and a theme for Day (host-setup.test.ts)", skip: () => true },
  createSession: { why: 'it writes config.kdl', skip: () => true },
  // The scripts that carry it are checked below: they differ from 0.2's by the script alone.
  cliScript: { why: "1.0's tessera script prints `watch` as it comes (command-server.test.ts)", skip: () => true },
  writeCLI: { why: 'it writes the tessera script', skip: () => true },
  ensureWebServer: {
    why: "it writes the tessera script, and finds the web server's process and environment, which zellij commands then use (web-process.test.ts)",
    skip: () => true,
  },
};
const { from, cases } = JSON.parse(readFileSync(join(import.meta.dirname, '../oracle/cases.json'), 'utf8')) as { from: string; cases: Case[] };

describe(`the port answers as 0.2 does (${from})`, () => {
  const byFn = Map.groupBy(cases, (c) => c.fn);
  for (const [fn, list] of byFn) {
    test(`${fn} (${list.length} cases)`, () => {
      const f = ported[fn];
      if (f === undefined) throw new Error(`not ported: ${fn}`);
      const wrong = list.filter((c) => fixedIn10[fn]?.skip(c.args) !== true).flatMap((c) => {
        const got = (f as (...a: unknown[]) => unknown)(...c.args);
        return JSON.stringify(got) === JSON.stringify(c.want) || equalish(got, c.want) ? [] : [{ args: c.args, got, want: c.want }];
      });
      expect(wrong).toEqual([]);
    });
  }
});

// Objects compare without regard to key order.
function equalish(a: unknown, b: unknown): boolean {
  try { expect(a).toEqual(b); return true; } catch { return false; }
}

// 0.2's keys in config.kdl, which 1.0's replace (M7 step 2), and its one theme, which 1.0's Night
// and Day replace; the rest of the file is 0.2's.
const keys02 = `// Every client starts locked, so programs in the pane (Codex, Claude Code, vim) get every
// key; the app's ⌘ keys and palette do what zellij's would. Ctrl+Shift+G unlocks zellij's
// keys for a while, leaving Ctrl+G to the program (Codex's external editor). A session
// keeps the bindings it started with: one started before these unlocks as its bar says.
default_mode "locked"
keybinds {
    unbind "Ctrl g"
    shared_except "locked" {
        bind "Ctrl Shift g" { SwitchToMode "locked"; }
    }
    locked {
        bind "Ctrl Shift g" { SwitchToMode "normal"; }
    }
}
`;
const keysNow = /\/\/ Every client starts locked[\s\S]*?\nkeybinds \{\n[\s\S]*?\n\}\n/;
const themesNow = /\/\/ Night and Day: [\s\S]*?\ntheme_light "alucard-velvet"\n/;
const dayTheme = / {4}\/\/ Alucard Velvet, for Day:[\s\S]*?\n {4}alucard-velvet \{\n[\s\S]*?\n {4}\}\n/;
const setupScreenNow = /\/\/ No tip, release notes or setup screen floating[\s\S]*?\nshow_setup_screen false\n/;
const setupScreen02 = '// No tip or release notes floating over a new session (they also take the keyboard).\nshow_startup_tips false\nshow_release_notes false\n';
const config02 = setup.standardConfig.replace(keysNow, () => keys02).replace(themesNow, () => 'theme "dracula-velvet"\n').replace(dayTheme, '')
  .replace(setupScreenNow, () => setupScreen02);

describe("the scripts that carry 1.0's config.kdl", () => {
  test('only its keys, Day and the setup screen are new', () => {
    expect(keysNow.test(setup.standardConfig)).toBe(true);
    expect(themesNow.test(setup.standardConfig)).toBe(true);
    expect(dayTheme.test(setup.standardConfig)).toBe(true);
    expect(setupScreenNow.test(setup.standardConfig)).toBe(true);
    expect(config02).not.toBe(setup.standardConfig);
  });
  test.each(cases.filter((c) => c.fn === 'writeConfig' || c.fn === 'createSession').map((c) => [c.fn, c] as const))(
    '%s differs from 0.2 by those alone', (fn, c) => {
      expect(String(c.want)).toContain(config02);
      const f = ported[fn] as (...a: unknown[]) => unknown;
      expect(f(...c.args)).toBe(String(c.want).replace(config02, () => setup.standardConfig));
    });
});

describe("the scripts that carry 1.0's tessera script", () => {
  const old = cases.find((c) => c.fn === 'cliScript')?.want;
  const now = ported.cliScript?.();
  test.each(cases.filter((c) => c.fn === 'writeCLI').map((c) => [c.fn, c] as const))(
    '%s differs from 0.2 by it alone', (fn, c) => {
      expect(typeof old === 'string' && typeof now === 'string').toBe(true);
      expect(String(c.want)).toContain(String(old));
      const f = ported[fn] as (...a: unknown[]) => unknown;
      expect(f(...c.args)).toBe(String(c.want).replace(String(old), () => String(now)));
    });
  // What it does after writing them is new (web-process.test.ts, and connecting on each host).
  test.each(cases.filter((c) => c.fn === 'ensureWebServer').map((c) => [c.fn, c] as const))(
    '%s writes the config and the script as 0.2 does, but for it', (fn, c) => {
      const want = String(c.want);
      const written = want.slice(0, want.lastIndexOf('\nZ=') + 1).replace(String(old), () => String(now)).replace(config02, () => setup.standardConfig);
      const f = ported[fn] as (...a: unknown[]) => unknown;
      expect(String(f(...c.args)).startsWith(`${written}${webInspection}Z=`)).toBe(true);
    });
});

// The built-in prompt's text is 1.0's own (fixedIn10), but what fills each field is still
// 0.2's: each field alone, filled for 0.2's cases, is in 0.2's filled prompt.
describe("the setup prompt's fields, as 0.2 filled them", () => {
  const fields = ['{{REACH}}', '{{HOST}}', '{{SYSTEM}}', '{{ZSH}}', '{{P10K}}', '{{CONFIG}}'];
  test.each(cases.filter((c) => c.fn === 'fillSetupPrompt' && c.args[0] === null).map((c) => [JSON.stringify(c.args.slice(1)), c] as const))(
    '%s', (_label, c) => {
      const f = ported.fillSetupPrompt as (...a: unknown[]) => unknown;
      for (const field of fields) expect(String(c.want)).toContain(String(f(field, ...c.args.slice(1))));
    });
});
