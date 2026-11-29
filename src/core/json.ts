// JSONSerialization's values, read as Swift's `as?` reads them: a Bool reads 0 and 1, a number
// reads true and false, and an Int must be whole.

export type JSONObject = Record<string, unknown>;

export const isObject = (v: unknown): v is JSONObject => typeof v === 'object' && v !== null && !Array.isArray(v);
export const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export const asNumber = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : null);
export const asInt = (v: unknown): number | null => { const n = asNumber(v); return n !== null && Number.isSafeInteger(n) ? n : null; };
export const asBool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : v === 0 || v === 1 ? v === 1 : null);
export const asObject = (v: unknown): JSONObject | null => (isObject(v) ? v : null);
export const asObjects = (v: unknown): JSONObject[] | null => (Array.isArray(v) && v.every(isObject) ? v : null);

export function parseJSON(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}
