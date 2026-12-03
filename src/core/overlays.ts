// What the full-window overlay and the transfer panel's corner show (0.2's sheets, its alert,
// InstallConfirmation, the Remove Host dialog and the paste question). The overlay is one view
// over the whole window: it shows while any of these is up, and the question goes on top.

import type { Intent, Snapshot } from './api';
import { zellijInstallNote } from './detail';
import { agents, zellijVersion } from './host-setup';

/** The overlay view is shown: a palette, a sheet or a question is up. */
export const overlayShown = (s: Pick<Snapshot, 'overlay' | 'alert' | 'confirm' | 'confirmInstall'>): boolean =>
  s.overlay !== null || s.alert !== null || s.confirm !== null || s.confirmInstall !== null;

/** The corner view is shown: a transfer has something to say. */
export const cornerShown = (s: Snapshot): boolean => s.transfers.length > 0;

/** A question waiting for the person: its words, and the intents its buttons send. */
export interface Question {
  title: string;
  message: string;
  yes: { label: string; intent: Intent; destructive: boolean };
  /** null: OK is the only button. */
  no: { label: string; intent: Intent } | null;
}

/**
 * The question on top: an alert first (it says what just happened), then an install waiting
 * for its OK, then the others. null when none is up.
 */
export function question(s: Snapshot): Question | null {
  if (s.alert !== null) {
    return { title: 'Tessera', message: s.alert, yes: { label: 'OK', intent: { kind: 'dismissAlert' }, destructive: false }, no: null };
  }
  const ci = s.confirmInstall;
  if (ci !== null) {
    const h = s.hosts.find((x) => x.id === ci.host);
    const no = { label: 'Cancel', intent: { kind: 'confirmInstall', yes: false } as const };
    if (h === undefined) return null;
    const a = ci.agent === null ? undefined : agents.find((x) => x.command === ci.agent);
    if (a !== undefined) {
      return {
        title: `Install ${a.title} on ${h.name}?`,
        message: `Runs the installer from ${a.installer} in your home folder there, without sudo. Its output goes to ${s.installLog}.`,
        yes: { label: 'Install', intent: { kind: 'confirmInstall', yes: true }, destructive: false }, no,
      };
    }
    const updating = h.zellijProblem === null;
    return {
      title: updating ? `Update zellij on ${h.name} to ${zellijVersion}?` : `Install zellij ${zellijVersion} on ${h.name}?`,
      message: zellijInstallNote(updating),
      yes: { label: updating ? 'Update' : 'Install', intent: { kind: 'confirmInstall', yes: true }, destructive: false }, no,
    };
  }
  const c = s.confirm;
  if (c === null) return null;
  const no = { label: 'Cancel', intent: { kind: 'confirm', yes: false } as const };
  const yes = (label: string, destructive = false) => ({ label, intent: { kind: 'confirm', yes: true } as const, destructive });
  switch (c.kind) {
    case 'removeHost': {
      const name = s.hosts.find((x) => x.id === c.host)?.name ?? 'this host';
      return { title: `Remove ${name}?`, message: 'Its sessions keep running on the host. The folders remembered for it are forgotten.', yes: yes('Remove Host', true), no };
    }
    case 'fullAccess': {
      const name = s.hosts.find((x) => x.id === c.host)?.name ?? 'this host';
      return {
        title: `Give ${name} full access?`,
        message: `Programs on ${name}, agents included, can then use tessera to see, start and type into sessions on your other hosts and on this Mac. Without it they reach only ${name}'s own.`,
        yes: yes('Give Full Access', true), no,
      };
    }
    case 'paste': return { title: c.title, message: c.message, yes: yes('Paste'), no };
    case 'download': return { title: c.title, message: c.message, yes: yes('Download'), no };
  }
}

/** The transfer panel's width, the most it grows to before its rows scroll, and its size before its page has measured one row. */
export const cornerWidth = 300;
export const cornerMaxHeight = 360;
export const cornerFirstHeight = 80;

/** The corner view's size, from what its page measured; null while nothing shows. */
export function cornerSize(s: Snapshot, measured: { width: number; height: number } | null): { width: number; height: number } | null {
  if (!cornerShown(s)) return null;
  if (measured === null || measured.height <= 0 || measured.width <= 0) return { width: cornerWidth, height: cornerFirstHeight };
  return { width: Math.min(measured.width, cornerWidth), height: Math.min(measured.height, cornerMaxHeight) };
}
