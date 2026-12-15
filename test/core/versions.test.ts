// The guard (docs/ISOLATION.md): "raise the version when the form changes" can't rest on
// memory. A digest of the form of the data a build keeps, and one of hold's frame table, are
// written down for the current data version D and protocol P (test/fixtures/versions.json).
// A change to either without a raise fails here, and says which number to raise and which
// sample to add. Every sample kept is read by the build: each data version's folder through
// the import steps, each spoken protocol's recorded session (hold-window.test.ts).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentTabsText, agentTabsVersion, parseAgentTabs, type AgentTabs } from '../../src/core/agent-tabs';
import { dataFiles, dataSteps, importData, importedFile, importedText, readStamp, stampFile, stampText, type DataTexts } from '../../src/core/data-folders';
import { holdProtocol } from '../../src/core/hold-frames';
import { oldestSpoken } from '../../src/core/hold-window';
import { dataVersion } from '../../src/core/profile';
import { parseSettings, settingsKeys, settingsText } from '../../src/core/settings-file';
import { parseState, stateForm, stateText, type SavedState } from '../../src/core/state-file';
import { parseUsage, usageText, usageVersion, type UsageCounts } from '../../src/core/usage';

const repo = join(import.meta.dirname, '../..');
const fixtures = join(repo, 'test/fixtures');
const written = JSON.parse(readFileSync(join(fixtures, 'versions.json'), 'utf8')) as {
  data: { version: number; digest: string };
  hold: { protocol: number; digest: string };
};
const digest = (v: unknown): string => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 16);

