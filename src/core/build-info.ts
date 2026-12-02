// Which build is running, from what scripts/build.sh put in the app bundle: the version, the
// build number and the commit, as 0.2's AppVersion read them from its Info.plist. They go into
// each host's config.kdl ("Written by") and About.

import type { ProfileName } from './profile';

export interface BuildInfo { version: string; build: string; commit: string }

/** build-info.json's three strings; null when any is missing or the text isn't JSON. */
export function parseBuildInfo(text: string): BuildInfo | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  // Printable ASCII only: each goes into a comment line in config.kdl ("// Written by …"),
  // which KDL also ends at U+0085, U+2028 and U+2029.
  const s = (k: string) => {
    const v = o[k];
    return typeof v === 'string' && /^[ -~]+$/.test(v) ? v : null;
  };
  const version = s('version'), build = s('build'), commit = s('commit');
  return version === null || build === null || commit === null ? null : { version, build, commit };
}

export interface Stamp {
  /** config.kdl's "Written by": "Tessera 1.0.0 (build 412, 1a2b3c4)", as 0.2's. */
  writtenBy: string;
  /** About's version line and the line under it, as 0.2's: "1.0.0", "build 412, 1a2b3c4". */
  about: { applicationVersion: string; version: string };
}

/**
 * The stamp of a build (`info`), or of an unpackaged run (null: "Tessera 1.0.0-dev (dev)").
 * A build run in another profile than the standard one says which.
 */
export function buildStamp(info: BuildInfo | null, appVersion: string, profile: ProfileName): Stamp {
  if (info === null) return { writtenBy: `Tessera ${appVersion} (${profile})`, about: { applicationVersion: appVersion, version: `${profile} profile` } };
  const line = `build ${info.build}, ${info.commit}${profile === 'standard' ? '' : `, ${profile} profile`}`;
  return { writtenBy: `Tessera ${info.version} (${line})`, about: { applicationVersion: info.version, version: line } };
}

const entities: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' };

/** A string value from an XML Info.plist, as electron-builder writes it; null when it has none. */
export function infoPlistString(xml: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`<key>${escaped}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return m?.[1]?.replace(/&(lt|gt|quot|apos|amp);/g, (e) => entities[e] ?? e) ?? null;
}
