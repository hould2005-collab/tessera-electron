// A size as the Finder writes it. On its own, so a page can use it without the transfers' scripts.

/**
 * A byte count as ByteCountFormatter's `.file` style writes it in English: "Zero KB",
 * "1 byte", "999 bytes", "1 KB", "1.3 MB", "12.35 GB". Decimal units; kilobytes whole,
 * megabytes to one place, larger to two, trailing zeros dropped, halves rounded up, and a
 * value that rounds to 1,000 moves up a unit.
 */
export function byteCount(n: number): string {
  if (n < 0) return `-${byteCount(-n)}`;
  if (n === 0) return 'Zero KB';
  if (n < 1000) return n === 1 ? '1 byte' : `${String(n)} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const places = [0, 1, 2, 2, 2, 2];
  const bytes = BigInt(Math.round(n));
  for (let k = 0; k < units.length; k++) {
    const unit = 1000n ** BigInt(k + 1);
    const scale = 10n ** BigInt(places[k] ?? 2);
    // Rounded half up, in hundredths (or tenths, or units) of the unit.
    const scaled = (bytes * scale * 2n + unit) / (2n * unit);
    if (scaled < 1000n * scale || k === units.length - 1) {
      const whole = scaled / scale;
      const frac = scale === 1n ? '' : (scaled % scale).toString().padStart(places[k] ?? 2, '0').replace(/0+$/, '');
      return `${whole.toLocaleString('en-US')}${frac === '' ? '' : `.${frac}`} ${units[k] ?? ''}`;
    }
  }
  return '';
}
