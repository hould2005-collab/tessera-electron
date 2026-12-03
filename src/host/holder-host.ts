// What a holder of sessions (src/core/holder.ts) needs of the host's connection (M7 step 5):
// commands run there, a process whose output it reads as it comes, where the connection
// stands and a way to ask for a new one, the clock, the log, and what to tell the host. `Host`
// gives it; a holder never sees ssh, the channels or the budget of sessions.
//
// What only zellij needs (the tunnel to its web server, its login token's name, a hidden
// client, the cookie jar) is `ZellijHost`, beside `ZellijHolder`.

import type { Result } from '../core/cli';
import type { CommandResult } from '../core/command-result';
import type { HostState } from '../core/connection';
import type { HostSide } from '../core/profile';

export interface HostRunOptions {
  timeoutMs?: number;
  input?: Uint8Array | string;
  /**
   * It is safe to run twice (a read, a poll), so when a channel is lost after it was sent it is
   * sent again. Otherwise it fails with "it may have run".
   */
  rerun?: boolean;
}

/** Where a stream's output goes. Both are called as the process's own events arrive. */
export interface StreamEnds {
  data(bytes: Uint8Array): void;
  /** It ended, with its exit status (null when it was stopped, or never started). */
  end(status: number | null): void;
  /** A duplex's stdin takes more, after a write that said it was full. */
  drain?(): void;
}

export interface HostStream {
  stop(): void;
}

/** A process on the host the holder writes to as well as reads. */
export interface HostDuplex extends HostStream {
  /** To its stdin, in order. False when its pipe is full: `drain` says when it takes more. */
  write(bytes: Uint8Array): boolean;
}

/** What a holder tells the host, which tells the store. */
export interface HolderEvents {
  /** Its sessions were listed (every poll). */
  listed(): void;
  /** Its agents changed. */
  agentsChanged(): void;
  /** Its agent poll answered with nothing new. */
  agentsPolled(): void;
}

export interface HolderHost {
  readonly name: string;
  readonly isLocal: boolean;
  /** The profile's side of this host. */
  readonly side: HostSide;
  /** The home folder there ("" until the probe has answered). */
  readonly home: string;
  readonly state: HostState;

  /** An sh script on the host, through a shell kept open there when one can take it. */
  run(script: string, o?: HostRunOptions): Promise<CommandResult>;
  /** In an ssh session of its own: big outputs, stdin, long runs. */
  runDirect(script: string, o?: HostRunOptions): Promise<CommandResult>;
  /**
   * A script whose output is read as it comes, for a watch: an ssh session of its own (a
   * process of its own on This Mac), held until it ends. `script` is asked for only once the
   * connection has a session for it, and may refuse.
   */
  stream(script: () => Result<string>, to: StreamEnds): Result<HostStream>;
  /**
   * A script kept running, whose stdin the holder writes and whose output it reads as it comes
   * (hold's link): an ssh session of its own (a process of its own on This Mac), held until it
   * ends. One a host; refused when the connection has no session to spare for it.
   */
  duplex(script: string, to: StreamEnds): Promise<Result<HostDuplex>>;

  /** Connects again from the start: what the holder talked to has gone. */
  reconnect(): void;
  now(): number;
  /** Never ends once the host is stopped. */
  sleep(ms: number): Promise<void>;
  log(line: string): void;
  readonly events: HolderEvents;
}

/** The host's connect flow, as a holder's part of it sees it. */
export interface ConnectFlow {
  /** It is still the newest flow, and the host isn't stopped. */
  live(): boolean;
  /** Says where the flow is. False when it is no longer the newest. */
  step(text: string): boolean;
}
