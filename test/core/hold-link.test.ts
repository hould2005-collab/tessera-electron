// The app's end of `hold link` (src/core/hold-link.ts), against a stand-in for the link: the
// hello on each channel, the pings answered by the app, channels closed and never numbered
// again, and a link that can't be used.
import { describe, expect, test } from 'vitest';
import { maxServerFrame, toHold } from '../../src/core/hold-frames';
import { LinkMux, type ChannelEnd } from '../../src/core/hold-link';
import { utf8Encode } from '../../src/core/utf8';
import { fakeLink } from '../support/fake-hold';

function linked() {
  const link = fakeLink();
  const mux = new LinkMux((bytes) => { link.write(bytes); });
  const got: string[] = [];
  const ends = (name: string) => ({
    frame: (f: { type: string; payload: Uint8Array }) => { got.push(`${name} ${f.type} ${String(f.payload.length)}`); },
    closed: (why: ChannelEnd) => { got.push(`${name} closed: ${why}`); },
  });
  return { link, mux, got, ends };
}

describe("hold's link, from the app's end", () => {
  test("ready once the link has said its version, in the app's protocol", () => {
    const { link, mux } = linked();
    expect([mux.ready, mux.version]).toEqual([false, null]);
    const v = link.version();
    mux.read(v.subarray(0, 6));
    expect(mux.ready).toBe(false);
    mux.read(v.subarray(6));
    expect([mux.ready, mux.version, mux.problem]).toEqual([true, { build: 'fake', protocol: 1 }, null]);
  });

  test('another protocol: not ready, with why, and nothing more is read', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version(2));
    expect([mux.ready, mux.problem]).toEqual([false, "hold's link speaks protocol 2, not 1"]);
    mux.attach('proj', ends('a'));
    mux.read(link.on(1, 'S'));
    expect(got).toEqual([]);
  });

  test('a session is attached to a channel of its own, with the hello said on it; frames go and come by channel', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    const a = mux.attach('proj a', ends('a')), b = mux.attach('proj b', ends('b'), false);
    expect([a, b]).toEqual([1, 2]);
    expect(link.take()).toEqual(['0 + 1 proj a', '1 H {"v":1,"driver":true}', '0 + 2 proj b', '2 H {"v":1,"driver":false}']);
    mux.send(b, [toHold.take(4), ...toHold.input(4, utf8Encode('ls'))]);
    expect(link.take()).toEqual(['2 d 4', '2 i 4 ls']);
    mux.read(link.attached(a));
    mux.read(link.pane(b, 'o', 4, utf8Encode('xy')));
    mux.read(link.on(a, 'S', utf8Encode('{}')));
    // A channel nobody has: passed over.
    mux.read(link.on(9, 'S'));
    expect(got).toEqual(['b o 6', 'a S 2']);
    expect(mux.open).toBe(2);
  });

  test("the app answers each server's ping, on its channel, and passes none on", () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    const a = mux.attach('a', ends('a')), b = mux.attach('b', ends('b'));
    link.take();
    mux.read(link.on(b, 'P'));
    mux.read(link.on(a, 'P'));
    mux.read(link.on(7, 'P'));
    expect(link.take()).toEqual(['2 P', '1 P']);
    expect(got).toEqual([]);
  });

  test('a channel closes: nothing answers to the name, the server closed it, or the link refused it', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    const a = mux.attach('a', ends('a')), b = mux.attach('b', ends('b')), c = mux.attach('c', ends('c'));
    mux.read(link.free(a, 'no session'));
    mux.read(link.free(b, 'ended'));
    mux.read(link.on(0, 'E', Uint8Array.of(0, 0, 0, c, 0x78)));
    expect(got).toEqual(['a closed: no session', 'b closed: ended', 'c closed: refused']);
    // Closed is closed: what comes for it after is passed over, and nothing goes out on it.
    link.take();
    mux.read(link.on(a, 'S'));
    mux.send(a, [toHold.pong()]);
    mux.detach(a);
    expect([got.length, link.take(), mux.open]).toEqual([3, [], 0]);
  });

  test('a detach is said to the link, and its answers are passed over; a number is never used again', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    const a = mux.attach('a', ends('a'));
    mux.detach(a);
    expect(link.take().at(-1)).toBe('0 - 1');
    // The link's "ended" crossed the detach: it says both, the second after the next attach.
    const b = mux.attach('b', ends('b'));
    mux.read(link.free(a, 'ended'));
    mux.read(link.free(a, 'not attached'));
    mux.read(link.free(a, 'detached'));
    mux.read(link.on(a, 'S'));
    expect([b, got, mux.open]).toEqual([2, [], 1]);
    mux.read(link.free(b, 'not attached'));
    expect(got).toEqual([]);
  });

  test('the link has gone: every channel closes', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    mux.attach('a', ends('a'));
    mux.attach('b', ends('b'));
    mux.down();
    expect([got, mux.open]).toEqual([['a closed: link', 'b closed: link'], 0]);
  });

  test('a frame longer than the link relays ends it, with why', () => {
    const { link, mux, got, ends } = linked();
    mux.read(link.version());
    const a = mux.attach('a', ends('a'));
    mux.read(Uint8Array.of(0, 0, 0, a, 0x6f, 0xff, 0, 0, 0));
    expect(mux.problem).toBe(`hold's link sent a frame of 4278190080 bytes, over the ${String(maxServerFrame)} allowed`);
    expect([mux.ready, got]).toEqual([false, []]);
  });
});
