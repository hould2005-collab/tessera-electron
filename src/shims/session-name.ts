/**
 * Session names like "~∕code" are not plain URL text. The client reads the name from the URL
 * path without decoding it, and later writes the raw name back into the URL (which a reload
 * after a dropped connection then reads). Decode on the way in, encode on the way out.
 */
export function sessionName(): void {
  /* eslint-disable @typescript-eslint/unbound-method -- called with .call on their own targets */
  const set = URLSearchParams.prototype.set;
  const replace = History.prototype.replaceState;
  /* eslint-enable @typescript-eslint/unbound-method */
  URLSearchParams.prototype.set = function (this: URLSearchParams, key: string, value: string) {
    if (key === 'session' && typeof value === 'string' && value.includes('%')) {
      try { value = decodeURIComponent(value); } catch { /* kept as it is */ }
    }
    set.call(this, key, value);
  };
  History.prototype.replaceState = function (this: History, state: unknown, title: string, url?: string | URL | null) {
    if (typeof url === 'string' && url !== '' && !url.includes('/')) url = encodeURIComponent(url);
    replace.call(this, state, title, url);
  };
}
