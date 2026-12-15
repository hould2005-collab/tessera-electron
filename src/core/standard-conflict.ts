// Until zellij goes, the standard profile runs zellij as 0.2 does: in zellij's own socket folder,
// with its web server on port 8082. Two apps there would each stop the other's web server, so
// 1.0 doesn't start while 0.2 runs. 0.2 is known by its executable's name, wherever it was
// built. Nothing else is shared with it (docs/ISOLATION.md): `mac.sock` here is the profile's
// own, and anything that answers on it is another app using it.

/** 0.2's executable, in its bundle, in `.build/release`, or from `swift run`. */
export const zeroTwoExecutable = 'ZellijManager';

/**
 * Why the standard profile can't start now, or null. `executables` are the user's processes'
 * (`ps -o comm=`'s lines), null when they couldn't be read; `socketAnswers` says whether
 * `mac.sock` took a connection.
 */
export function standardConflict(o: { executables: readonly string[] | null; socketAnswers: boolean }): string | null {
  // Not knowing is no reason to share zellij's web server with 0.2.
  if (o.executables === null) return "Tessera couldn't check whether Tessera 0.2 is running (ps failed), so it didn't start.";
  const name = (line: string) => { const p = line.trim(); return p.slice(p.lastIndexOf('/') + 1); };
  if (o.executables.some((e) => name(e) === zeroTwoExecutable)) {
    return 'Tessera 0.2 is running. Quit it, then open Tessera again: the two use the same zellij web server.';
  }
  if (o.socketAnswers) return 'Another Tessera is running. Quit it, then open Tessera again.';
  return null;
}
