import { describe, expect, test } from 'vitest';
import {
  abbreviate, displayPathForName, expand, nameForDisplayPath, normalize, problemWithDisplayPath, urlPathComponent,
} from '../../src/core/session-name';

describe('path <-> name', () => {
  test('name for ~ path', () => { expect(nameForDisplayPath('~/code/proj')).toBe('~∕code∕proj'); });
  test('name for absolute path', () => { expect(nameForDisplayPath('/srv/data')).toBe('∕srv∕data'); });
  test('name for home', () => { expect(nameForDisplayPath('~')).toBe('~'); });
  test('path back from name', () => { expect(displayPathForName('~∕code∕proj')).toBe('~/code/proj'); });
  test('absolute path back', () => { expect(displayPathForName('∕srv∕data')).toBe('/srv/data'); });
  test('home back', () => { expect(displayPathForName('~')).toBe('~'); });
  test('non-path name', () => { expect(displayPathForName('polite-pepper')).toBeNull(); });
  test('tilde-prefixed non-path', () => { expect(displayPathForName('~weird')).toBeNull(); });
  test.each(['~', '~/a b/c', '/', '/x/y', '~/é/中文', "~/x'y"])('round trip %s', (p) => {
    expect(displayPathForName(nameForDisplayPath(p))).toBe(p);
  });
});

describe('abbreviate / expand', () => {
  const home = '/home/platelet';
  test('abbreviate home', () => { expect(abbreviate('/home/platelet', home)).toBe('~'); });
  test('abbreviate child', () => { expect(abbreviate('/home/platelet/code/', home)).toBe('~/code'); });
  test('no false prefix', () => { expect(abbreviate('/home/plateletx', home)).toBe('/home/plateletx'); });
  test('outside home', () => { expect(abbreviate('/srv', home)).toBe('/srv'); });
  test('home is /', () => { expect(abbreviate('/root/x', '/')).toBe('/root/x'); });
  test('expand ~', () => { expect(expand('~', home)).toBe(home); });
  test('expand ~/', () => { expect(expand('~/code//proj/', home)).toBe('/home/platelet/code/proj'); });
  test('expand relative', () => { expect(expand('code', home)).toBe('/home/platelet/code'); });
  test('expand absolute', () => { expect(expand(' /srv/x ', home)).toBe('/srv/x'); });
  test('reject division slash', () => { expect(problemWithDisplayPath('~/a∕b')).not.toBeNull(); });
  test('url component', () => { expect(urlPathComponent('~∕a b∕c')).toBe('~%E2%88%95a%20b%E2%88%95c'); });
});

// What Swift did without being asked, and JavaScript doesn't.
describe('as Swift compares and counts', () => {
  const nfd = '/Users/me/café';  // é as e + combining accent, as some file systems give it
  const nfc = '/Users/me/café';
  test('a home in the other normal form still abbreviates', () => {
    expect(abbreviate(`${nfd}/x`, nfc)).toBe('~/x');
    expect(abbreviate(nfd, nfc)).toBe('~');
  });
  test('keeps the rest of the path as it came', () => {
    expect(abbreviate(`${nfc}/résumé`, nfd)).toBe('~/résumé');
  });
  test('normalize drops trailing slashes but keeps "/"', () => {
    expect(normalize('/')).toBe('/');
    expect(normalize('///')).toBe('/');
    expect(normalize(' ~/a// \n')).toBe('~/a');
  });
  test('a line break of any kind is refused', () => {
    for (const nl of ['\n', '\r', '\r\n', ' ', '\u0085']) expect(problemWithDisplayPath(`~/a${nl}b`)).not.toBeNull();
  });
  test('url component: every byte outside the allowed set, upper-case', () => {
    expect(urlPathComponent("a/b?c#d%e;f!$&'()*+,-.:=@_~")).toBe("a%2Fb%3Fc%23d%25e%3Bf!$&'()*+,-.:=@_~");
    expect(urlPathComponent('é 中')).toBe('%C3%A9%20%E4%B8%AD');
    expect(urlPathComponent('😀')).toBe('%F0%9F%98%80');
  });
});
