// The standard profile shares 0.2's web server port, `mac.sock`, settings and state.json, so 1.0
// doesn't start while 0.2 runs. 0.2 is known by its executable's name, wherever it was built;
// anything that answers on `mac.sock` is an app using it (a 0.2 still starting, say).

/** 0.2's executable, in its bundle, in `.build/release`, or from `swift run`. */
export const zeroTwoExecutable = 'ZellijManager';

/**
 * Why the standard profile can't start now, or null. `executables` are the user's processes'
 * (`ps -o comm=`'s lines), null when they couldn't be read; `socketAnswers` says whether
 * `mac.sock` took a connection.
 */
export function standardConflict(o: { executables: readonly string[] | null; socketAnswers: boolean }): string | null {
  // Not knowing is no reason to share 0.2's port, socket and state with it.
  if (o.executables === null) return "Tessera couldn't check whether Tessera 0.2 is running (ps failed), so it didn't start.";
  const name = (line: string) => { const p = line.trim(); return p.slice(p.lastIndexOf('/') + 1); };
  if (o.executables.some((e) => name(e) === zeroTwoExecutable)) {
    return 'Tessera 0.2 is running. Quit it, then open Tessera again: the two can\'t run at once.';
  }
  if (o.socketAnswers) return 'Another Tessera is running. Quit it, then open Tessera again.';
  return null;
}
