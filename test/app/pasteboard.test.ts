// The pasteboard helper on a pasteboard of the test's own: the person's clipboard is never read
// or written.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { pasteItems, pasteText, writeFiles } from '../../src/app/pasteboard';
import { pastedImageName, pasteSource } from '../../src/core/transfer-list';

const name = `zm-test-${String(process.pid)}`;
const dir = mkdtempSync(join(tmpdir(), 'zm-pb-'));
const put = (script: string) => execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit');
  const pb = $.NSPasteboard.pasteboardWithName(${JSON.stringify(name)}); pb.clearContents; ${script}; 'ok'`]);
afterAll(() => {
  put('pb.releaseGlobally');
  rmSync(dir, { recursive: true, force: true });
});

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const at = new Date(2026, 10, 26, 14, 30, 5);

describe.runIf(process.platform === 'darwin')('the pasteboard', () => {
  test("Finder's files, as files", async () => {
    const a = join(dir, 'a.txt'), b = join(dir, 'b c.md');
    writeFileSync(a, 'a');
    writeFileSync(b, 'b');
    expect(await writeFiles(name, [a, b])).toBe(true);
    const items = await pasteItems(name, at);
    expect(items?.map((i) => (i.kind === 'file' ? i.path : '')).map((p) => p.replace(/^\/private/, ''))).toEqual([a, b].map((p) => p.replace(/^\/private/, '')));
  });
  test('text pastes as text', async () => {
    put("pb.setStringForType($('hello'), 'public.utf8-plain-text')");
    expect(await pasteItems(name, at)).toBeNull();
  });
  test('the text, exactly, line breaks and spaces kept', async () => {
    put("pb.setStringForType($(' one\\ntwo \\n'), 'public.utf8-plain-text')");
    expect(await pasteText(name)).toBe(' one\ntwo \n');
  });
  test('a picture with no text, as a file named for the time', async () => {
    put(`pb.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions($(${JSON.stringify(png)}), 0), 'public.png')`);
    const items = await pasteItems(name, at);
    expect(items).toHaveLength(1);
    const i = items?.[0];
    expect(i?.kind === 'data' ? [i.name, Buffer.from(i.data).toString('base64')] : null).toEqual(['pasted-20261126-143005.png', png]);
  });
  test('nothing at all', async () => {
    put('');
    expect(await pasteItems(name, at)).toBeNull();
  });
});

test("the helper's answer, checked", () => {
  expect(pasteSource('{"files":["/a","rel",3]}')).toEqual({ kind: 'files', paths: ['/a'] });
  expect(pasteSource('{"files":[]}')).toBeNull();
  expect(pasteSource('{"image":{"ext":"png","base64":"AAAA"}}')).toEqual({ kind: 'image', ext: 'png', base64: 'AAAA' });
  expect(pasteSource('{"image":{"ext":"../x","base64":"AAAA"}}')).toBeNull();
  for (const o of ['{"text":true}', '{"none":true}', 'not json', '', 'null']) expect(pasteSource(o)).toBeNull();
  expect(pastedImageName('jpg', new Date(2026, 0, 2, 3, 4, 5))).toBe('pasted-20260102-030405.jpg');
});