// One of everything each file can hold. A field added to a type has to be added here to
// compile where it is required; one that is optional is seen through what is written.
const state: SavedState = {
  hosts: [
    { id: '6F1C2D3E-0A1B-4C5D-8E9F-001122334455', name: 'This Mac', kind: 'local', target: null, tokenName: 'token_3', fullAccess: false },
    { id: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', name: 'server', kind: 'ssh', target: 'me@server.example', tokenName: null, fullAccess: true },
  ],
  folders: { '6F1C2D3E-0A1B-4C5D-8E9F-001122334455': [{ path: '~/code/x', lastOpened: Date.UTC(2026, 10, 29, 7, 6, 40) }, { path: '~', lastOpened: null }], 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF': [] },
};
const settings = {
  SidebarHidden: false, SidebarWidth: 284.5, TerminalFontDelta: 2, HoverPreviewMode: 'option', LastAgent: 'codex',
  RecentSessions: ['A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF\t~∕code∕x'], FavoriteSessions: ['6F1C2D3E-0A1B-4C5D-8E9F-001122334455\t~'],
  SessionOrder: ['A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF\t~∕code∕x', 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF\tscratch'],
  WindowFrame: { x: 60, y: 80, width: 1280, height: 800 }, Appearance: 'night',
};
const tabs: AgentTabs = {
  tabs: [
    { host: 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF', session: '~∕code∕x', kind: 'codex', number: 2, threadId: '0198a7c2-thread', title: 'Fix the import', folder: '/home/me/code/x' },
    { host: '6F1C2D3E-0A1B-4C5D-8E9F-001122334455', session: '~', kind: 'agy', number: 1, threadId: 'session-1', title: '', folder: '/Users/me' },
  ],
  next: { 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF\n~∕code∕x': 3, '6F1C2D3E-0A1B-4C5D-8E9F-001122334455\n~': 2 },
};
const usage: UsageCounts = { 'session.new': { key: 3, menu: 1 }, 'sidebar.toggle': { key: 12 } };
/** The sample's files as the build writes them. */
const texts: DataTexts = {
  'state.json': stateText(state), 'settings.json': settingsText(settings), 'agent-tabs.json': agentTabsText(tabs), 'usage.json': usageText(usage),
};

/** The form of the data: what is read (the state's schema, the settings' table, each file's own version) and what is written. */
const dataForm = () => ({
  files: dataFiles,
  state: { read: stateForm(), written: texts['state.json'] },
  settings: { keys: settingsKeys, written: texts['settings.json'] },
  agentTabs: { version: agentTabsVersion, written: texts['agent-tabs.json'] },
  usage: { version: usageVersion, written: texts['usage.json'] },
  folder: { [stampFile]: stampText(1), [importedFile]: importedText({ from: 1, count: 1 }) },
});

/** hold's frames, as its sources say them: the table at the top of main.go, and the link's own in link.go. */
function frameTable(): string {
  const cut = (file: string, from: RegExp, to: RegExp): string => {
    const lines = readFileSync(join(repo, 'hold', file), 'utf8').split('\n');
    const a = lines.findIndex((l) => from.test(l)), b = lines.findIndex((l, i) => i > a && to.test(l));
    if (a < 0 || b < 0) throw new Error(`hold/${file}: the frame table isn't where the guard looks for it (${String(from)} to ${String(to)}). Point the guard at it.`);
    // Only the words: how the comment is wrapped changes nothing.
    return lines.slice(a, b + 1).map((l) => l.replace(/^\/\/\s?/, '').trim()).join(' ').replace(/\s+/g, ' ');
  };
  return [
    cut('main.go', /^\/\/ A frame, both ways:/, /^\/\/ A frame the server doesn't know/),
    cut('link.go', /^\/\/ On stdin and stdout every frame has a channel/, /^\/\/\s+'E'\s+refused; then why/),
  ].join('\n');
}

describe('the data version', () => {
  test('the digest written down is for the build\'s version', () => {
    expect(written.data.version, `test/fixtures/versions.json is for data version ${String(written.data.version)}, and dataVersion (src/core/profile.ts) is ${String(dataVersion)}: write the new version and its digest there.`).toBe(dataVersion);
  });

  test('the form of the data is the one written down for it', () => {
    const now = digest(dataForm());
    expect(now, [
      `The form of the data changed (state.json, settings.json, agent-tabs.json, usage.json, or the folder's own files), and data version ${String(dataVersion)}'s digest is ${written.data.digest}.`,
      `- If a build with this change can't read what data version ${String(dataVersion)} holds: raise dataVersion in src/core/profile.ts to ${String(dataVersion + 1)}, add the step dataSteps[${String(dataVersion)}] in src/core/data-folders.ts, add a sample test/fixtures/data-v${String(dataVersion + 1)}/ (and what it reads as, below in this file), and write the new version and digest in test/fixtures/versions.json.`,
      `- If it still reads it (the samples below read as before), keep the version and write the new digest there: ${now}`,
    ].join('\n')).toBe(written.data.digest);
  });

  test('there is a sample of every version up to the build\'s, a step from each to the next, and nothing else', () => {
    const samples = readdirSync(fixtures).filter((n) => n.startsWith('data-v')).sort();
    expect(samples, 'test/fixtures has one data-v<k> folder for every data version from 1 to dataVersion').toEqual(Array.from({ length: dataVersion }, (_x, i) => `data-v${String(i + 1)}`).sort());
    expect(Object.keys(dataSteps).map(Number).sort((a, b) => a - b), 'dataSteps has one step from each version below dataVersion').toEqual(Array.from({ length: dataVersion - 1 }, (_x, i) => i + 1));
  });

  const sample = (version: number): DataTexts => {
    const out: DataTexts = {};
    for (const f of dataFiles) { const file = join(fixtures, `data-v${String(version)}`, f); if (existsSync(file)) out[f] = readFileSync(file, 'utf8'); }
    return out;
  };

  // What each sample reads as in the build, once imported. A raise of dataVersion adds its
  // sample here, and says what the older ones read as now.
  const reads: Record<number, { state: SavedState; settings: Record<string, unknown>; tabs: AgentTabs; usage: UsageCounts; prompt: string }> = {
    1: { state, settings, tabs, usage, prompt: '<!-- A setup prompt of my own. -->\nSet up zsh on {{HOST}} ({{SYSTEM}}). {{REACH}}\n' },
  };

  test.each(Array.from({ length: dataVersion }, (_x, i) => i + 1))('the sample of version %i is imported to the build\'s and read whole', (version) => {
    const made = importData(sample(version), version, dataVersion);
    if (!made.ok) throw new Error(made.message);
    const want = reads[version];
    if (want === undefined) throw new Error(`Say in this file what the sample of data version ${String(version)} reads as.`);
    expect(parseState(made.value['state.json'] ?? '')).toEqual(want.state);
    expect(parseSettings(made.value['settings.json'] ?? '')).toEqual(want.settings);
    expect(parseAgentTabs(made.value['agent-tabs.json'] ?? '')).toEqual(want.tabs);
    expect(parseUsage(made.value['usage.json'] ?? '')).toEqual({ counts: want.usage, lost: false });
    expect(made.value['Setup Prompt.md']).toBe(want.prompt);
  });

  test("the sample of the build's own version is byte for byte what the build writes", () => {
    const own = sample(dataVersion);
    for (const f of ['state.json', 'settings.json', 'agent-tabs.json', 'usage.json'] as const) expect(own[f], f).toBe(texts[f]);
    expect(readStamp(readFileSync(join(fixtures, `data-v${String(dataVersion)}`, stampFile), 'utf8'))).toBeGreaterThan(0);
  });
});

describe("hold's protocol", () => {
  test('the app and hold say the same protocol, and the digest written down is for it', () => {
    const go = /^const protocol = (\d+)$/m.exec(readFileSync(join(repo, 'hold/main.go'), 'utf8'))?.[1];
    expect(Number(go), 'protocol in hold/main.go and holdProtocol in src/core/hold-frames.ts').toBe(holdProtocol);
    expect(written.hold.protocol, `test/fixtures/versions.json is for protocol ${String(written.hold.protocol)}, and holdProtocol is ${String(holdProtocol)}: write the new protocol and its digest there.`).toBe(holdProtocol);
  });

  test("hold's frame table is the one written down for the protocol", () => {
    const now = digest(frameTable());
    expect(now, [
      `hold's frames changed (the table at the top of hold/main.go, or the link's in hold/link.go), and protocol ${String(holdProtocol)}'s digest is ${written.hold.digest}.`,
      `- If a frame's meaning changed: raise protocol in hold/main.go and holdProtocol in src/core/hold-frames.ts to ${String(holdProtocol + 1)}; move the window in src/core/hold-window.ts (what the app does for a server of protocol ${String(holdProtocol)}, once a release has shipped it; before the first release, oldestSpoken goes up with it); record test/fixtures/hold-p${String(holdProtocol + 1)}/ with the new server (test/thismac/hold-sample.test.ts says how) and remove the sample below the window; raise devDataVersion (AGENTS.md, rule 11); and write the new protocol and digest in test/fixtures/versions.json.`,
      `- If a frame was only added, which an older peer refuses or passes over: record the sample of protocol ${String(holdProtocol)} again, raise devDataVersion if a dev server already running lacks it, and write the new digest there: ${now}`,
    ].join('\n')).toBe(written.hold.digest);
  });

  test('the window is the protocol and at most the one before, with a recorded session for each and no other', () => {
    expect([holdProtocol, holdProtocol - 1], 'oldestSpoken (src/core/hold-window.ts) is holdProtocol or the one before').toContain(oldestSpoken);
    const samples = readdirSync(fixtures).filter((n) => n.startsWith('hold-p')).sort();
    const want = Array.from({ length: holdProtocol - oldestSpoken + 1 }, (_x, i) => `hold-p${String(oldestSpoken + i)}`).sort();
    expect(samples, 'test/fixtures has one hold-p<k> folder for each protocol from oldestSpoken to holdProtocol: the raise records the new one and removes the one below the window').toEqual(want);
    for (const s of samples) expect(existsSync(join(fixtures, s, 'session.json')), `${s}/session.json`).toBe(true);
  });
});
