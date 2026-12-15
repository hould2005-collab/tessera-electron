// What a link (agent-link.ts) needs of an agent's program, whichever protocol it speaks:
// conversations started and opened again, prompts, stops, and answers to what it asks.
// CodexClient speaks app-server's protocol, AcpClient the Agent Client Protocol (agy).

import type { Stuck } from '../core/agent-link';
import type { Result } from '../core/cli';
import type { AgentKind, Conversation, ConversationEvent, Turn } from '../core/conversation';
import { AcpClient } from './acp-client';
import type { ProcessDeps } from './agent-process';
import { CodexClient } from './codex-client';
import type { PipedChild } from './process';

export interface ClientDeps extends ProcessDeps {
  /** The app's version, for `initialize`. */
  appVersion: string;
  /** The thread's conversation as the app has it, for what a request or an update refers to. */
  conversation: (threadId: string) => Conversation | null;
  /** For tests: how long agy's session may take to load, and a stopped turn to end (acp-client.ts). */
  loadMs?: number;
  stopMs?: number;
}

/**
 * A prompt sent: its turn, or why not, and whether the agent itself refused it. `busy`: not
 * sent at all, because the agent can't take a prompt now (the text is the person's to keep).
 */
/** `unsure`: it didn't answer, or went, with the prompt: it may have taken it. */
export type SendResult = { ok: true; value: string } | { ok: false; message: string; refused: boolean; busy?: boolean; unsure?: boolean };

/** `ended`: this program can never open it again, so the conversation is over. */
export type ResumeResult = { ok: true; value: Turn[] } | { ok: false; message: string; ended?: boolean };

/**
 * Going back in a thread's record: Codex's `thread/read`, `thread/fork` and `thread/rollback`.
 * None of them changes a file the agent changed.
 */
export interface ThreadHistory {
  /** The thread's turns, as the agent keeps them. */
  read(threadId: string): Promise<Result<Turn[]>>;
  /** A new thread with every turn of this one, open on this program: its id and turns. */
  fork(threadId: string): Promise<Result<{ threadId: string; turns: Turn[] }>>;
  /** Drops the thread's last `count` turns from its record: its turns after. */
  rollback(threadId: string, count: number): Promise<Result<Turn[]>>;
}

export interface AgentClient {
  /** Events for one thread. */
  onEvents: (threadId: string, events: ConversationEvent[]) => void;
  /** The process went, with why. */
  onClose: (why: string) => void;
  /** The version the program reported, when it did. */
  readonly version: string | null;
  /** The program the launch script started. */
  readonly path: string;
  readonly closed: boolean;
  /** Why it ended, once it has. */
  readonly why: string | null;
  /** What it last wrote on stderr as it exited, once it has (`lastWords`). */
  readonly lastWords: string | null;
  /**
   * How a thread's record comes back from `resumeThread`. False: with the agent's own turn ids,
   * to merge with what the app saw (Codex). True: replayed, with ids the client made, to take
   * the place of what the app had (ACP).
   */
  readonly replays: boolean;
  /**
   * What its going means for its threads. Null: the next program opens them again. A message:
   * none can, so each is over, saying this (an agy that can't load a session).
   */
  readonly lost: string | null;
  /** How it goes back in a thread's record (branch, edit the last prompt); null where it can't (agy). */
  readonly history: ThreadHistory | null;
  startThread(cwd: string): Promise<Result<{ threadId: string; turns: Turn[] }>>;
  /** A thread this program didn't start, or one it had before it went: its turns as the agent kept them. */
  resumeThread(threadId: string, cwd: string): Promise<ResumeResult>;
  /** A prompt, while `running` is the thread's running turn or null. Returns the turn's id. */
  send(threadId: string, text: string, running: string | null): Promise<SendResult>;
  interrupt(threadId: string, turnId: string): Promise<Result<null>>;
  /** Answers a request waiting on the user with what the conversation keeps for it. */
  answer(key: string, result: unknown): boolean;
  /** The thread's tab closed: nothing of it is kept here, and what it waits on is let go. */
  closeThread(threadId: string): void;
  /** Why the thread won't go on on this program, where another would help (`Stuck`), or null. */
  stuck(threadId: string): Exclude<Stuck, 'missing'> | null;
  /** Ends the process; the threads stay with the agent. */
  close(): void;
}

/** A client started, or why not, with what the program last wrote on stderr if it went. */
export type ConnectResult<T> = { ok: true; value: T } | { ok: false; message: string; lastWords?: string | null };

/** Starts the agent's client on `child` (the launch script, `agentLaunch`) and says hello. */
export function connectAgent(kind: AgentKind, child: PipedChild, deps: ClientDeps): Promise<ConnectResult<AgentClient>> {
  return kind === 'agy' ? AcpClient.connect(child, deps) : CodexClient.connect(child, deps);
}
