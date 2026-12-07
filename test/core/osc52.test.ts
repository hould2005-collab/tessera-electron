import { describe, expect, test } from 'vitest';
import { copyLimit, osc52Copy } from '../../src/core/osc52';

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('OSC 52: what a program puts on the clipboard', () => {
  test.each([
    ['the clipboard', `c;${b64('yanked')}`, 'yanked'],
    ['no selection named', `;${b64('yanked')}`, 'yanked'],
    ['the primary selection: the one clipboard', `p;${b64('yanked')}`, 'yanked'],
    ['several selections', `pc0;${b64('yanked')}`, 'yanked'],
    ['more than ASCII, and lines', `c;${b64('你好\nwörld ✓')}`, '你好\nwörld ✓'],
    ['padding left off', `c;${b64('ab').replace(/=+$/, '')}`, 'ab'],
    ['a read is refused', 'c;?', null],
    ['nothing: the clipboard is left as it is', 'c;', null],
    ['only padding', 'c;==', null],
    ['no selection part', b64('yanked'), null],
    ['a selection that is none', `x;${b64('yanked')}`, null],
    ['not base64', 'c;%%%%', null],
    ['base64 of an impossible length', 'c;abcde', null],
    ['padding in the middle', 'c;YQ==YQ==', null],
  ])('%s', (_what, data, want) => { expect(osc52Copy(data)).toBe(want); });

  test('up to the limit whole, past it nothing', () => {
    expect(osc52Copy(`c;${b64('x'.repeat(copyLimit))}`)).toHaveLength(copyLimit);
    expect(osc52Copy(`c;${b64('x'.repeat(copyLimit + 1))}`)).toBeNull();
    expect(osc52Copy(`c;${'A'.repeat(8_000_000)}`)).toBeNull();
  });
});
