// A host entry, as state.json keeps it (0.2's HostConfig, plus `tessera`'s access).

export interface HostConfig {
  /** A UUID, uppercase as 0.2 writes it. */
  id: string;
  name: string;
  kind: 'local' | 'ssh';
  /** The ssh destination as typed: an alias from ~/.ssh/config, or user@host. null for This Mac. */
  target: string | null;
  /**
   * The name zellij gave the login token this app made there, so it can be revoked later (zellij
   * picks the names). The token itself is never stored.
   */
  tokenName: string | null;
  /** Whether this host's `tessera` may reach other hosts. Off unless the user turns it on. */
  fullAccess: boolean;
}

export const isLocal = (c: Pick<HostConfig, 'kind'>): boolean => c.kind === 'local';
export const sshTarget = (c: Pick<HostConfig, 'target'>): string => c.target ?? 'localhost';
