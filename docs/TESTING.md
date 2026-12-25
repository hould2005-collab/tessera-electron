# Testing

0.2's notes on what was checked, and how, are in [0.2/TESTING.md](0.2/TESTING.md). As parts are
ported, their checks move here.

## Automatic checks

`npm run check`:
- **typecheck:** each `src` folder and `test/`, each with its own settings. A `node:` import or
  `document` in `src/core` fails here.
- **lint:** typescript-eslint, strict and type-aware, plus the import boundaries between
  folders.
- **Vitest (`test/`):** each case may take 20 s (`vitest.config.ts`): macOS assesses a program
  the first time it runs, 0.5–1 s each on the owner's Mac, and many cases write one and run it.
  With several worktrees' suites at once those queue, and cases that take a second alone took
  more than Vitest's own 5 s.
  - **zm-check's cases.** Each ported ZMCore file has its own test file in `test/core`, holding
    the cases zm-check has for it. That includes the `tessera` script run end to end against a
    socket that answers like the app.
  - **The oracle** (`test/core/oracle.test.ts`). `test/oracle/cases.json` holds generated
    inputs and 0.2's answers to them, 5884 cases over 127 functions. Each answer comes from
    0.2's own ZMCore, compiled with `test/oracle/main.swift`. The port must give the same
    answer, except where 1.0 fixes a 0.2 bug on purpose: the `fixedIn10` table lists those, and
    each fix has a test of its own. `node test/oracle/generate.mjs` makes the cases again. It
    needs swiftc and the Swift repository.
  - **Host scripts.** `sh -n` and `dash -n` run on every host script (`test/core/sh-syntax.ts`).
    The written `config.kdl` passes `zellij setup --check`.
  - **The shims, as they ship** (`test/shims`). The terminal preload is built into a temp folder
    and run with a stand-in for electron:
    - it requires only electron, and runs the shims in 0.2's order with the current values;
    - each shim compiles on its own, and TypeScript's checker finds no name in it from outside
      itself (a bundler helper or a module-level name would break it in the page);
    - 0.2's behaviour checks for the resize gate, run in node;
    - the file targets (`file-links.test.ts`): the real `terminalExtras` in node, with a
      stand-in for xterm.js and wide characters as xterm.js lays them out. Names in Chinese
      prose, names with spaces, `.zip`, and OSC 8 links to files: each is one underline, is
      listed for Open File, and is the file the preview, a ⌘-click and the right-click menu
      take. A link to a web page still goes to the browser.
  - **Keys** (`test/core/keys.test.ts`): the bytes each key press sends.
  - **The palette has what the menus have** (`palette.test.ts`): each item of the menu bar and
    the session's, host's, agent's, + and add menus that has an intent is run as its command and
    must give the same intent (a move as `terminalMove`, an agent's command as `newAgentTab`),
    or be listed as left out with why. The e2e runs `:tab 2` and `:previous-tab` with the
    palette up on the app's own page (`hold-view.spec.ts`): the move is made once it has gone.
    "?" lists the shortcuts in their groups' order, each group named over its first row, and
    a group's name finds the group; the demo's palette shows the eight headings
    (`overlays.spec.ts`).
  - **The usage counts** (`usage.test.ts`, `test/app/usage.test.ts`, the store's "counted" in
    `store.test.ts`): every kind of intent, carrying hosts, sessions, paths and text, gives an
    id with none of them in it, and what isn't an action none; a choice a page sends that isn't
    known leaves the bare kind. Every menu item that does something has an id, and its palette
    command the same one (`palette.test.ts`); each ⌘ move and the hold page's own for it have
    one id. What the hold page and the conversation page say of how is checked; the page's keys
    count scroll mode begun and a search made; an intent a page sends as already counted gives
    no way (`pageVia`). usage.json added to, written in order, read back, kept aside when of
    another version or read only in part, not written when it can't be read, written at once
    once quitting has begun, and a stale `.part` removed at start. In the store, only an intent
    with how it was done counts, a palette command once, and a queued prompt's button only
    when the prompt was still there. The conversation page's own ids are fixed, and what it
    says it did is taken only with one of them and a key or a click. The conversation e2e
    (`conversation-actions.spec.ts`) counts Copy, a block's Copy, Edit and Branch once each as
    done, nothing for those refused without a gesture, and ⌘F, Return in the find field, Jump
    to the End and ⌥⌘↑ by how they were done. Edit's Return is sent as the keyboard sends it
    (`sendInputEvent`): main's `before-input-event` sees no key down from Playwright's, which
    is a key event, not a raw one, so the click on Edit would be the gesture.
  - **Agent tabs' conversations (M5)** (`conversation`, `codex-events`, `conversation-text`):
    step 0's recordings of the real app-server replayed through the adapter (a turn streamed, a
    command approved and one declined, an interrupt, the process killed mid-turn and
    mid-approval and the thread resumed); deltas joined, an item made by its first delta; a turn
    ended with what ran in it; questions asked, resolved, and lost on a drop with a note; the
    merge of the agent's record by turn id; the limits; every request the app can't answer;
    the Markdown and JSON `tessera read` prints.
  - **The Codex connection (M5)** (`test/host`): JSON-RPC over streams (answers, errors, the
    other side's requests, split and joined lines, the marker, the line limit, a timeout, a
    handler that closes it, answers to nothing logged); the launch script in a HOME of its own
    (a codex on the interactive shell's PATH, in an installer's folder, in nvm's newest node,
    none, a shell function, a folder or a file that won't run in the way, an rc file that
    never finishes, ended with what it runs, one that leaves something holding its output, the
    launch ended while it asks the shell, leaving nothing running); the client against the
    fake app-server, started by the launch script (a turn streamed, a command approved and one
    denied, a question it can't answer, steering and interrupting, a thread resumed by another
    process, an answer from another connection reaching nothing, the process killed while a
    request waits, a codex that fails as it starts, a launch that never reaches codex, no
    codex). Every message the client sends and the
    fake sends back, and step 0's recordings of the real one, are checked against Codex's own
    JSON schema (`codex-schema.test.ts`, with ajv).
  - **The link (M5)** (`test/host/codex-link.test.ts`: `HostAgentLink`, which both agents
    share, with Codex's client; `acp-link.test.ts` below is the same class with agy's. Each
    file is named for the fake it runs. Against the fake, which, as Codex,
    takes a turn only on a thread started or resumed by that process): a turn and the program
    ending with the last tab; killed mid-turn, with another client's turn meanwhile coming
    back from Codex's record; killed while it asked; the host down and back; no codex (and
    hostUp not starting it); a tab from before; a program that crashes on every resume, started
    again later each time, and one that ran a minute started again at once; starts overtaken by
    tabs closing; a thread Codex won't start; a tab closed while its turn runs, with another
    open or starting; a prompt for a closed tab starting nothing. `retryAfter` in
    `test/core/agent-link.test.ts`, with what a stuck tab says, Start Again's ask, and the
    program's last lines as a tab shows them (M6 step 2).
  - **agy over ACP (M5 step 8)**, against the protocol's text and the fake agent
    (`test/support/fake-acp.mjs`, run as `agy`), never a real agy:
    - `test/core/acp-events.test.ts`: `initialize` and its answer (another protocol version
      refused); a turn from prompt to answer, each stop reason and an error; chunks joined, split
      by a message id or a tool call; content that isn't text; a tool call as a command, a file
      change (`acpDiff`) or a tool, updated piece by piece, cut at the limit, 200 followed at
      once, none of their text kept in the session, their item ids apart from the app's; a
      plan replaced; what comes between turns; the user's words said back; a permission's
      question and its two answers, with `reject_once` or `allow_once` missing, no options, no
      turn; one asked after Stop, one still waiting at the prompt's answer, one past the 20
      that may wait, one for no session, a tab closed; what each other request gets; a prompt
      during a turn; a stopped turn never answered and the session held until it is; a load
      without `loadSession`, or abandoned; a new
      session's id; the sign-in message; a replay made into turns. `reloadTurns` in
      `test/core/conversation.test.ts` (an empty record, and a done turn's notes, too).
    - `test/host/acp-client.test.ts`, started by the launch script: the hello and the session
      as sent; a turn streamed; a permission approved and one denied, by the "once" options; a
      diff shown; an agent offering only "always" denied at once; `fs/read_text_file` answered
      with an error; a thought and a plan; a failed turn; a prompt during a turn refused;
      cancel, alone and while it asks; a session loaded by another process; an agy without
      `loadSession`; an answer from another connection; the process killed; not signed in
      (a new session, a load, a prompt); a permission asked after cancel, and one left waiting
      when the prompt is answered, each answered `cancelled`; two sessions given one id; the
      prompt said back; a stopped turn never answered, shown stopped and its session held,
      what it still sends dropped and cancelled until it answers; a load that times out,
      abandoned with the connection kept; a tab closed, its session dropped, and what the
      agent asks for it afterwards cancelled;
      another protocol version; an agy that fails as it starts; no agy. A request with an id
      that is no id, in `json-rpc.test.ts`.
    - `test/host/acp-link.test.ts`: the link with agy: a turn and the program ending with the
      last tab; a prompt during a turn; killed mid-turn and mid-permission, the session loaded
      and its replay in place of what the app had, the cut-off turn still cut off; an agy that
      can't load (after a drop, with no program started to learn it, and for a tab from
      before): the tab says it is over, prompts refused, no program kept; one that loads but
      replays nothing, the tab keeping what the app saw; one that doesn't open in time,
      the others untouched and the next program trying again; one id given twice; no agy; one that crashes on every load; starts overtaken; a tab
      closed mid-turn; a tab from before loaded in its folder. Start Again (M6 step 2): an agy
      that never answers a stop held, then a new program loading both tabs and taking a
      prompt; a load that timed out, timing out again on the next program (the tab told,
      the note not said twice), then loaded; no agy, then installed, the host told each
      time; Start Again while a start is under way leaving it be; a turn in another tab cut
      off, then loaded as agy has it; an agy that can't load, its conversations over and
      nothing started; nothing started once every tab has closed. In `acp-client.test.ts`,
      what is stuck: a held session, until it is freed (and told so), a load that timed
      out, and not a held session on an agy that can't load.
    - The store, the tabs and `tessera` with agy (`store.test.ts`, `conversations.test.ts`,
      `cli-conversations.test.ts`, with stand-in links): a link for each agent on a host, the
      session's numbers shared, `@agy-N` ids, `new --agent agy`, agy's refusal as `send`'s
      answer, and a conversation that is over: `wait` failing at once, `send` refused, still
      listed and read. The menus and `:chat` (by command and by name) in `menus.test.ts` and
      `palette.test.ts`; when Return sends, the line over kept text and a busy refusal's way
      back to the composer, in `conversation-page.test.ts` (and the store's part in `store.test.ts`). Where agy counts
      as installed (`agentTools`, run on This Mac in a HOME of its own) in
      `test/host/agent-launch.test.ts`.
  - **The tabs (M5)** (`test/app/conversations.test.ts`, the store's "agent tabs" in
    `test/app/store.test.ts`, with stand-in links; `test/core/agent-tabs.test.ts`):
    agent-tabs.json kept, read back, kept aside when unreadable or of another version, not
    written over when it can't be opened, and rid of gone hosts' tabs; numbers never given
    twice; the first prompt that goes as title; what each intent asks of the link; the sidebar
    told only when a row would change; a tab asking (badge, waiting list, notification), shown
    and looked at, done with no news on screen, news off it, and ⌘J's jump showing it; a failed
    turn in Codex's record no news; a session with no row left out of attention, and its tabs
    gone when its host lists; a new tab shown only if the person stayed; a forgotten folder and
    a removed host taking their tabs; Start Again only from a stuck tab, on its own host's
    program for its agent, the other tabs there counted for its ask, not ones that are over
    (M6 step 2). In `store.test.ts`, a stuck tab's row: why, and the ask, with none for a
    program not found; the program's last words with their hidden marks shown; and the
    intent restarting only while the tab is stuck.
  - **The conversation's page, in core (M5)** (`test/core/conversation-patch.test.ts`,
    `conversation-page.test.ts`): patches round-tripped through plain data (a word streamed
    sent as what was added, a command's output and its exit, a text past the limit whole,
    questions, a drop, the oldest items left out), what didn't change kept as the same object,
    and a patch for what the page hasn't got refused; every ask the page may send, and what it
    may not; where a link goes (web, mail, a path with its line in the tab's folder, `~`,
    `file:`, `x.ts:12` as a file, and nowhere for the rest: an address with a backslash, a
    hidden character or past 2,048 characters, a path with a control in it); links no faster
    than one each 500 ms; controls, bidi marks, odd spaces and lone surrogates made visible,
    runs of blank lines and spaces said; the approval bar's text and its length; a prompt that
    didn't go put back; the page's requests (its own files, no `..`, or its dev server's); the
    wait before loading a crashed page again; the Markdown's raw HTML, images, links and table
    alignment, and where a text being written has settled. The gesture rule for Copy, Branch
    and Edit (`gestureStep`): a click's press and an ask, then its release and an ask, allow
    one; two asks after one gesture, one; a key repeated or with ⌘, ⌃ or ⌥, none; Space held
    on a button, one, on its release; past a second, or covered, none. A Return or a Space,
    typed ones included (a Space between words, the Return that sends a prompt), allows one
    action: main can't see where the focus is. The detail's `agentTab` state and
    `viewerFills` in `detail.test.ts`.
  - **Agents on the Docker hosts (M5)** (`test/hosts/agents.test.ts`): `startAgent` through the
    master with a stand-in codex in sh (no codex; one in `~/.local/bin`; two at most, and one
    ending giving its session back).
  - **Profiles and data (the isolation work, ISOLATION.md):**
    - which profile a build runs as (`host-setup`'s profiles): the standard profile only in a
      packaged build with its bundle id; each profile's identity, and that no two share a
      folder, a socket or a bundle id;
    - the one decision for what is found (`spaces.test.ts`): a data folder, a hold server, a
      cache and dev's folder on a host, in each profile, at an older, the same and a newer
      version;
    - data folders (`data-folders.test.ts`): their names, the stamp, where a profile stands
      (a first run, an upgrade, a rollback and the upgrade again, a rollback of two versions,
      a folder a rolled-back build made but never saved in), and the import's steps (one
      missing, one that throws);
    - the same carried out in folders of the test's own (`test/host/data-start.test.ts`): the
      folder made through `.part`, the older one never written, the replaced one renamed
      aside, older ones removed and a newer one left, and dev's hosts taken without tokens.
      The standard profile can't be run here, so these are what check its start;
    - the stamp raised by the first save of a run, whichever of the store, the settings, the
      tabs or the usage counts saves first (`store.test.ts`, `file-settings.test.ts`);
    - the settings' file (`settings-file.test.ts`, `file-settings.test.ts`): every key the
      store writes is in the table, an unknown key refused, a value of another kind dropped,
      a file that can't be read set aside;
    - hold's window (`hold-window.test.ts`): which protocols are spoken, a server's standing
      and what its row and refusals say; and the app's side run against the session recorded
      in `test/fixtures/hold-p<k>` for each protocol in the window (the frames split from the
      bytes, the hello, the list, the panes' output through a headless terminal, compared
      with `understood.json`). `test/thismac/hold-sample.test.ts` (in `test:host`) records the
      same script from the hold just built and expects the same understanding;
      `TESSERA_RECORD_HOLD=1` writes the sample for a new protocol;
    - the guard (`versions.test.ts`): the digests of the data's form and of hold's frame
      table against `test/fixtures/versions.json`, a sample for every data version, each
      imported and read whole, and a recorded session for exactly the window's protocols;
    - where the window opens (`window-frame`);
    - 0.2 running, wherever it was built from, or something answering on `mac.sock`
      (`standard-conflict`);
    - the build's stamp, and reading the bundle's Info.plist and `build-info.json`
      (`build-info`).
  - **Hosts and `tessera`, M2's decisions** (`test/core`): the connection's states and
    backoff (`connection`), command results (`command-result`), every ssh's arguments and the
    session budget (`ssh`), which tab a session shows (`tabs`), what a `tessera` caller may see
    and name (`scope`), and the pane verbs (`pane-watch`).
    - The watch loop runs for real under sh and dash, against a stand-in for zellij that
      dumps a file as zellij does (no file for a pane that isn't there): a screen is sent when
      it changes, an empty screen is a screen, the loop ends when the pane or the session goes,
      and it ends within a round once nobody reads its output, on a still screen (it fails
      with the loop's `ZMT` line taken out: checked).
    - stdin as bytes (`formBytes`), the streamed answer's framing, and `read --ansi`'s script
      (`cli.test.ts`).
    - The oracle leaves out `helpText` for the command list, read and wait, and read and wait's
      usage errors, which name 1.0's new options (`fixedIn10`). Its `parseCLI` cases compare
      read and wait in 0.2's shape.
    - The `tessera` script streams in 1.0, so `cliScript` and the scripts that carry it,
      `writeCLI` and `ensureWebServer`, are `fixedIn10`. A check of their own takes each of
      0.2's answers, puts 1.0's script where 0.2's was, and expects 1.0's answer byte for
      byte: they differ by the script alone. `ensureWebServer` then reads the server's
      process, which 0.2's doesn't: up to there it is 0.2's with 1.0's script. 0.2 and 1.0 each write their own script on every
      connect, so which one a host has follows the app that last connected (M4).
  - **Dev data versions and dev's zellij home** (`spaces.test.ts`, `host-setup.test.ts`):
    the older versions found, under 0.2's names (before version 3) and the profile's own; the hosts a new version takes, without
    tokens; the scripts that find and end older versions, run in a HOME of the test's own with
    stand-ins for hold and zellij (a kept, the current and a newer version untouched; a hold
    server ended with SIGTERM; version 0 ended with the host's zellij). `bin/zellij` runs the
    real zellij with its own home and no XDG folders, and isn't rewritten when unchanged;
    `bin/shell` starts `$SHELL` with the real home, and never itself; a home with a quote stops
    the dev config. All under `sh -n` and `dash -n`, and shellcheck in `check:hosts`.
  - **The web server's environment** (`web-process.test.ts`): what `ensureWebServer` prints,
    read back, and the ways it is refused (a key outside the five, `ZELLIJ_SOCK_DIR`, one
    twice, no environment at all, a bad pid); the exports and unsets under sh and dash, with
    a value that has spaces, a quote and a `$`; a command for a server that has gone ending
    with 125 and its message; which servers a profile may use. The inspection's macOS half
    runs on processes of the test's own: the one listening on a port, a command line, and only
    the five variables, a value with spaces in it and one that looks like `NAME=` inside
    another; a process whose environment can't be read gives none. Its `/proc` half runs on
    the Docker hosts. `ensureWebServer` following and replacing a server parse under sh and
    dash, and pass shellcheck.
  - **`tessera`'s sockets** (`test/host/command-server.test.ts`), with handlers of the test's
    own, driven by the real script and by raw connections: the socket a request came in on and
    its fields; the folder 0700 and socket 0600; a stale socket taken over and a closed one
    removed; what isn't HTTP gets a 400; a request that never arrives whole is dropped after
    the read timeout; more at once than the cap are turned away while the rest answer; a caller
    that leaves is noticed; closing a socket tells requests under way, which still answer; a
    failing handler answers 409; the Mac's script never finds a host's socket.
    - Streamed answers, each under sh and dash: a problem found first is a normal answer with
      its exit code (1, 2, 124, and 0 for an empty 200); lines are printed as they come, also
      ones that look like the script's own (`ZMEND 0 …`, `ZMRC 7`, `ZMTICK`), then the end's
      message on stderr; Tessera quitting midway is exit 1; a handler failing midway still
      ends the stream, and a connection cut with no end is "lost the connection", exit 1;
      Ctrl-C ends it and the server sees the caller go; `| head -1` ends at the next screen,
      and the server sees the caller go within a tick; stdin arrives byte for byte (NUL, `%`,
      `+`, `&`, `=`, bytes that aren't UTF-8).
  - **`tessera` through the store** (`test/app/cli-runner.test.ts`): the real script on the
    store's own sockets, with two ssh hosts it can't reach (their remembered folders show as
    offline rows), each host's socket reached through a link as ssh's forward would. This
    Mac's `tessera` is written at start and sees every host; a host's sees only itself and says
    so in `context`; every command naming another host, `thismac:` or a host that doesn't
    exist is refused with the same words; another host's session isn't found by name or
    absolute path, and isn't named; a forged `via=mac` changes nothing and is noted in
    commands.log; full access lifts the scope and taking it away brings it back; a removed
    host's socket is gone. commands.log's lines are `test/core/logs.test.ts`.
  - **`tessera` and the conversations (M5)** (`test/app/cli-conversations.test.ts`, through
    `runCLI` with stand-in links and two ssh hosts it can't reach): `agents` (and `--json`,
    `--waiting`) lists them by id after the panes; `read` as Markdown or `--json`, the pane
    options refused; an id Tessera hasn't is not found; the pane verbs, `quit` and `tab --in`
    refuse one; a session whose folder ends in `@codex-1` named by its own id; `send` (stdin
    too) to its thread, and nothing to send refused; `approve`, `deny` (one no longer waiting
    says so) and `interrupt`; `go` and `seen`; `wait` until the turn ends, not for an old turn
    its history brings back, for a question, and for the tab closing; `new --agent` needing its host
    connected, and no agent but codex; a host's `tessera` seeing and sending to its own only,
    never approving or denying. The words and their checks: `cli.test.ts`, `scope.test.ts`.
  - **Processes and shell channels** (`test/host`), against a local sh: output, status and
    stdin; bytes that aren't UTF-8; a timeout ending the process and what it started; a daemon
    holding the pipes; one request written at a time; a channel that times out or dies (the
    request written may have run, the queued ones haven't); a loop that never got ready; its
    folder removed when it closes.
  - **Transfers, the relay and logs** (`test/host`), against a local sh: files, a folder and
    bytes sent into `placeScript` (a taken name gets -2; links inside a folder stay links; an
    item that is gone fails first); a file and a folder fetched; never over a file that is
    there; progress at most every 100 ms; a cancel midway leaves nothing and ends the source.
    The relay with a fetch serving a made-up release: the checksum first, then the archive,
    kept for the next host; files put there by hand; GitHub unreachable or answering 404; an
    archive that doesn't match, a checksum file that holds none. A log past 1 MB starts again.
  - **The viewer** (`test/core/viewer-doc.test.ts`, `test/app/viewer.test.ts`): a tab's
    addresses, what each kind of doc may load, the pages, where links go; and the model on a
    host that is a map of files: what each kind shows, the limits, the preview tab, the check
    for changes, links, and that a tab's page is served only its own tab's files, from its own
    host, and only while that tab is on screen; Markdown's files sandboxed; a page that crashes
    twice shows a note.
  - **Hover previews** (`test/core/hover-preview.test.ts`, `test/app/hover-preview.test.ts`):
    what is fetched for each kind (a file that may hold secrets is never read, a picture too
    big for ssh isn't fetched), the cards and notes, the page's request checked; the lines read
    on This Mac and the Docker hosts (`readLines` in the files suite).
  - **A host's files on this Mac** (`test/app/mac-files.test.ts`), with the host's files in a
    temp folder: an ssh host's file comes to the cache under a name of its own until whole,
    is used again until it changes, asked twice at once is fetched once, and a failed or
    cancelled fetch leaves nothing; folders
    come each time; too big offers a download, which lands under a free name in Downloads and
    an open opens it; copies older than a week go. Copy “name” on a test pasteboard
    (`pasteboard.test.ts`): the file, its name as text, a PNG's picture as PNG and TIFF.
  - **The page-loading script** (`viewer.test.ts`) run by sh with a `realpath` that behaves as
    busybox's, and with the system's.
  - **The app's state** (`test/core`): `state.json` (`state-file`), attention (`attention`), the
    store's rules (`store-rules`) and the transfers panel (`transfer-list`), each against what
    0.2's AppModel, Attention, Transfers and Clipboard do. Where swiftc and the Swift repository
    are, one check asks Swift as it runs (`test/support/swift-oracle.ts`); `state.json` is
    1.0's own form now, so 0.2's `Persistence.swift` is no longer asked:
    - Foundation's `ByteCountFormatter` writes 440 sizes (the edges where rounding moves a unit,
      and random ones up to 10^15.5 bytes) as `byteCount` does.
  - **The store** (`test/app/store.test.ts`), with the stand-ins for Electron's pieces in
    `test/app/fakes.ts` and hosts it can't reach (ssh to a closed port): state.json written as
    0.2 writes it, one it can't read kept aside, full access, the order and a removed host
    saved; remembered folders as closed rows; neighbours, ⌘N, Back, Forward, ⌃⇥ and
    RecentSessions; forgetting a folder; the settings' keys and ranges; the setup prompt copied
    and edited; the transfers panel's timing and Show in Finder. The overlay's queries: a
    palette command's problem, or done and the palette gone (a command that brings up a sheet
    leaves it); New Session and Open File keeping their sheet with the host's problem; Add
    Host's check refusing an entry already there and a destination that isn't one, and an ssh
    host it can't reach added as nothing. Quit and Delete ending the session only once its
    terminal's page is gone.

`npm run test:host` (`test/thismac`) runs zellij on this Mac in a test's own namespace
(`harness.ts`): a HOME under `/tmp/zmT.*`, its own `ZELLIJ_SOCKET_DIR` and a free port. It
checks that the probe finds this Mac's zellij under that HOME, that none of the user's sessions
are listed, and that a session started there is the test's alone. Afterwards the test's
sessions and web server are stopped, its port and 8082 are checked, and its root is removed.
- **This Mac as a host** (`connect.test.ts`, a `Host` with stand-ins for the store from
  `test/support/host-kit.ts`): the connect flow's steps, sign-in and the cookie, a session
  started elsewhere showing up in the poll, the web server stopping (noticed, started again,
  and the pages reload for the new cookie though the port is the same), a token revoked
  elsewhere (a new one), a wake (a ready host is only checked; a failed one tries again at
  once), two connects at once, and stopping (the token is revoked). The server's socket folder
  is read with `lsof` and `ps eww`, and Open in Terminal uses it. A server someone started on
  the profile's port in another socket folder is refused with its folder named, and left
  running.
- **The dev profile's zellij home** (`dev-home.test.ts`, the test profile with `zellijHome` on):
  version 0 made in the test's HOME (a hold session, a zellij session and its web server);
  connecting ends them all and removes its folders, with the step shown; zellij runs through
  `bin/zellij` and its login token is in its own home, not the test HOME's; a new session's
  shell has the real home, a command pane zellij's; zellij's session index is in its own home,
  and the test HOME's cache gets none.
- **Sessions and agents** (`sessions.test.ts`, the suite in `test/support/sessions-suite.ts`
  that `check:hosts` runs on Debian and Alpine too): a folder found and listed, a session for
  it started, quit (no longer listed as running once Quit returns) and deleted; an agent found by the poll and needing you, then marked seen;
  a new agent tab in a session nobody is attached to (a hidden client opens it, then goes);
  the editor the sessions' shell has (from its rc file; Alpine's busybox sh reads none, so
  vi), and Open in Editor's tab, which runs a stand-in editor named vim in the file's folder
  with `+7` and the path (a space in it), and goes when it quits; sharing turned on for a
  session started without it. The agent is a stand-in that zellij
  takes for Claude Code by its command's name, and whose desktop notification (OSC 9) makes it
  need you.
- **The store end to end** (`store.test.ts`, the suite in `test/support/store-suite.ts`, which
  `check:hosts` runs on Debian too): the host connects from state.json; a new session for a
  folder is started, selected and remembered, and the token's name saved; an agent seen idle,
  then needing you, is posted ("Claude needs you", with a sound) and counted on the badge; ⌘J
  goes to it, takes its notification back, and once zellij marks it seen it no longer waits;
  quitting keeps the folder's row; a store started again from its state.json and settings
  shows the session last looked at. `tessera new --agent codex` adds a conversation to the
  folder's row by its id and starts no session.
  - An agent first seen already needing you is no news, as in 0.2: it waits, but nothing is
    posted.
- **Files and transfers** (`files.test.ts`, the suite in `test/support/files-suite.ts`, which
  `check:hosts` runs on Debian and Alpine too): a file and a folder (stat, the start of a file,
  the entries, `du`); what an HTML page may load (inside its folder, a link inside followed, a
  link out, hidden files and `..` refused); the paths among a row's words, in the session's
  folder, under `~` and absolute, and an OSC 8 link's escaped `file:` URI; files, a folder and bytes sent into a folder (a taken name
  gets -2) and to the temporary place; a file and a folder fetched back. Over ssh, a fetch of
  `/dev/zero` cancelled midway leaves nothing on this Mac and nothing running on the host.
- **`tessera`'s pane verbs** (`panes.test.ts`, the suite in `test/support/pane-suite.ts`,
  which `check:hosts` runs on Debian too), through the store and the real script on real
  ptys: `type` types without Return and `keys Enter` presses it (the tty's echo, then cat's
  line); `read --full` has the scrollback and `--ansi` the colour; `write` sends bytes that
  aren't UTF-8 and an escape sequence as they are, and `keys Esc a Enter` sends 1b 61 0d (read
  back by `od` in a pane in raw mode); `wait --match` prints the line, already there or to
  come, and gives up with 124; `wait --quiet` ends once the screen stopped changing; `watch |
  head -1` ends at the next change; `watch` prints each screen and ends with exit 0 when the
  pane closes, and commands.log says so; a fourth watch while three waits run is refused, and
  the places free up as they end; no watch loop is left on the host.
- Afterwards the harness waits for every process whose arguments or environment name the
  test's root: zellij writes `desktop_integration.json` into HOME as it exits, which once left
  a root behind.

`npm run check:hosts` (`test/hosts`, Docker through OrbStack, one file at a time):
CI runs it on arm64 Linux (`ubuntu-24.04-arm`), where Docker is. There the Mac side is Linux, so
the one check that needs macOS's tar (sending files into a folder) is skipped; a Mac runs it all.
- **The ssh master** (`master.test.ts`), on Debian and Alpine: it comes up and runs scripts; a
  shell channel through it runs in the host's own sh (dash, busybox); a dropped connection is
  heard; a key the host doesn't know is explained.
- **No agent:** with `ForwardAgent yes` in the test's ssh config and a throwaway ssh-agent
  running, panes and scripts on the host have no `SSH_AUTH_SOCK`. Until step 8 this check
  proved nothing: the test profile's `IdentityAgent=none` turns the agent off by itself, even
  for an explicit `ForwardAgent <path>`. The test now gives the app's ssh that agent as its
  `IdentityAgent` (`isolated.agent`), and fails with `ForwardAgent=no` taken out (checked).
- **The session limit:** on a host with `MaxSessions 4`, four sessions are held and the fifth
  is refused; that run says so (`sessionRefused`), nothing of it ran, and the master stays up.
- **A Host** (`connect.test.ts`), on Debian and Alpine: the connect flow through the master and
  a tunnel, sign-in, zellij in the test profile's own socket folder there (not zellij's), the
  poll, the connection dropping (it reconnects and the pages reload), the web server stopping
  there, a token revoked there, and stopping (token revoked, master gone). A web server someone
  started by hand in another socket folder, with a config of their own, as the standard
  profile sees it: it is replaced there with the app's config, its session is listed (an ssh
  command without its variables sees none), and once stopped, the next command finds it gone,
  the host reconnects and starts it in the same folder. With the commands sent without the
  server's variables, it fails on both hosts (checked). Also: a tunnel port
  that something else took (another is tried), a host that refuses forwarding (it says what to
  change), and a host with `MaxSessions 2` (the request refused fails alone, the next ones
  wait, nothing reconnects).
- **Isolation** (`isolation.test.ts`), with Debian and Alpine connected at once: each host's
  socket is forwarded over ssh to its own socket on the Mac, and `tessera` there (run with
  `docker exec`) lists only its own host while This Mac's lists both; another host's prefix,
  `thismac:` and a made-up host are refused, naming no other host; a request posted to the
  host's socket with `via=mac` is still scoped, and commands.log names its socket; a pane in a
  session Tessera started has no ssh agent though the config forwards one; with full access a
  host sees the other, and a `wait` it started on the other host's agent ends within a second
  when full access is taken away, and so does a `watch`; a removed host's sockets go on both
  sides while the other
  host works on; at quit the remote socket and mac.sock are removed.
- **shellcheck** (`shellcheck.test.ts`, from its own image, as `sh`) on every complete script
  the app runs on a host, about 60 of them. One finding is known and allowed:
  installZellijFromInput sets `v` and doesn't use it, in text that stays byte-identical to 0.2.
- **Sessions and agents** (`sessions.test.ts`): the same suite as This Mac's, on both hosts,
  with the hidden client over `ssh -tt`.
- **Files and transfers** (`files.test.ts`): the same suite as This Mac's, on both hosts.
- **`tessera`'s pane verbs** (`panes.test.ts`): the same suite as This Mac's, on Debian, with
  `tessera` run there through its forwarded socket.
- **Installs** (`installs.test.ts`), on Debian and Alpine with no zellij and github.com sent
  nowhere (`--add-host`): connecting says zellij isn't there; with nothing in the relay folder
  and this Mac's fetch failing, the message says where to put the release's files; with them
  put there (from `test/hosts/.cache`), zellij is sent from this Mac, checked on the host, and
  the host connects. An agent's installer (a fake one, a script in the container reached by a
  `file://` URL) runs in the home folder, is logged, and the message says its shell doesn't
  find `~/.local/bin`. No test downloads anything: the kit's relay fetch always fails.
- No container labelled `tessera-test` is left. The images are built on first use from
  `test/hosts`, with zellij's release build fetched into `test/hosts/.cache` and checked against
  `test/hosts/zellij.sha256`.

`npm run e2e` builds the app, then runs Playwright's two projects, `renderer` and `app`:
- **The window's page on its own** (`test/renderer`, also `npm run test:renderer`):
  `demo.html`, the window's page with 0.2's demo data (`src/renderer/demo`) and a fake backend
  that records intents, in Electron's Chromium with no app behind it (`demo-main.mjs`; no
  browser to download). The detail's states (Start, Resume, the placeholders, a host that
  can't be reached, a running session leaving its place to the terminal) and the sidebar's
  toggle. `sidebar-panels.spec.ts`: a row's click selects it and gives focus back, a
  right-click asks for its menu (a row, an agent's line, a host's header), and a host's ⋯ asks
  for it below the button; Waiting on you goes to the agent, and only a finished one has
  Dismiss; a host without zellij: Install, its progress, and a system with no build (Retry
  Now); the refused panel: Turn On Sharing, then by hand, Open in Terminal, Copy and its
  "Copied", Try Again, the busy button, "still off", and the steps when a terminal is attached;
  a conversation's line and summary line at 200 px, waiting on you with a long title: the chat
  mark, "Antigravity · title", its name and tooltip, and the state word giving way before the
  title (M6 step 5). `sidebar-drag.spec.ts`: a session dragged within its host shows a line where it lands and
  sends `moveSession`; onto another host, or back where it was, nothing; Favourites comes up
  during a session's drag and takes it; favourites reorder, and one dropped in its host's list
  leaves them; a host by its header, among the hosts; let go outside the lists, nothing is
  sent and the empty Favourites goes; a file's dragover during a row's drag is refused. Not
  every step of Playwright's drag reaches the page as a dragover, so the tests pause and move
  the pointer once more where it stays. Playwright stands in for the OS's drag: a real one
  is checked by hand.
  `screens.spec.ts`: the main screens compared with pictures taken on a Mac
  (`screens.spec.ts-snapshots`, at most 0.2 % of pixels may differ): the window, the palette,
  New Session, a question, the viewer, the transfers in the corner and Favourites, in Night;
  the window, the palette and the viewer in Day (`launchDemo({ day: true })`). A change
  meant to show makes them again with `npx playwright test test/renderer/screens.spec.ts
  --update-snapshots`, and the new pictures are looked at before they are committed. What the
  page draws depends on the Mac (its macOS, its display's scale, whether the Nerd Font is
  installed), so `made-on.txt` beside the pictures says how theirs draws, and on a Mac that
  draws otherwise, CI's included, the tests are skipped with the reason. They were made on
  macOS 26 at 2x with JetBrainsMono Nerd Font installed. The skip was tried with another
  Mac's note in place. The pictures leave scroll bars out (`screens.css`, through
  `toHaveScreenshot`'s `stylePath`, its only way: it has no `style`, and one passed is
  ignored): with "Show scroll bars: automatically", macOS has overlay bars until a mouse is
  connected and classic ones after (AppKit says so a moment after it starts), and Chromium
  follows. The pictures were made with overlay bars; the palette's list, which scrolls, then
  differed by 2,866 pixels in Night and 1,421 in Day with a mouse in, and by none with the bars
  left out. Not run since with a trackpad alone.
  `overlays.spec.ts`, the overlay's and the corner's pages (`demo.html?page=overlay`, and the
  queries the fake backend answers): the palette goes to a session by Return or a click and to
  an agent; ↑↓, ⌃N ⌃P, ⇧⇥ and ⇥ move; a command's folders are asked for, completed with ⇥ or
  → (the ghost) and run through the `run` query, after which the store takes the palette away;
  a problem, the palette's or the store's, stays until the line changes; a seed, the Keys mode,
  Esc and a click beside it; a new nonce starts it again. New Session lists the folders,
  completes, picks with ↓, asks the store to start it, and shows its problem; a host that
  isn't connected lists and opens nothing. Add Host checks, shows what passed and goes 700 ms
  later; Install zellij and Add, and Add Anyway for a second entry of the same machine; This
  Mac. Open File lists the paths on screen, goes round them with ↑↓, and opens one or what is
  typed. The questions: an alert's OK takes Return, Remove Host's Esc says no, an install's
  Cancel; over a sheet the sheet is inert and has the keys again after. The corner: a row
  each with its bar and bytes, ✕ cancels or dismisses, Show in Finder, each click giving the
  keys back to the terminal, and the page reports its size.
  `viewer.spec.ts` (`demo.html?viewer=1`, three tabs): the tab on screen, the preview tab in
  italics, the path with its line and the host; the chrome at the layout's place; a click
  shows a tab, a double-click keeps the preview tab, × closes; Reload, the ⋯ menu asked for
  under its button, a tab's own menu, Hide and the strip's button back; Fill Window covers the
  sidebar and leaves room for the window's buttons, and the button or a double-click on the
  tab bar leaves it; the divider's drag, held to the terminal's 320 and the viewer's 300.
  `conversation.spec.ts` (M5), an agent tab's page alone (`conversation-demo.html`, with the
  page's own policy and a stand-in for its preload): its styles load under the policy; the
  agent's raw HTML is text, an image its words, and nothing in it runs; a link is asked of
  main and the page stays; Return sends, ⇧Return is a new line, an input method's Return
  isn't sent, nor spaces alone; Esc, ⌘. and Stop interrupt only while a turn runs; the
  approval bar outside the Markdown, a bidi override shown as `⟨U+202E⟩`, its folder, reason
  and host, then Approve Once and Deny; a command with a dozen blank lines shown whole before
  the buttons, its length said, the buttons waiting a moment; a table's alignment under the
  policy; a prompt main couldn't send back in the composer; a message being written keeping
  what has settled as the same nodes, as one block and then another ends; questions one at a
  time, the next at its top with its buttons waiting again; commands folded until opened; a
  cut-off turn's Send Again; patches added, one out of order asking for the whole, the head
  changed, and none, and no head drawn after it; Start Again, at once or after its ask (Cancel
  asking nothing), the program's last words as text, and a failed turn's Send Again (M6 step
  2), with a picture of the ask in `conversation-stuck.png`; the plan line, its step and
  count, opened from the end of the turns with the end still in view, open (and shown open)
  through the steps changing, the turn stopping and a plan with no steps, and none for a
  turn without one (M6 step 3, with `conversation-plan.png`). Which plan (one updated in
  place before another, steps gone empty), the words while the turn runs and after it ends,
  Markdown's marks, a first line still being written, and a long plan, in
  `test/core/plan-line.test.ts`. Last, a picture of the demo
  conversation in `test-results/pictures/conversation-demo.png`, for a person to look at.
- **The packaged app** (`test/packaged/packaged.spec.ts`, `npm run e2e:packaged`): built by
  `scripts/build.sh` with the test bundle id `local.tessera.test` in `dist/test`, never
  with the standard one, and launched as the e2e's app is, with Chromium's mock keychain. The Info.plist's keys and
  `build-info.json`; `codesign --verify --deep --strict` (nothing changed after signing); no
  `default_app.asar`, and `spawn-helper` executable; `app.isPackaged`, and the stamp with the
  build's number and commit; node-pty from `app.asar.unpacked` running a pty; This Mac
  connecting and a session's terminal hooked by the shims from the asar; the conversation's
  page (M5) loading from the asar under its request filter, its script running; settings changed in
  the window found in `settings.json` in its data folder, with nothing in the bundle id's
  UserDefaults, and read again by the app started anew.
  Afterwards the app is unregistered from LaunchServices.
- **`scripts/build.sh`'s install and rollback** (`test/scripts/build.test.ts`, in `npm run
  check`): stand-in apps in temporary folders (`TESSERA_BUILT`, `TESSERA_APPLICATIONS`,
  `TESSERA_KEEP`), and stand-ins for `osascript`, `pgrep`, `pkill` and `open` that write down
  their calls. Installing into an empty folder, over an app (kept), over a running one (told
  to quit by the bundle id it has, 0.2's or 1.0's, opened again), over one that won't quit (ended after 10 s); rollback
  and rollback again; rollback with nothing kept, and with nothing installed; an app that
  isn't there; a relative `TESSERA_BUILT`; a mistyped flag; a test bundle id refused without
  `TESSERA_APPLICATIONS`, which goes only with `TESSERA_KEEP`; a third install replacing the
  kept app only once the new one is in place; what a failed run left (`swap.app`, `old.app`)
  named and kept. electron-builder's config keeps 1.10 and a commit such as 12345e1 as
  strings. Both scripts under `sh -n` and `dash -n`, and shellcheck in `check:hosts`;
  `package.json`'s version is `VERSION`'s. Not tried: a copy or a move that fails part way
  (the put-back paths), and the refusal of an app whose own bundle id isn't 0.2's when no
  `TESSERA_APPLICATIONS` is given: a test of it would have only `/Applications` to stop at.
- **The packaged app's hold** (`src/main/playwright-hold.ts`): Playwright calls
  `__playwright_run()` once. Were the hook not yet defined then, the call would fail quietly
  and the launch would wait out its 30 s, not fail at once.
- **The app itself** (`test/e2e/app.ts`): `out/main/index.js` in the test profile, under a
  `/tmp/zmT.*` root with a temp HOME and a free port. The clipboard, notifications, the badge,
  beeps and opened files are recorded in main (`tesseraTest.recorded`), not real. Quitting goes
  the normal way; then nothing started under the root may still run, the test port must be
  free, and 8082's server must be the one there before.
  - `window.spec.ts`: the window opens on the placeholder with the saved sidebar width; the
    sidebar hides and comes back, and dragging its divider sets the width, both kept in the
    settings file; ⌘W only hides the window, and the Dock's `activate` shows it again; the
    frame is kept.
  - `terminals.spec.ts`, with This Mac as its host (the test's own zellij and web server, which
    `close` stops with the sessions): This Mac connects; a new session's terminal loads in a
    view at the terminal's place, takes typing, and runs a command; ⌘V pastes text from the
    test profile's own pasteboard, and a file on it, at the shell's prompt, is copied into the
    shell's folder, its name typed, and the paste shown finished in the corner; Paste as Paths
    types the file's own path and copies nothing; files dropped on the terminal (CDP's drag
    events, which are trusted and carry real paths) go into the folder too; the
    view hides while the detail shows something else and comes back on the same page load;
    ⌘= and ⌘ held alone, sent with `sendInputEvent`, reach `before-input-event`; quitting the
    session closes its view. ⌘ held alone is pressed again if the window loses focus to
    another app within the 450 ms, which cancels the hints, as it should: the Mac is in use
    while the tests run. Night, Day and Night again by the setting: Electron's theme source, the
    window's background, xterm.js's and zellij's first cell, and the saved setting. The app is
    launched with Playwright's `colorScheme: null`, since Playwright otherwise makes every page
    see Day.
  - `attention.spec.ts`, with This Mac and a stand-in for Claude Code (a script named
    `claude` that sends a desktop notification, OSC 9, once the test says so) in sessions no
    window shows, shared with the web client: the agent needing you is posted with its words
    and sound, badged, and shown under Waiting on you; ⌘J (clicked by id, and refused while
    nobody waits) goes to it, takes its notification back, opens its session in a terminal of
    the app's own (not turned away), and once zellij marks it seen the badge clears. A
    notification's click (`platform.notificationClicked`, as Electron's `click` calls it)
    shows the hidden window and goes to its session, and brings a minimised window out of the
    Dock. Electron's `resume` and the network coming back each check the host once, after the
    store's wait, and it stays ready.
  - `agent-tabs.spec.ts` (M5), with This Mac and the fake app-server as `codex`, first on the
    test HOME's PATH (its log shows it, not a real Codex, was asked): a Codex tab made in a
    session and shown in place of its terminal; a prompt answered and naming the tab; an
    approval approved in the bar; a slow turn stopped with Esc; the terminal back in front
    hiding the view, and the tab shown again sent whole; the viewer filling the window hiding
    the view, which keeps its tab and shows again after; the tab's line in the sidebar ("Codex
    · hello" after its chat mark, named "Codex · hello, conversation", the full words in its
    tooltip; M6 step 5), the
    session's row bringing the terminal back and the line the conversation; the app quit and
    started again on the same root (`launchApp({ again })`), the tab back under its session
    with Codex's record of its conversation. Pictures of the window, as `pictures.spec.ts`
    takes them: `conversation-approval.png` with the bar up, `conversation.png` after the stop,
    `conversation-sidebar.png` with the line shown.
  - `agy-tabs.spec.ts` (M5 step 8), the same with the fake ACP agent as `agy`: an agy tab made
    (the fake's log has the app's `initialize` and `session/new` in the folder); a prompt
    answered; a permission approved in the bar with `allow_once`; during a turn, Return not
    sending, the text staying, the composer saying why and no alert; Esc cancelling the turn; the app quit and started again,
    the fake gone with it, the session loaded with its command, and a new prompt answered;
    then started with no agy, the tab saying so with Start Again, which, once agy is back,
    loads the session, shows agy in the host's menus and takes a prompt (M6 step 2).
    In a session on screen zellij counts a new pane as seen, so its notification never comes;
    the tests use background sessions for that reason.
  - `host-menu.spec.ts`, with This Mac, the Host menu's items clicked as macOS clicks them
    (Electron's own `MenuItem.click`, which ticks a checkbox before the app hears of it): Full
    Access asks first, Esc leaves it off and unticked, Give Full Access turns it on, ticked
    and saved in state.json, and a second click turns it off without asking; an agent's
    install asks and Cancel runs nothing (skipped on a Mac where Claude Code, Codex and
    Antigravity are all on PATH, as the app keeps the PATH it was started with; CI has none);
    Edit Shell Setup Prompt opens the file it made, and Copy puts the edited prompt, filled in
    for This Mac, on the clipboard without the file's note; Reconnect connects again; Remove
    Host, from the host's ⋯ menu, asks (Cancel keeps it), then removes it and its remembered
    folders from the hosts and state.json, leaving the Host menu's "Select a session" item.
  - `sidebar-order.spec.ts`, with This Mac's remembered folders and no session: a row
    dragged above another in the window, and one dragged into Favourites, are in the
    settings (`SessionOrder`, `FavoriteSessions`), and the app started again with those
    settings shows the same. ⌘1–9 and the neighbours (⌘↑↓), the menu bar's items clicked as
    macOS clicks them, go by that order, Favourites first; so do ⌘↓ ⌘↑ pressed on the window's
    page, and ⌥⌘[ ⌥⌘] go back and forward. The favourite dragged home, above another row,
    is two intents and counts once (`favourite.remove`, no `moveSession`).
  - `quit.spec.ts`, with This Mac, checked right after the quit and before `close` stops
    zellij: the web login token the app made (its name in state.json), listed by `zellij web
    --list-tokens` while it ran, is gone; its `tessera` socket (`mac.sock` in the test HOME)
    is gone; and of the processes carrying the test's root, which while it ran included
    Electron and its helpers, only zellij's own are left.
  - `pictures.spec.ts`, with This Mac: pictures of the real window for a person to look at, in
    `test-results/pictures` until the next Playwright run clears that folder, and on CI as the
    `window-pictures` artifact, kept before `e2e:packaged`'s run clears it (not yet seen there): a session's terminal beside the sidebar,
    the palette, New Session, a question, a transfer in the corner, a Markdown file in the
    viewer, and Favourites. Each is the window's page with every shown view drawn over it at
    its bounds from its own `capturePage` (`pictures.ts`); a capture that fails or comes back
    empty is tried again, then fails the test. Nothing compares them: the terminal draws what
    zellij and the shell draw. The window must be in front, so the test shows it first (step
    0: a covered window's views don't draw).
  - `editor.spec.ts`, with This Mac and a stand-in editor named vim as `$EDITOR` in the test
    HOME's `~/.zshrc`: the app finds it on connect; with no session running, Open in Editor
    says to start one; then Open in Editor's intent (the menus' items carry it:
    `menus.test.ts`), the viewer's Edit button (its title names the editor; a folder has
    none) and `:edit notes.txt:3` each run it in a new tab of the session, in the file's
    folder, at the line, and the tab goes when it quits. While it runs, the session's terminal
    (zellij's `list-clients`) is at the editor's pane, also when the session wasn't shown
    before. The viewer's Edit uses the file's session, not the one selected. `:edit` takes a
    new file in a folder that is there, and refuses a folder or a folder that isn't. A new
    agent tab (a stand-in claude on the test HOME's PATH) for a session not shown before is
    the one its terminal shows once attached; without the wait for the terminal it is not.
  - `sidebar-menus.spec.ts`, with This Mac: a session started outside the app (the app's zellij
    and web server, `web_sharing "off"`) is turned away by zellij's web client, and its row
    shows the refused panel and the lock; the panel's Copy records the attach command and
    shows "Copied", and Open in Terminal records a `.command` file in the profile's temp folder
    that runs it; Turn On Sharing brings up its terminal. A right-click on its row keeps the
    session's menu, whose items are clicked by id (`tesseraTest.menus.click`): Add to
    Favourites, then the Session menu's item takes it out; a disabled item and Electron's own
    items can't be clicked; Quit Session ends it and its terminal goes.
  - `overlays.spec.ts`, starting with no hosts: Add Host (File menu, by id) checks This Mac for
    real and adds it, and it connects; the overlay view covers the window only while something
    is up, and has the keys, also after the window's page takes them (checked when macOS gives
    the window the keys). New Session lists
    This Mac's folders, completes with ⇥ and starts the session; the palette goes to a session,
    runs `:sidebar` through the store, and keeps a problem; Remove Host's question keeps the
    host on Esc; an alert takes Return. A transfer shows in the corner view, sized to its row
    at the layout's corner and never focused; Show in Finder is recorded, and Dismiss hides
    the view.
  - `viewer.spec.ts`, with This Mac and files in the test's HOME: Markdown renders in the
    viewer's view at the layout's place, with a picture beside it, and the file's own script
    doesn't run; a file changed on disk shows again by itself; a link in it opens code at its
    line, in the preview tab's place; a double-click on the tab keeps it and the next file
    opens beside it; a picture with its size; a PDF in Chromium's PDF viewer (its frame is
    there; what it draws isn't looked at); a folder lists folders first, a folder in it opens
    in place and keeps the tab, a file opens beside it; a right-click on a row keeps the
    path's menu, and Copy Path is recorded. A file it doesn't show says so, and the note's
    Open on This Mac is recorded, the view staying on the note; an HTML page's script asking
    for the same on a click is refused. An HTML page runs and gets its stylesheet and a
    file beside it, but not a file outside its folder, a hidden one, a link out of the folder,
    or a picture through a kept Markdown tab in the background (an image needs no CORS, so it
    would load if served), and its script's `location =` goes nowhere. Fill Window, clicked,
    hides the terminal's view at its old bounds and puts the viewer's over the window; Esc
    (sent with `sendInputEvent`) brings both back, and the keys go to the terminal when the
    window has them. Hide, Show Viewer from the menu, and Close All, which unloads the page.
  - `mac-files.spec.ts`, with This Mac and a session in the test's HOME: the app answers a
    terminal page's preview requests for text around a line, a folder, a file that may hold
    secrets, a picture and a PDF that QuickLook drew (they load in zellij's page, a big
    picture at 720 pixels and a 2×3 one as it is), and bytes that aren't a picture; resting the pointer on `notes.txt:42` and on `pic.png` on screen
    shows their cards. Copy “name” puts a picture and a folder on the test's pasteboard as
    Finder's Copy does; Open on This Mac and Show in Finder are recorded. Copy as Plain Text
    puts a text file's text on the recorded clipboard, and says a picture isn't text.
  - `usage.spec.ts`, with no host: an item of the + menu (`context`), the sidebar's button
    (`mouse`), View ▸ Show Sidebar (`menu`), ⌘= (`key`), `:sidebar` in the palette (`palette`)
    and a notification clicked (`notification`) each count as themselves, and nothing else
    does; `usage.json` in the support folder has them a little after, and the last one, made
    just before quitting, at quit.
- **The terminal page** (`terminal-page.spec.ts`). The built terminal preload in zellij's real
  page, against a throwaway zellij (`throwaway-zellij.ts`: its own socket folder, web server and
  free port). It checks:
  - the bridge gives the terminal the look's font, colours and size, and View ▸ Bigger /
    Smaller's steps;
  - diagnostics report the sockets and the cell size;
  - a path on screen is listed for Open File, and a Shift-click opens it through main;
  - an OSC 8 link to a file is listed as its URI, and a Shift-click on its label opens the
    file (zellij 0.46.1 passes OSC 8 on to its web client);
  - copies and `window.open` go to main; the page can't read the clipboard;
  - Shift+Enter reaches a program that asks for the kitty keyboard protocol as `ESC[13;2u`;
  - the shims log no errors. zellij's client logs one of its own as it starts, with no preload
    too ("Still in CONNECTING state"); that one is left out.
- **The key input** (`key-input.spec.ts`), in the same page, against a throwaway zellij with
  the app's config. A program in a pane (`terminal-page/reader.py`) asks for a mode and writes
  down every byte it reads. It checks:
  - each key in a table reaches a program as it asked: one that asked for nothing, one that
    asked for the kitty keyboard protocol, one in application cursor mode (below);
  - typed text and an input method's text (Chromium's own, through CDP) arrive once, and what
    is being composed not at all; Esc while composing is the input method's;
  - Chromium is told where the cursor is as it moves, with nothing composed (what the
    preload's world gives its EditContext, read through CDP: `edit-bounds.ts`); the app's
    own page has the same check after a click in the other pane (`hold-view.spec.ts`);
  - text committed ahead of its key, while another key is down (what Squirrel does, and what
    0.2 lost), arrives once;
  - a paste is bracketed when the program asked;
  - focus stays with the key input, and xterm.js's cursor follows it.

What zellij 0.46.1's web server writes a program for what the key input sends (checked with
the reader; a kitty program gets the CSI u forms as sent):

| Sent | Legacy program | Application cursor mode |
|---|---|---|
| `CSI 27 u` (Esc) | `ESC` | |
| `CSI 99;5 u` (Ctrl+C) | `^C` | |
| `CSI 91;5 u` (Ctrl+[) | `ESC` | |
| `CSI 97;6 u` (Ctrl+Shift+A) | `^A` | |
| `CSI 13;2 u` (Shift+Enter) | `CR` | |
| `CSI 9;2 u` (Shift+Tab) | `CSI Z` | |
| `CSI 127;3 u` (⌥⌫) | `ESC DEL` | |
| `CSI A`, `CSI H` | as sent | `SS3 A`, `SS3 H` |
| `ESC b` (⌥←), `ESC >` (⌥⇧.) | as sent; a kitty program gets `CSI 98;3 u`, `CSI 62;3 u` | |

Two that don't work, and so aren't sent: a lone `ESC` (dropped, and the key after it read
wrong), and `CSI 46;4 u` for ⌥⇧. (a legacy program gets `ESC .`). With zellij's default
config, not the app's, zellij keeps ⌥ and the arrows for moving between panes.

Also checked once, by hand: node-pty spawns a pty of a given size under both the system Node (26)
and Electron's (24). Its npm tarball drops `spawn-helper`'s exec bit, which
`scripts/postinstall.mjs` puts back.

## Spikes (M0)

Run on 2026-11-28 with zellij 0.46.1 and Electron 45. Each spike runs on its own and doesn't
touch the user's sessions or web server.

### Spike A: a zellij of its own

`sh test/spikes/zellij-isolation.sh`: 0 failures. It uses two socket folders of its own and
ports 8191 and 8192. Results:

- **Passed: web servers.** Two web servers run side by side, one per socket folder.
  - `web --stop` stops the servers whose sockets are in `$ZELLIJ_SOCKET_DIR`, whatever port the
    config names.
  - The user's server on 8082 stayed online throughout.
- **Passed: sessions.** A live session is listed only in its own socket folder.
  - `zellij action` with another folder's session name can't reach that session.
  - With no session named, `zellij action` acts on the folder's only session. So the app names
    the session every time, and the dev profile's own folder keeps it away from the user's.
- **Changed: ended sessions are shared.** zellij keeps them in its cache folder, and every socket
  folder shares it.
  - A fresh folder lists other folders' ended sessions, by id.
  - Deleting an ended session in its own folder removes it everywhere.
  - So the dev profile's zellij has a home of its own, and with it a cache (ARCHITECTURE.md,
    Profiles). The first plan, listing only the ended sessions dev started, was never built:
    the dev app showed the user's ended sessions by id.
- **Changed: login tokens are shared.** A token made in one folder is listed by the user's
  zellij. zellij 0.46.1 picks token names itself. So the dev profile revokes only the tokens it
  made, by name.
- **Passed: the user's session list** is the same at the end as at the start.
- **Changed, found later: `web --stop` needs a short socket folder.** It prints "Stopped web
  server." and does nothing when `$ZELLIJ_SOCKET_DIR/contract_version_1/web_server_bus` is
  longer than 98 bytes: the server keeps running and keeps its port, so a new one can't start
  ("Address already in use"). Measured on this Mac: 95–98 bytes stop it, 99 and 103–104 don't,
  under `/var` and `/private/var` alike.
  - Spike A's and Spike B's folders were short enough, so their stops worked.
  - zellij's own folder (`$TMPDIR/zellij-501`) gives 93 bytes, so 0.2 is unaffected.
  - The e2e tests' zellij (`test/e2e/throwaway-zellij.ts`) uses `/tmp/zmE.*`, and checks that
    the port is free after the stop.

### Spike B: zellij's page in Electron

`SPIKE_LONG=1 npx playwright test -c test/spikes/playwright.config.ts`. It takes about 11
minutes; without `SPIKE_LONG` it skips the 10-minute wait. The window holds three sessions in
`WebContentsView`s, each with the terminal preload, all on a dev web server on port 8193.
Results:

- **Passed: the login cookie.** It is set with `cookies.set` in the host's partition, and the
  page signs in with it.
- **Passed: the shims run before zellij's `app.js`.**
  - `executeInMainWorld` runs while the page is still loading, with no scripts in it yet.
  - The `window.term` setter and `WebSocket` are wrapped, and the arguments arrive.
  - zellij's CSP blocks a `<script>` tag, as expected, and doesn't stop the shims.
- **Passed: the reply handler.** A handler with a reply answers through main.
- **Passed after a fix: the sessions take the web client.** A session started without the app's
  config (`web_sharing "on"`) refuses the web client. The page then loads again every 2.5 s or
  so, and its console shows only `0` (zellij's LogError, printed by index).
  - The first runs started the spike's sessions that way.
  - Their 10-minute check passed falsely: it counted recent messages, and each reload brings
    fresh ones.
  - Now the sessions start with the config, as the app starts them. The check also requires the
    same page load throughout (`performance.timeOrigin`), no main-frame requests, and open
    sockets.
- **Passed: a session asked for by name** is started by the web server in its own socket folder,
  not the user's.
- **Passed: reloads are caught.** A reload the page starts itself goes through
  `webRequest.onBeforeRequest`, and the callback can wait (300 ms in the test) before allowing
  it.
  - After the web server restarts, zellij's own reloads of every view are caught too, and every
    view receives again.
- **Passed: a picture of the window.** Each view's `capturePage` is drawn at its bounds over the
  window's own page.
- **Passed: Playwright lists every view as a page,** so tests can read and drive each one.
- **Changed: keys from Playwright.** `page.keyboard` (CDP) reaches the page, but not
  `before-input-event` and not the menu.
  - So tests click menu items by id and call the key handlers directly.
  - Real keys are checked by hand: ⌘ shortcuts, ⌃⇥, and whether ⌘ held alone fires
    `before-input-event` ("Not yet checked by hand").
- **Partly: the overlay view.** It takes typed keys. Whether focus goes back to the terminal
  after it closes couldn't be seen: a window Playwright starts isn't focused, so `isFocused()`
  is false for every view. This is checked in M3.
- **Passed: a hidden view stays connected for 10 minutes.** Over the whole wait it kept the same
  page load, its sockets stayed open, and there were no main-frame requests.
  - Output kept arriving while hidden: a `date` every 5 s gave 229 messages over the 10 minutes,
    the last one at most 5 s before each look.
  - The page reports `visibilityState` `visible` while hidden, because of
    `backgroundThrottling: false`.
- **Passed: a view created hidden** gets its full size (100×37 at 700×528) before it is shown,
  and receives output hidden, shown and hidden again.
- **Changed: typing into a session with no client attached.** `zellij action write-chars`
  without `--pane-id` is dropped when no client is attached, so the spike's output didn't
  arrive at first. With `--pane-id terminal_0` it works. M2's code that types into a session
  names the pane.
- **Passed: the installed font, by name.** Chromium in Electron finds "JetBrainsMono Nerd Font
  Mono" in `~/Library/Fonts`, unlike WebKit, so 1.0 names it in the look and drops 0.2's
  `zmfont` handler. `test/spikes/electron/font-check.mjs` checks it (run with `npx electron`):
  - 10 characters at 13 px are 78.00 px wide, JetBrains Mono's 0.6 em each; Menlo gives 78.27.
  - Its icons are drawn from the font: U+F07C (folder) and U+E0B0 (powerline) have ink, and
    differ from what an unknown font falls back to.
  - The spike's window picture showed icons as boxes only because the spike's sessions used
    zellij's default font; the bridge shim sets the font.

## Checks before M2 (step 0)

Run on 2026-11-29 with zellij 0.46.1, on this Mac and in Docker (OrbStack, aarch64). Each
result changed the M2 plan where it says so.

- **Changed: `zellij action send-keys` doesn't know the kitty keyboard protocol.** Checked with
  `reader.py`. It writes what a legacy program expects, and follows application cursor mode
  (`SS3 A` for Up), but a program that asked for the kitty protocol gets the legacy bytes too:
  Shift+Enter arrives as Enter, Esc as a lone `ESC`. So `tessera keys` goes through send-keys
  and its help says so (BACKLOG.md).
- **Changed: `zellij subscribe` follows rendering.** It sends a pane's screen only while a
  client is attached; with none it sent nothing after the first screen. It isn't counted in
  `list-clients`, needs no tty, and exits 0 after a `pane_closed` event. A client kept attached
  just to make it render would be one more client for zellij to switch tabs in. So `tessera
  watch` and `wait --quiet` / `--match` poll `dump-screen` every 0.5 s instead, which works the
  same with no client.
- **Passed: a temp HOME keeps a test's zellij apart.** zellij's cache folder and its data
  folder, where `tokens.db` lives, move with HOME; a web server, `--create-token` and the login
  work under it. `npm run test:host` gives every command a HOME under `/tmp/zmT.*`.
- **Passed: the Docker hosts.** `test/hosts` has two images, Debian (dash, GNU tar) and Alpine
  (busybox), each with sshd and a user who isn't root. They run zellij 0.46.1's aarch64 musl
  build, whose SHA-256 is in `test/hosts/zellij.sha256`, put in `test/hosts/.cache/x/` before
  building. `npm run check:hosts` builds them.
  - The musl build has the web server.
  - Through a master, `-O forward -R` to a unix socket works, and `-O cancel` ends it (the
    next request gets curl's exit 7).
  - With `ForwardAgent=no` and a forward, a pane has no ssh agent.
- **Changed: a host can refuse forwarding, and ssh doesn't say so.** Alpine's own
  `sshd_config` has `AllowTcpForwarding no`, and real hosts may too. Then `-O forward -L`
  still exits 0. The refusal is only in the master's stderr ("administratively prohibited:
  open failed"), and the first request through the tunnel fails (curl exit 56). So the connect
  flow reads the master's stderr for it and says what to change on the host. The test images
  turn forwarding on.
- **Socket paths** (`test/core/socket-paths.test.ts`). `src/core/socket-paths.ts` lists the
  sockets each profile uses on this Mac and their limits: 103 bytes for a unix socket, 86 for
  the ssh master's (OpenSSH binds 17 bytes past it first), 98 for `web_server_bus`. Every
  profile fits, with a 48-byte `$TMPDIR` and a long user name. Test roots are under
  `/tmp/zmT.*`: under `os.tmpdir()`, `web_server_bus` would be 99 bytes.
- **Found in steps 2 and 3: a refused session runs anyway, over a connection of its own.**
  With `MaxSessions 4`, the fifth session through a master prints "mux_client_request_session:
  session request failed: Session open refused by peer", and then ssh logs in again by itself
  and runs the command there, so it exits with the command's own status. 0.2 never knew: on a
  host that asks for more than a key, that login fails as if the host were down. Every run on
  the master now has `ProxyCommand=/usr/bin/false`, so it can't connect by itself: a refused
  session fails with nothing run, which `run` reads from stderr (ARCHITECTURE.md).
- **Found in step 4, zellij 0.46.1:**
  - `mark-pane-seen` takes a pane that needs you back to idle; its attention's `seen` stays
    false.
  - An action sent the moment a session is created (`new-pane` right after `attach
    --create-background`) is dropped; a second later it works (BACKLOG.md).
  - A session killed before zellij saved it isn't listed as ended: it is gone.
  - The OSC 7501 forms tried (`state=working;app=claude`, `working`, JSON) changed nothing in
    `list-panes`; the tests use a notification instead. Found in M7 step 7, in zellij's source
    and Codex's: the pairs are joined by `:`, not `;` (`state=working:app=codex`), with `msg`
    and `title` in base64 (ARCHITECTURE.md, hold).
  - `zellij web --stop` once left the server answering for 5 s on This Mac, in the test
    profile's socket folder. The test stops it again when that happens. `ensureWebServer`
    stops a web server that isn't the app's the same way (BACKLOG.md).
- **Found in step 5, two of 0.2's scripts fail on busybox (Alpine):**
  - busybox's `realpath` takes `--` for a file name: it prints the path and fails, and the
    fallback printed it again, so no file was ever inside an HTML page's folder there. The
    script no longer passes `--`.
  - busybox's `mktemp` wants six X's; the temporary paste folder's template had four, so pastes
    into an agent failed there. Both are `fixedIn10` in the oracle; 0.2 still has them.
- **Found in step 9, zellij 0.46.1's `dump-screen --path`:** for a pane that isn't there it
  writes no file and exits 0; for an empty screen it writes an empty file (3 bytes with
  `--ansi`). The watch loop first took an empty screen for a closed pane. With `--ansi`, a
  colour is followed by resets of other styles before the text.
- **Found in step 9: a watch loop over ssh outlived its watch.** With no tty, a remote command
  isn't told when the ssh client goes; it learns only when a write fails, and on a still screen
  the loop wrote nothing. It now writes a line each round (`ZMT`), and the Debian suite checks
  that no loop is left.
- **node-pty under Vitest:** the hidden client's tests load it (step 4). Electron's main process
  gets a check with the app in M3.

## Checks before M3 (step 0)

Run on 2026-12-02 with Electron 45, in a bare window (`test/spikes/m3/main.mjs`), driven with
computer-use in the background: real key presses and clicks, the menu bar through
accessibility.
- **Passed: the traffic lights.** With `titleBarStyle: 'hidden'` they sit at 8–70 × 8–24,
  centred in a 32 pt strip, as in 0.2. No `trafficLightPosition` is needed.
- **Passed: a double-click on a `-webkit-app-region: drag` strip zooms the window,** which is
  what an unset AppleActionOnDoubleClick means. The "Minimize" and "None" settings aren't
  checked: they are a setting of the whole Mac.
- **Passed: ⌘K reaches the menu** with a terminal view focused, and ⌃⇥ reaches that view's
  `before-input-event`. The background tools can't send ⌘= or ⌘ held alone; those stay below.
- **Changed: focus when the window becomes key.** An overlay takes Esc and gives focus back to
  the terminal view when it closes. But when the window becomes key again (shown after ⌘W, or
  the app activated), focus goes to the window's own page, not to the view that had it. So
  main keeps which view should have focus and gives it back on the window's `focus` event.
- **Passed: ⌘W can only hide the window.** The views keep running while it is hidden and draw
  again when it is shown.
- **Changed: notifications.** Electron 45 has `id`, `Notification.remove` and `getHistory()`,
  but the unsigned dev build is refused: `failed` with "UNErrorDomain error 1" (not allowed).
  The app logs it and carries on (the badge, Waiting on you and ⌘J still work). Notifications
  on screen wait for the signed build (M4). `dock.setBadge` works.
- **Passed: PDFs.** A `zmfile:` URL served with `protocol.handle` in the viewer's partition
  (`plugins: true`; the scheme registered as standard, secure, fetch and stream) opens in
  Chromium's PDF viewer. Its toolbar has its own Download and Print.
- **Found: a window behind other windows doesn't draw.** A view shown or added while the window
  is covered stays blank, and `capturePage` fails ("Current display surface not available"),
  until the window is uncovered. Turning off `MacWebContentsOcclusion` doesn't change it. That
  is fine for people, who look at what is in front. Pictures in tests need the window in front
  (Playwright shows it), and the background tools see a stale picture of a covered window.
  Once, after the Mac had slept overnight, a window's views stayed blank; not seen again.
- **Found: starting Electron takes focus.** `npx electron` activates it, even with
  `showInactive`, and keys typed elsewhere then land in its window. `open -g -n -a
  Electron.app --env …` starts it in the background. The checks by hand on the dev app start it
  this way.

## Checks before M5 (step 0)

Run on 2026-12-03 with Codex 0.136.0-alpha.2 (the `codex` in Codex.app): `codex app-server`
over stdio, in a `CODEX_HOME` of its own, with a stand-in model (`test/support/fake-responses.mjs`,
a Responses endpoint on 127.0.0.1 named as a provider in that `config.toml`). Driven by
`test/spikes/m5/run.sh`; the messages are in `test/fixtures/codex/` (this Mac's paths, name and
ids replaced). Nothing was written to `~/.codex`.
- **Passed: no login.** With `requires_openai_auth = false` and `cli_auth_credentials_store =
  "file"`, `initialize`, `thread/start` and turns run; each turn warns that the model's
  metadata isn't known. The thread says `source: "vscode"`.
- **Passed: a turn.** `turn/start` answers with the turn (`inProgress`), then `turn/started`,
  the user's message as `item/started` and `item/completed`, the agent's message started,
  `item/agentMessage/delta`s, completed with the whole text, and `turn/completed`.
  `thread/status/changed` goes `active`, then `idle`.
- **Passed: approvals.** Codex runs commands through `exec_command` (`/bin/zsh -lc '…'`, the
  user's shell). With `approvalPolicy: "untrusted"`, a command is a server request
  `item/commandExecution/requestApproval` (ids from 0) after its `item/started`, and the thread's
  `activeFlags` has `waitingOnApproval`. `availableDecisions` lists `accept`, accept with a
  policy amendment, and `cancel`; `decline` isn't listed but is taken (the command fails as
  "rejected by user", and the turn goes on). Each answer is followed by `serverRequest/resolved`.
- **Found: `turn/start` while a turn runs joins it.** The answer names a new turn, but the input
  becomes part of the running one. The app waits for a turn to end, or steers.
- **Passed: interrupt.** `turn/interrupt` answers `{}`, then the turn completes as `interrupted`.
- **Found: a process killed mid-turn.** Started again, `thread/resume` (which returns the turns)
  has the cut-off turn as `interrupted`, with the user's message only: the text streamed so far
  is gone. Killed while an approval waited: the same, the approval isn't asked again, and the
  command didn't run.
- **Found: `thread/resume` doesn't keep the policy.** A thread resumed without `approvalPolicy`
  ran under the config's default. The app gives the same settings on every resume.
- **Found: a resumed thread is its messages.** `thread/resume` and `thread/read`
  (`includeTurns`, `itemsView: "full"`) return the user's and the agent's messages, not the
  commands. Commands seen live stay in the app while it runs; after a restart a tab shows the
  messages.

## The holder prototype (M7 step 4)

Run on 2026-12-03 with tmux 3.6b, Electron 45 and xterm.js 5.5.0 (zellij 0.46.1's web server's
copy, fetched at run time: no download). Driven by `test/spikes/m7/holders.spec.ts`; the numbers
are in `test/spikes/m7/.results/report.json`, which the run writes and git ignores. Since step
5 the spike runs its tmux half only: hold moved to `hold/` and is checked there (below, "hold").
- **What ran.** An Electron window with one xterm.js, fed by a holder:
  - **tmux:** tmux's control mode (`test/spikes/m7/tmuxcc.mjs`), on This Mac with its own socket
    and config.
  - **hold:** a holder of Tessera's own (then `test/spikes/m7/hold`, Go, standard library only, one
    static binary of about 4 MB per platform, 3 MB stripped). It keeps a program's last 4 MB of
    output and replays them into a fresh xterm.js. It ran on This Mac, and over ssh on the
    Alpine test host, where sessions started through ssh outlived that ssh connection.
- **How it was checked.**
  - "A", the app, quits and starts again, loses its connection, and is resized.
  - "R", an observer attached all along, is what A should show: text, cursor, size, which
    screen, and each row's colours and styles. For tmux, `capture-pane` was compared as well.
  - After each reattach A was compared twice: as the replay or restore alone left it, before
    anything else was written, and again once the program had drawn.
  - Stand-ins (`test/spikes/m7/standin`, Go) use the terminal the way the agents do:
    - Claude Code's way: a frame redrawn in place, with synchronized output, bracketed paste,
      focus and an OSC 11 query;
    - Codex's way: a cursor-position query, then a viewport drawn by position, with history put
      above it through a scroll region;
    - a 20,000-line build log, a progress line written in small pieces, and a full-screen
      program.
  - nvim ran with `--clean` in the spike's own HOME, on This Mac only (the test hosts have no
    nvim).
  - A and R are both xterm.js, so with hold "the same" means the replay draws what the live
    output drew. That the replay holds the program's bytes is a Go test's
    (`TestDetachAndReplay`).
- **Passed, both: a reattach shows what stayed attached.** A matched R after a quit, a dropped
  connection and a resize, and already as the replay or restore alone left it:
  - the log, with its last 300 lines of history;
  - both agents' screens, and the Codex-style history above its viewport (tmux keeps lines a
    region from the top row pushes off);
  - the progress line;
  - nvim's text, alternate screen, cursor keys, keypad and mouse; a click moved its cursor
    before and after.

  With hold, also nvim's colours, bracketed paste and focus reporting, the history's length,
  and everything after a resize; over ssh too, for what ran there.
- **Found, tmux: two emulators.** tmux keeps its own screen, and on some things it doesn't
  agree with xterm.js:
  - Growing the pane, the two pull different rows back out of history. After a reattach, A
    shows tmux's version.
  - `clear`'s CSI 3 J empties xterm.js's scrollback but not tmux's history, so after a
    reattach it comes back (here 13 rows more history than R had).
  - Shrinking the pane, tmux rewrapped a line with five wide characters 5 columns sooner. The
    restore reads lines joined (`capture-pane -J`) and lets xterm.js wrap them, so A still
    matched R. Where the two wrap a line into a different number of rows, the cursor could
    come back on the wrong row.
  - The background nvim paints (an RGB colour) didn't come back from `capture-pane -e`: A had
    the default background where R had nvim's. Not looked into further.
  - A cursor waiting at the right edge to wrap (`cursor_x` equal to the width) isn't put back.

  With hold there is one emulator, and nothing differed.
- **Found, tmux: queries are answered twice.** tmux answers a program's queries (DA1, DSR,
  OSC 11, XTVERSION) and also sends them on in `%output`. Unless the page's xterm.js swallows
  them (parser handlers in `page.js`), the program gets both answers.
- **Found, tmux: colours.** tmux answers OSC 11 as black (`rgb:0000/0000/0000`) until the client
  tells it the pane's colours with `refresh-client -r '%0:…'`; then the program got the page's.
  Day and Night would tell it at each change.
- **Found, tmux: modes it doesn't report.** No format says whether bracketed paste or focus
  reporting is on, so after a reattach A had both off while nvim had them on:
  - pastes go through `set-buffer` and `paste-buffer -p`, which bracket them as the program
    asked;
  - no way was found to send focus in and out from a control client.
- **Found, tmux: reading a pane at one instant.** A line of commands (`list-panes ;
  capture-pane …`) runs with no output between them. Each command answers in a block of its
  own, and the line stops at the first error.
- **Found, both: emoji width.** xterm.js 5.5's default is Unicode 6, so 🙂 takes one column;
  tmux, like the programs, gives it two. The unicode11 addon (not in zellij's copy) is needed
  either way. 世, ✻, ⏺ and é agreed.
- **Found, hold: no screen while nobody is attached.** A program that asks where the cursor is
  while no app is attached gets no answer: the Codex-style stand-in waited its full 2 s and
  placed its viewport blind. hold answers only DA1 and DSR 5 itself. With tmux the same start
  was answered at once.
- **Found, hold: past the budget.** In a session keeping 256 KB, a full-screen program whose
  start had been cut came back through its forced redraw (two resizes 30 ms apart) and then
  matched. Once it quit, the main screen under it was gone (only the prompt), where R still had
  the log. tmux keeps the screen, so it has no such cut.
- **Found, hold, by the review (fixed in step 5: "hold", below):**
  - A program that exits while no app is attached takes its last output and exit status with
    it: hold ends when the program does.
  - A connection that died without closing still counts as the app attached, so hold stops
    answering DA1 and DSR 5 itself. Step 5 needs a keepalive.
  - The forced redraw gives the program 30 ms to answer the first resize; a slower one may
    draw at the wrong size first.
  - Input is written to the program from the connection's reader, so a program that stops
    reading stalls that connection.
  - The modes put back at the start of a cut replay leave out soft reset, insert mode, C1
    controls and character sets (line drawing).
- **Numbers on This Mac** (each relaunch includes starting Electron):

  | | tmux | hold |
  |---|---|---|
  | The 20,000-line log on screen | 1.9 s | 0.4 s |
  | Reattach, the screen drawn | 105–140 ms, of which capturing 1.5 MB 71–76 ms | 48–118 ms, replaying 1.4–1.8 MB |
  | Relaunch to connected | 0.72–0.77 s | 0.39–0.70 s |

  Over ssh to the Alpine host, hold's replays of 1.4–1.8 MB were drawn in 100–161 ms, and the
  log was on screen in 0.4 s.

## hold (M7 step 5)

`hold/hold_test.go` builds hold and drives real servers, with `/bin/sh` on real PTYs, in a
folder of its own under `/tmp` (`npm run check:hold`, part of `npm run check`: gofmt, `go vet`
for macOS and Linux, `go test`). The sockets' folder there has a path longer than a socket's
may be. Run on 2026-12-03 with Go 1.26.3: on This Mac; as a Linux arm64 test binary
(`GOOS=linux GOARCH=arm64 go test -c`, with a `hold` built beside it) in the
`tessera-test-alpine:0.46.1` and `tessera-test-debian:0.46.1` images with `docker run --rm`
(busybox's sh and dash); and once on This Mac against a hold built with the race detector,
which reported nothing. Since step 6, commit 2, that Linux run is a test of `check:hosts`
(`test/hosts/hold-go.test.ts`: built for the machine's own architecture, read-only in the
container), so CI's Linux job runs it; it is where `F`'s `/proc` side is checked.
Since M7 step 7, `hold/attention_test.go` has what panes' programs say of themselves: OSC
7501 read as zellij reads it (`TestStatusReports`), titles, notices and the bell in `S`,
`n` and `s`, `m`, the 200 ms, an OSC over 4 KB, the reports dropped when the shell takes the
terminal back (`set -m`) or the program ends, and `OSC 7501 ; ?` answered with BEL or ST.

What the prototype found, and where it stands:

| Found in step 4 | Now | Checked by |
|---|---|---|
| A program that exits while no app is attached takes its output and status with it | Fixed: an ended pane stays until a driver has seen it | `TestExitWhileAway` (listed as ended with its status; replayed to an observer, then a driver; gone only after the driver's `k`), `TestExit` |
| A connection that died without closing still counts as attached | Fixed: pings every 10 s; dropped 20 s after a ping was written with no frame back, or after 20 s of taking nothing. **Left:** what sits beyond hold's socket (ssh, TCP) has to arrive within the 20 s, so on a link of tens of KB/s a live client can still be dropped (reasoned, not measured) | `TestKeepalive` (at 500 ms: the client that reads but never answers is dropped and its pane has no driver; the one that answers stays), `TestKeepaliveSlowReplay` (1.5 MB replayed at 400 KB/s with 300 ms pings: not dropped) |
| Input written from the connection's reader | Fixed: a queue and a writer per pane; refused when full | `TestStalledProgram` (a program in raw mode that never reads: 4 MB of input is refused as full, and the same connection still sets the layout, opens a pane and types in it) |
| The forced redraw's 30 ms | Fixed: the size goes back when the program has drawn, no sooner than 50 ms and no later than 500 ms. **Left:** a program that prints all the time gets its size back at 50 ms whether or not it has handled the first SIGWINCH; it gets both signals, but one that redraws only when the size it reads has changed may not redraw | `TestForcedRedraw` (also with a program that takes 0.15 s to answer a resize: it sees both sizes), `TestForcedRedrawWhilePrinting` (a program printing every 20 ms sees the first size: in one of three tries, since a busy machine can make the trap slower than 50 ms) |
| A cut replay leaves out soft reset, insert mode, C1 controls and character sets | Fixed. A cut also never lands inside a character that ended an escape sequence, nor inside a sequence longer than the budget | `TestParser`, `TestCutReplayModes` (a cut inside a C1 OSC; the prefix after a soft reset), `TestSequenceLongerThanBudget`, `TestAttachInsideLongSequence` (a client attaching while such a sequence arrives gets nothing of it) |
| No answer while nobody is attached, but for DA1 and DSR 5 | The colours too (OSC 10, 11, 12), once a driver has given them. DSR 6 still not: BACKLOG.md | `TestQueries` (a colour that isn't one is not taken; with a driver attached hold stays silent) |
| Past the budget, the main screen under a full-screen program is lost | As it was: a budget, not a screen | |
| Emoji width | The app's, with the unicode11 addon (commit 4) | |

New in step 5, each with its test: panes opened and closed, with their ids in the frames and
`TESSERA_SESSION` and `TESSERA_PANE` (`TestPanes`, `TestInputAndOutput`); one driver per pane
(`TestDrivers`), and what an observer is refused (`TestObserver`); the layout's revisions
(`TestLayout`); `hold list`, which removes a stale socket and nothing else (`TestList`), and
with two servers that never answer takes one wait of 5 s, not two, and lists both as not
answering beside the session that does (`TestListSilent`);
`hold link` with two sessions on two channels, detaching, a session that isn't there and one
that ends (`TestLink`); kill (`TestKill`), and a pane asked for while a kill runs
(`TestKillWhileOpening`); a second `new` under a live name, and on a dead
server's socket (`TestNewOnALiveSocket`). The prototype's own cases are kept
(`TestDetachAndReplay`, `TestTrim`, `TestResize`).

Found by the review of step 5's commit 2, and fixed with a test each: sixteen `hold new` at
once for a name whose socket is stale, of which one starts (`TestConcurrentNew`, which also
has `-b` out of range refused); budgets and sizes out of range refused or not taken
(`TestPanes`, `TestResize`); a drag's sizes kept as one step (`TestResize`); a frame too long
closing the connection (`TestLongFrame`); the link answering a detach of a channel that isn't
attached (`TestLink`). Fixed without a test of their own: a pane's program started outside
the server's lock; the link dialling outside its lock; `hold kill` waiting 15 s rather than
5; the listener closed first when a session ends. A run that is killed leaves its folder
(`/tmp/hd.*`) and perhaps a server; one that ends, however it ends, removes both.

`scripts/hold.sh` was run twice here, and once from a copy outside git at another path: the
same four binaries each time (the manifest's sha256s). With a source file that doesn't
compile it failed and left the last build in `out/hold`. shellcheck passes on it
(`check:hosts` has it in its list).

**In the app (step 5, commit 3), with the switch on.** The suites that switch hold on need
`scripts/hold.sh` run first, and say so when `out/hold` isn't there.
- **Vitest** (`test/core/hold.test.ts`, `holder.test.ts`): the switch (dev and test only, the
  standard profile never, another value refused); the binary for each `uname -sm`; the
  manifest; when the binary is written; the scripts under `sh -n` and `dash -n`; and the
  install script run under sh and dash against a stand-in for the binary (written and
  executable, cut short, another build than said, something that doesn't run, a new build
  replacing the old in one step, a folder that can't be made, and ended by SIGHUP, SIGINT
  and SIGTERM while the bytes come: the file under its own name is gone and the status is 1).
  - `hold list` parsed: sessions, lines that are none, a server that didn't answer as its
    socket, and `holdListAfter` keeping that socket's session and no other.
  - A check's end (`holdAnswered`, `afterHoldAsked`, `afterHoldWrite`, `withoutWrite`): a
    refused session, a timeout and a lost connection are not reached, for the question and
    for the write; a write turned down is remembered, one not reached isn't.
  - `mergeLists`: a name kept with the holder that had it, list after list; a name twice in
    one holder's list is its running one whatever the list before says; a start refused for
    a listed name. `MergedSessions` with the lists arriving one holder at a time: zellij
    first with an ended name hold runs (hold's, and it stays hold's), zellij polling several
    times before hold answers, both running, a connection made again, a host closed; and
    the app started again with both running a name, which is the preferred holder's in
    whatever order they list. `restoreOnListed` deciding nothing on a list that isn't whole.
- **`HoldHolder` against a stand-in host** (`test/host/hold-holder.test.ts`, with a poll of
  15 ms): a check that times out, loses the connection or is refused a session leaves the
  state unknown, says so once, is made again at each poll, and a start is refused meanwhile
  with nothing run; a connection made again keeps the list while the check is out; a list
  not reached keeps the list and the poll; no build for the system is unusable, told once,
  with nothing asked; a write turned down is made once however often the host connects
  (with and without an older hold to keep), and one that wasn't reached is made again;
  `hold new` ending with 0 is a start whatever the list after it does; a silent server
  keeps its session. Three timeouts in a row of the check, or of the list, make hold
  unusable, said once, with nothing more asked and the last list kept (a kill that works
  takes its row); an answer between them starts the count again; a write that timed out
  isn't sent again.
- **The store with a stand-in host** (`test/app/store.test.ts`, `StoreOptions.host`): with
  only zellij's list in, the session last looked at isn't decided and an agent tab of a hold
  session stays; the whole list shows the session again, or decides it has gone; one holder's
  first list is the whole list.
- **This Mac** (`test/thismac/hold.test.ts`, in the test profile's HOME): the host is ready
  with no step of the connect being hold's, then the check writes `bin/hold`, which says
  the app's build; a session starts in hold, in its folder, and
  zellij doesn't list it; what isn't there yet says so (a write now goes through); a second start is refused, and so is
  one for a name zellij got since the last poll; the host stopped and a new `Host` made (the
  app quit and came back) lists the session, same server, and writes nothing (the file's
  inode and time unchanged, one line in the log); the poll sees a session end by itself; a
  kill ends the server and its program; a stand-in saying another build is replaced on the
  next connect; and an app with no hold to give still connects, logs why, and starts its
  sessions in zellij.
- **Docker** (`test/hosts/hold.test.ts`, Debian with dash and Alpine with busybox, over ssh):
  the Linux binary arrives whole and says the app's build; the scripts parse under each
  host's own `sh`; a session starts in its folder; with the app's ssh connection closed the
  server and its program run on, and a new connection lists the session and writes nothing;
  a kill over ssh ends both. shellcheck has hold's five scripts for both profiles.
- **The link and writing to a pane (commit 4a).**
  - Vitest: `hold-frames.test.ts` (every frame the app writes, byte for byte; frames read one
    byte at a time and split inside the header, the length and the channel; a frame over the
    limit stops the reader with why; what hold says, parsed, and what can't be parsed);
    `hold-link.test.ts` (ready only on the app's protocol; the hello on each channel; pings
    answered on their channel and passed to nobody; a channel closed by the link, and its
    number never used again; a link gone; an over-long frame); `pane-feed.test.ts` (the
    events in order; input held back during a replay and after the end; a pane taken back on
    input; resizes by the driver only, and the one made during a replay sent at its end; the
    link lost and back; a channel closed three times; an end seen); `pane-bytes.test.ts` (key
    names to bytes, application cursor keys, what can't be written; a paste, with the end
    mark inside it taken out); `ssh.test.ts` (the link's session in the budget).
  - `test/host/hold-panes.test.ts`: `HoldHolder` against a link and sessions kept in memory
    (`test/support/sim-hold.ts`, which answers as hold does as far as the verbs go): the link
    started when hold is ready, started again when it ends, not started on another protocol;
    a terminal's events; each verb with and without a terminal showing the pane; a write
    refused (no pane, an ended pane, a program not reading, a session gone, no link);
    `newTab`; the colours at each hello and on Day and Night. After the review: a link that
    says nothing ended after 15 s and started again; `send`'s Return 0.2 s after the paste,
    by the wait asked of the host and what had been written when it began; no text, and a
    line end at the end; `keys` in application cursor mode; a write during a replay, and
    before the session's word, going through the terminal, which stays the driver; a
    refusal heard although every client got an `L` first; a timeout after the input went
    saying it may have been written, and one before it not; a write over 768 KB refused
    whole by a verb and from a terminal; a new tab's pane that opens late closed again.
    `hold-link.test.ts` has `LinkOut` (pongs first, a channel's order kept, input in pieces
    as the pipe drains) and a version that follows a stray frame in one read;
    `pane-feed.test.ts` the writes through a feed and their ends (read, refused, lost,
    ended, busy, another pane).
  - This Mac (`test/thismac/hold-link.test.ts`, the real binary): one link process; `send`,
    `typeText`, `keys` and `writeBytes` to a pane no terminal shows, found in the replay
    after; a terminal's replay, what it types coming back as output, `stty size` after its
    attach and after a resize; the link's process killed, the terminal told it waits, a new
    process, and the replay with what was there before; a session started with `-k 300`
    kept for 2.5 s with no channel lost; `exit 3` told, seen, and the session gone. After
    the review: a write of 768 KB read whole by `head -c` in a raw tty, and one of 1.25 MB
    refused with nothing written.
  - Docker (`test/hosts/hold.test.ts`): the link is one ssh session of the connection
    (`sessionsInUse('holder')`), a write and a round trip go through it, and with the link
    killed on the host the app starts another and the pane is replayed, the connection
    standing throughout. Its script parses under each host's `sh`, and shellcheck has it.
- **The view (commit 4b).**
  - Vitest: `pane-page.test.ts` (each event's effect at its place: a replay resets, sizes are
    hold's during it and the view's own when live and the driver, answers only then, typing
    passing through a replay and the terminal's own reports not; an end, a session gone, no
    link; every message of the page's checked, with sizes too small or too big refused; the
    view never leaving its page; kitty's flags pushed, popped, set and reset, each screen its
    own; a key's bytes with nothing asked, with kitty's form asked, and under application
    cursor keys); `pane-feed.test.ts` (typed during a replay kept and sent, and not sent into
    the next channel; within the limit nothing changes; past it the channel is let go, a new
    one takes the pane only with a key typed, so ^C goes, and carries no verb's write (commit
    5); caught up, attached and replayed at the size it has now; a
    replay alone, however long, pauses nothing; the pane ending or going, and the link lost,
    meanwhile). After the review: a pane that ends while its terminal is behind is attached
    at once, and seen only when the page has drawn up to the end, and only for the replay
    named; one that goes meanwhile attaches nothing; typed past the limit leaves no hole;
    answers dropped during a replay and while behind; a refusal as a note over the
    terminal, and the waiting line taking no room; `wrongPage`; kitty's flags after hold's
    prefix. Go: `TestParserKittyKeys`, `TestCutReplayKittyKeys`.
  - This Mac (`hold-link.test.ts`, the real binary): of two terminals on a pane printing
    12 MB, the one that says what it draws gets it all, and the one that says nothing is sent
    4 to 8 MB and no more; when it says it has drawn them it is replayed, with the end of the
    output in it, and can type. After the review: 6 MB and then `exit 3` at a terminal that
    draws nothing ends in a second replay with the last line in it, and hold keeps the pane
    until that terminal has drawn it; and a second terminal on a pane that asked for
    kitty's keys and then printed 5 MB gets `CSI > 1 u` at the start of its cut replay.
  - e2e (`test/e2e/hold-view.spec.ts`, the test profile with `TESSERA_HOLDER=hold`): a new
    session is hold's, and one view with `panes.html` sits at the terminal's place, with
    nothing of zellij's in it, the pane at the page's size and one prompt on screen; a
    stand-in program's cleared screen, colours and cursor are drawn, and a typed line reaches
    it; its question about the cursor is answered live; Shift+Return is Return until the
    program asks for kitty's form, then `CSI 13;2u`; the app quits and starts again, and the
    screen is the same, row by row, in text, colours and styles, with the same cursor and
    size, and no answer to the replay's question is typed into the program; the window made
    smaller gives the program the terminal's new size (`stty size`); and `exit 3` shows
    "Ended with status 3." under the last output, with the terminal above the line, hold
    lists nothing, the row is closed, the view stays until Return and then goes, leaving
    Start. WebGL drew here (`renderer` was `webgl`). After the review: a paste of 768 KB
    and a byte shows "Too long to paste at once." over the terminal, which keeps its
    columns and rows, nothing of it reaches the program, and the note goes; `ESC c` written
    to the terminal forgets kitty's flags.
- **The packaged app** (`test/packaged`): the four binaries and the manifest are in
  `Contents/Resources/hold`, the Linux ones byte for byte as built, the macOS ones signed
  again and each passing `codesign --verify --strict`; this Mac's runs from there and says
  the manifest's build; `codesign --verify --deep --strict` passes on the app; and started
  with `TESSERA_HOLDER=hold`, the packaged app writes hold from its Resources into the test
  HOME, where it says that build. A session started there is drawn: `panes.html` was left out of
  the package's files until part B, so the packaged app had no page for a hold pane; the
  case types into it and sees the shell's answer.

## Not yet checked by hand

The dev data versions and dev's zellij home (ARCHITECTURE.md, Profiles), checked by
`spaces.test.ts` and `test/thismac/dev-home.test.ts`. The owner's dev app went from version
0 to 1 on This Mac and one ssh host (Linux): the hosts were taken, version 0's folders went on
both, and the host's log says "ended and removed what dev data versions 0 left". Not yet seen:
- The move from 1 to 2: version 1's hold sessions, on This Mac and a host, ended as it starts
  and connects.
- The move from 2 to 3, which is also the move to the profile's own names: `ZellijManager-dev-2`
  and `~/.config/zellij-manager-dev-2` found and removed, their hosts taken into
  `Tessera-dev/data-v3`, on the owner's Mac and a real host. The dev app wasn't run for this
  work (the tests run the scripts in a HOME of their own).
- `bin/zellij` and `bin/shell` on an ssh host, looked at there: a shell pane's HOME, and
  zellij's cache in its own home. check:hosts has the scripts under shellcheck, not run on
  Debian or Alpine.
- An older dev app started after this one has started is not seen as running, and its folders
  on hosts are removed as they connect. A hold server that didn't answer `hold list` is left
  running.
- In dev panes XDG_CACHE_HOME and XDG_DATA_HOME are unset, unless the shell's own files set
  them.

From the isolation work, part A (ISOLATION.md). The standard profile runs only as a release,
so none of this was seen in it; its decisions are checked in Vitest and its start in folders
of a test's own (`data-start.test.ts`):
- The first release under `local.tessera`: started beside nothing, its folders made
  (`~/Library/Application Support/Tessera/data-v1`), macOS asking once for notifications and
  any folder access, and the keychain ("Tessera Safe Storage", which the test build doesn't
  touch: it runs with `--use-mock-keychain`).
- A release and the dev app running at once, sharing nothing.
- An upgrade that raises the data version, a rollback and the upgrade again, with real
  builds: no data version above 1 exists yet, so the import has only made-up steps in tests.
- A server of a protocol outside the window, from a real older build: none exists (the window
  is 3 to 3), so "older Tessera" on a row, the refusals and ending it were seen only with a
  stand-in's list.
- `scripts/build.sh --install` over the real 0.2 in `/Applications`, with 0.2 running: quit by
  its own bundle id, kept in `~/Library/Application Support/Tessera/Previous`, 1.0 opened in
  its place; then `--rollback` and again. The test build is installed only into temporary
  folders.
- 1.0 refusing to start while 0.2 runs, with its message seen in a dialog (the test profile
  never shows one); and 0.2 started while 1.0 runs, which stops 1.0's web server until zellij
  goes.
- 1.0 opened from the Finder or the Dock, with launchd's bare PATH: zellij, ssh and the login
  shell found as from a terminal.
- Two installs of 1.0 in a row: only the last replaced app is kept.
- The owner's clean-up of 0.2 (ISOLATION.md), and the hosts added again by hand.

From M5 step 2: `test/hosts/agents.test.ts` and shellcheck on the launch script first ran
here in M6, once OrbStack was on this Mac; one of its cases still expected a failed start
without the program's last words (M6 step 2) and was put right. The launch script with a real login shell's setup
(Homebrew's or nvm's lines in `.zshrc`) is checked with stand-ins in a HOME of the test's own,
not with the user's. On an ssh host, ending the app's ssh client is taken to end the remote
`codex app-server` (its input ends): the Docker stand-in is an sh loop, so that holds for it,
not yet for the real one. Nor has an agent's own session been refused by a host with a low
MaxSessions, nor an agent's wait for a session ending at the agents' limit (`SessionBudget`'s
part is in Vitest; `Host.session` and `allowsFewer` aren't).

From M5 step 5: the conversation's view by hand. Its pictures were looked at (the test
window's with the fake Codex, and the demo's: Markdown, a table, raw HTML as text, commands,
the plan, the approval bar, the sidebar's lines). `npm run dev` with its page: Vite's dev
server was checked to serve it with the looser dev policy (`devPolicy`), but the page wasn't
looked at in the dev app, its styles and reload included; a real Return from an input method
composing (the e2e sends a keydown that says so); a real click on a link in it reaching the
browser or the viewer, which now needs a real click or key in the page first (the e2e reads
the asks; `linkAllowed` is checked in core); a link followed with VoiceOver, whose press may
raise no input event and so be refused; a page that fails to load being loaded again.

Formulas (`markdown-math.ts`): looked at in the conversation demo's picture (Night), and in a
viewer page made from the same Markdown and CSS in a plain Electron window 520 px wide, Night
and Day: inline ones, a long inline one broken, display ones centred, a wide one scrolled,
cases, a matrix, an array's rules, `\cancel`, `\overline`, `\boxed`, and one Temml can't draw.
The e2e checks a formula in the viewer of the app, not how it looks. Not looked at: the
conversation in Day; a real agent's formulas as they come (a `$$` block shown as code until it
closes); selecting and copying one; VoiceOver reading one; Chinese or Japanese text around them;
a stop after a formula of its own, beside it; a real Markdown file with `$` in prose and shell
lines. What a formula may cost is checked with the review's inputs and a time bound, not in the
app's main. The viewer's Markdown worker is checked in `markdown-drawer.test.ts` with the worker
as Vite builds it, run by Node, and in the app's e2e through `npm run e2e`; not in the packaged
app, where the worker and its modules load from the app's asar, and not with a file that ends
it in the app (none is known now), so the note it shows then hasn't been seen.

From M5 step 6: a session's menu, its + menu and the Session menu's conversation items are
checked as data (`menus.test.ts`), not clicked in the app; the e2e dispatches their intents.
How a tab's line reads beside a Codex pane's in the sidebar hasn't been looked at by eye (the
pictures have a tab and no pane).

From M5 step 7: the verbs for conversations through `runCLI`, not the real script on the
store's sockets (`cli-runner.test.ts` covers the script for panes, and the words are the same
form fields), and with stand-in links: not against a real Codex on a host.

From M5 step 8: a real agy. All of agy's part is built against the protocol's text and the
fake, which follows that text and not an agent's habits. To check by hand with agy installed
and signed in: that `agy acp` is how it is started and that it finds its sign-in from the
app's environment; a turn with a model; its tool calls as commands and file changes (whether
`rawInput.command` is where its command is, and whether its diffs come whole); its permission
options (that it offers `allow_once` and `reject_once`); Stop; a prompt while it works; quit
and start again (whether it has `loadSession`, what it replays, and whether the user's
messages come back so turns split right); agy on an ssh host; a session in a folder agy
hasn't been trusted in. `npm run check:hosts` wasn't run for this step (no Docker here
then; it passes on M6); `test/hosts/agents.test.ts` starts only codex's launch there, and
`agentTools` runs on no Linux host or dash there yet (only its syntax, and shellcheck). `e2e:packaged`
wasn't run either. New Antigravity Conversation is checked as data in the menus, not clicked.
With no test in the app (the store or the real windows), only the shared code Codex's tests
cover: attention and notifications for an Antigravity tab (needs-you, done, failed; the Dock
count); a tab that is over as the real store and link show it (its tests are the link's own,
and `tessera` over a stand-in link); the 30 s after Stop on a real clock (the tests use
150 ms); `tessera wait` over the real script and socket.

From M5, what needs a real model or an ssh host, none of it done here: no test calls a model,
and no ssh host was connected (step 0 ran the real `codex app-server` with a stand-in model).
- A real Codex turn with a model: streamed text and Markdown, a command approved and one
  denied, a file change, Stop, a prompt while it works (`turn/steer`), and the app quit and
  started again with the conversation back.
- A real Codex on an ssh host: `codex` found through the login shell, its sign-in there, and
  its approvals in the app.
- A real agy, on This Mac and on a host (step 8's list).
- An ssh connection dropped mid-turn (the network cut, the Mac asleep): the turn shown cut off,
  the approval it waited on gone with a note, and the conversation back when the host is.
- The app quit with a turn running: after the restart it shows as the agent's record has it
  (Codex's as stopped, agy's replay as done). The e2e quits with finished turns only.
- The conversation's page in the dev app, with a real agent's long output (steps 5 and 6).
  Its pictures, with the fake and the demo, were looked at.

From M7 step 1: the ⌘ keys with Electron's `sendInputEvent` in the e2e, on This Mac, and the
menu's items and the key mapping in Vitest. Not tried: real keys from the keyboard (whether
macOS or another app takes ⌃⌘ and an arrow first, and whether a held ⌘D's repeats reach the
menu, which the dropped repeat is for), a layout other than US (brackets and digits are taken
by their place, letters by their character), a session on an ssh host, and a move pressed
while the terminal's page is still loading.

From M7 step 2: ⌃Space with Playwright's keys in the e2e (twice reaching `cat` as NUL; c, p, 1,
%, h; q, A and x going nowhere; a Ctrl key waiting for esc), and `config.kdl` in Vitest (every
typed key bound, every way out of rename, scroll, search and resize checked against zellij's
own defaults) and `zellij setup --check`. The review drove rename, search and the way out of
each mode in a throwaway zellij in a terminal, with legacy bytes. Not tried: real keys (whether
an input method or macOS takes ⌃Space first; on this Mac Select the previous input source is on
⇧⌃⌘Space), LazyVim's selection on a real nvim, `"` `{` `}` `!` `z` `o` through the page, and a
session started before the change (it keeps its old keys).

From M7 step 5, commit 3 (hold shipped and installed): everything above ran on this Mac
(arm64) and in arm64 containers. Not tried:
- **The amd64 binaries**, `hold-darwin-amd64` and `hold-linux-amd64`: built and shipped, never
  run (no Intel Mac, no amd64 host or container here; CI's Docker job is arm64 too).
- **A real ssh host:** the 3 MB binary over a slow or lossy link (a write cut short is
  checked only with a stand-in), a host whose home is on NFS (the `flock` on `hold/`, and
  two machines sharing one `bin/hold` of different systems: the second would write its own
  over the first's on every connect), a home with no room or `noexec`, a host with SELinux,
  and one whose `uname -m` is none of the five.
- **macOS on a Mac other than this one:** a hold written into the real `~/.config`
  (`tessera-dev-<n>`) by the dev app, and whether Gatekeeper or a managed Mac refuses to
  run a binary the app wrote there. Here it ran from a test HOME under `/tmp`.
- **A session through a host's restart or the Mac's sleep**, and one left running for days.
- **With the dev app:** `TESSERA_HOLDER=hold npm run dev` was never run (the brief for this
  commit forbids running the dev app): the switch is checked through `chooseProfile`, the
  hosts through `Host`, and the whole path once, in the packaged test build.
- **0.2 beside it:** a folder that 0.2 opens in zellij while hold has its session is checked
  with a zellij session started by hand in the test profile, not with 0.2.

From M7 step 5, commit 4 (the link and the app's own terminal page): checked by the suites
on this Mac and the Docker hosts, with stand-in programs. Nobody has used it. Not tried:
- **How it looks:** the font and its fallbacks, the Nerd Font icons' widths, the colours for
  Day and Night against zellij's page side by side, the margin, the cursor, the line under an
  ended pane, and a switch of Day and Night with a pane open (the e2e ran in Day only).
- **Scrolling:** xterm.js 6.0's new viewport and scroll bar with a trackpad, a long history
  (50,000 lines), scrolling while output arrives, and the scroll bar's look in both
  appearances.
- **Keys by hand:** ⌥ with letters and punctuation (Meta), dead keys, ⌥← and ⌥→, the ⌘ line
  edits, F keys, and Ctrl with the keys the tables have. Only Return, Shift+Return and
  letters were typed in the e2e, through Playwright.
- **Input methods:** Squirrel and the system's Chinese and Japanese input in this page (the
  key input is the one zellij's page has, but the place of the candidates is this page's).
- **Real programs:** Claude Code (synchronized output, Shift+Return through kitty's flags, a
  long session replayed), Codex, neovim (kitty's flags pushed and popped on the alternate
  screen, the mouse), `less`, `htop`, a full-screen program whose start was cut from the
  history (hold's forced redraw, seen in the page).
- **The mouse:** selection and ⌘C, a program's mouse reports, the wheel in a full-screen
  program, OSC 8 links.
- **Falling behind, on screen:** `yes` or a large `cat` in the real page, how long the pause
  and the replay take, and ^C during it. Checked only with a terminal that says nothing.
- **WebGL's context lost** and the DOM renderer after it; many panes open at once.
- **Over ssh to a real host:** the page fed through the link on a slow connection, the
  connection dropped and back with a pane open (the line over its foot, then the replay), and
  a host at its MaxSessions.
- **From the review's fixes:** a long paste to a slow program over a real ssh link (the
  queue's order was checked against a pipe in memory, and ssh's own pipe on This Mac never
  filled); a link that hangs before its version on a real host; a reconnect right after the
  link was stopped, at a host with few sessions; a view made for zellij's page and made
  again as hold's (only the decision is tested); and the note and the waiting line by eye.
- **A second Mac on the same session:** the pane taken on a key, its size following, and
  the first Mac's terminal showing the other's size.
- **Files dropped on a hold pane, and ⌘V with files:** where they go (hold has no focused
  pane's folder until step 6).
- **With the dev app:** `TESSERA_HOLDER=hold npm run dev`, which loads the page from Vite's
  server under the dev policy plugin; never run.

From M7 step 5, commit 5 (the app's headless terminals): checked with the stand-in hold in
`test/host/hold-panes.test.ts` and with a real hold on this Mac in
`test/thismac/hold-link.test.ts` (a pane's screen read, a cursor-place question answered by
the headless terminal with no page, and again after the page let go). Not tried:
- **`tessera read` and `watch` on a hold pane by hand,** with real programs: Claude Code's
  screen, a full-screen program cut from the history (partial until it draws, BACKLOG),
  `--ansi` beside zellij's `dump-screen --ansi` for the same output, wide characters and
  emoji.
- **Real programs asking while no page shows them:** Codex's cursor-place and colour
  questions at its start, neovim's kitty-flag query, in a pane no window shows.
- **Over ssh to a real host:** the doubled output of a shown pane, and the replay of every
  pane's history to its headless terminal at each connect, on a slow connection.
- **Memory:** many panes with long histories, and main's size with them.
- **A second Mac on the same session:** each Mac's headless terminal as a standby, the pane
  handed to the one attached first when a page goes, and which one answers.

From M7 step 6, commit 2 (hold's protocol 3): `F`, the kept place and the refused frames are
checked by hold's Go tests on This Mac (arm64, `proc_pidinfo`) and as a Linux arm64 binary in
the Alpine and Debian images (`/proc`). Not tried:
- **`F` on macOS amd64 and Linux amd64:** built and vetted, never run. `proc_pidinfo`'s
  structs are the same there by their headers, not by a run.
- **`F` over ssh from the app:** commit 3 sends it; tried on This Mac only, not through ssh.
- **`F` with real programs:** a pipeline whose first command has ended (its group has no
  leader: no name or folder), a program run under `sudo` or another user (its folder not
  readable: none), and a shell without job control, where `F` gives the shell.

From M7 step 6, commit 3 (the holder keeps the layout): checked against the stand-in hold
(`test/host/hold-panes.test.ts`: the layout read, the focus moved, a new tab, a split, a stale
write remade, panes ending with 0, `F`'s answers kept 3 s and refused as busy, close, a page
ready before the connection, the focus kept and a pane closed elsewhere across a reconnect, a
newer app's layout) and a real hold on This Mac (`test/thismac/hold-link.test.ts`: a new tab
and a split written with their revision, their places kept, the split's folder asked of macOS
just after `cd`, and what runs in front). Not tried:
- **In the app by hand:** none of it. Commit 4 draws the tabs (below); no key of the
  page's own moves the focus until commit 5.
- **Two Macs on one session:** a stale write remade is tested on the stand-in only; two apps
  writing a real hold's layout at once, never.
- **Over ssh:** a Docker host's hold with the app's session channels (step 8's checks).
- **Many sessions:** one channel each, opened at every connect; a host with dozens of hold
  sessions, never.

From M7 step 6, commit 4 (the page shows tabs and splits): checked in the app on This Mac
with Playwright (`test/e2e/hold-view.spec.ts`: a split right, a click on a pane, a line
dragged five cells, a new tab and the first again from the bar, the app quit and started
again with the same tabs and cells, a pane ended with 4 kept until Return, a tab's shell
ended with 0 closing the tab, the last pane ending the session), against the stand-in hold
(`test/host/hold-panes.test.ts`: a page of the whole tab, ⌘ moves, two pages at different
sizes) and in `test/core`. Not tried:
- **By hand:** how the bar, the lines and the marked lines look in Day and Night; a drag with
  a trackpad; the cursor and an input method's candidates in a pane that isn't at the top
  left; a selection across panes.
- **Splits down, zoom, and many panes:** the e2e splits right only; zoom and more than two
  panes in a tab are Vitest's. A tab of more than 16 panes (WebGL's limit) never.
- **Two windows on one session:** the app has one window, so it is two Macs; the sizes
  are checked with two pages on the stand-in hold, never with two apps on a real one.
- **Over ssh:** a tab switch's replays on a slow link.
- **From the review's fixes:** a pointer cancelled mid-drag (the e2e lets go with Esc and with
  the button); a layout arriving during a drag; the WebGL context let go when a pane goes
  (no count of a page's contexts is read); a page too small for its layout, where panes are
  cut at 10×3; the fallback with no session's channel, where the page's one pane keeps its
  pane when the layout comes.

From M7 step 6, commit 5 (the keys, first half): checked in the app on This Mac with
Playwright (`test/e2e/hold-view.spec.ts`: ⌃Space % and ", each move after the prefix, ⇧⌘]
sent as the view's own input event, NUL through `cat -v`, a key that leaves the prefix,
rename, scroll by the page keys and g G, resize written to hold only on Return, the note of
⌃Space ! on a tab of one pane) and in `test/core/page-keys.test.ts`. Not tried:
- **By hand:** an input method's candidates while renaming, where the key element sits in
  the bar; how the mode's label and the renamed tab look in Day and Night; a real keyboard's
  ⌃Space (the e2e's keys are Playwright's), and on a layout where % or " are other keys.
- **Resize mode** with Esc, with h j k l, and down a column: the e2e uses ↓ and Return; the
  rest is Vitest's. A layout coming from another Mac while steps wait is drawn over by the
  steps, and never tried.
- **Scroll mode** while output keeps coming; ⌃C and Esc to leave (the e2e uses q).
- **`e` and `c`:** checked: the editor's pane in a real pty (`test/host/editor-pane.test.ts`,
  through python3's `pty`), with zsh, bash and sh, for Return and for the pane closed as hold
  closes it. Not tried: over ssh (a Linux host's `mktemp`, a slow link for a large scrollback);
  a real editor (vi, nvim, `code -w`), and an editor that ends with a status, whose pane stays
  until Return; a shell that marks its prompts by itself (fish 4, iTerm2's or kitty's shell
  integration), where the e2e writes the marks by hand; the app quit while the editor is open
  (the file stays until the editor ends); another Mac seeing the editor's pane zoomed.
- **From the review's fixes** (Vitest's, not the e2e's): a held ⌃Space; a mode ended by a
  click on another tab or pane, or by another Mac's move; the prefix left when the window
  loses focus; a dropped file's path while renaming; the layout written drawn until it comes
  back; the mode said before the layout comes. The e2e checks that the terminal keeps its
  rows while resize mode moves its box.

From M7 step 6, commit 6a (links and paths on the hold page): checked in the app on This
Mac with Playwright (`test/e2e/hold-view.spec.ts`: a relative path in a pane that has `cd`'d
elsewhere, beside a pane with the focus, underlined under the pointer, opened by ⇧-click,
its menu by a right-click, and listed by Open File; a web address opened by a click and not
by a double-click; a file dropped through Chromium's drag events copied into the focused
pane's folder), in Vitest (`test/core/screen-targets.test.ts`), and against the shim on the
same rows (`test/shims/file-links.test.ts`). Not tried:
- **By hand:** how the underline and the pointer look over a path and an address in Day and
  Night; the menu as macOS draws it (the test profile records it); a drop from Finder.
- **A path over ssh,** in a pane whose folder hold reads on a Linux host (`F`).
- **A program that takes the mouse** (vim with `mouse=a`, htop): a click on a path opens it
  and the program gets the click too, as on zellij's page; a right-click on a word that isn't
  a file is given back to it. Neither tried here.
- **An OSC 8 link to a file** on the hold page: the shim's rules for it are the same and
  compared, but the e2e prints none.

From M7 step 6, commit 6b (hover previews and the link hint on the hold page): checked in
the app on This Mac with Playwright (`test/e2e/hold-view.spec.ts`: a relative path's lines,
from its pane's folder, under its row after a rest; hidden by a key and kept hidden while
the pointer stays; ⌥ at once; hidden off the word; option mode, only while ⌥ is held; a web
address's hint; another tab shown by keys under the hint and under a card, then ⌥), and
the timing in Vitest (`test/core/hover-rest.test.ts`). Not tried:
- **By hand:** the card and the hint in Day and Night; a picture's, a PDF's and a folder's
  card; a card at the window's foot, drawn over its row; one over a selection.
- **A preview over ssh,** where it comes slowly, and the pointer may have moved by then.
- **An OSC 8 link's hint:** the panes' `linkHandler` shows it, but the e2e prints none.
- **A pane that closes by itself** (its program ends, another Mac closes it) under a card or
  a hint: `gone` is called as when it is hidden, but only the tab switch is tried.
- **A program that takes the mouse** (vim with `mouse=a`): previews come over it as on
  zellij's page; not tried on either.

After M7 step 6, commit 6a (the other tabs' panes kept attached, for speed): measured on
This Mac with a throwaway Playwright probe, not committed (a tab switch from the click to the
screens drawn, a session shown again, a window resize, a font step, with the page's long
tasks), and checked in Vitest (`test/core`, `test/host/hold-panes.test.ts`) and the e2e's new
tab (the first tab's screens kept while hidden, with no WebGL). Not tried:
- **Over ssh,** where a replay is slow: the hidden tabs' replays after the shown tab's, and
  a tab shown while its replay still runs (it takes its pane when the replay ends).
- **A session of many tabs:** the page's memory, and how long the hidden tabs' replays take.
- **Another Mac** driving a hidden tab's pane, then the tab shown here.
- **By hand:** a font step while a tab is hidden, then the tab shown (measured then); a tab
  of more than 16 panes.

From M7 step 6, commit 6c (search in scroll mode on the hold page): checked in the app on
This Mac with Playwright (`test/e2e/hold-view.spec.ts`: the key element in the bar while
the query is typed; a query with a capital finding nothing; the newest of three matches
selected, every one marked, n up and N down, the bar saying where; a search typed after `n`
starting from the bottom; Day or Night, through Chromium's emulated colour scheme, marking
the same match again; Esc keeping the search; q taking the marks and the selection), and
the keys and the bar's label in Vitest (`test/core/page-keys.test.ts`). Not tried:
- **By hand:** how the marks, the outlined match and the bar's label look in Day and Night,
  and a real switch between them; an input method's candidates while the query is typed.
- **Output while searching:** the addon finds the matches again 200 ms after output stops,
  keeping the one shown (and a selection made with the mouse becomes its match); not tried,
  nor a scrollback that drops lines under a search ("· 3 matches"), nor more than 1000
  matches ("1000+"). Nor the session ending during a search.
- **A long scrollback** (10,000 lines of matches): how long a search takes on the page.
- **A full-screen program** (vim, less): scroll mode searches its screen, as it scrolls it.

From M7 step 7 (the agents in hold sessions): checked with stand-ins, never with the real
agents. A stand-in in `sh` asks `OSC 7501 ; ?`, reads the answer, reports as Codex does and
rings the bell: on a real hold with the app's headless terminal answering
(`test/thismac/hold-link.test.ts`: working, done, seen, the bell needs you until seen), and
in the app (`test/e2e/hold-agents.spec.ts`: its row, "finished" and "needs you" posted,
badged and waiting, ⌘J to it, the bell answered by being on screen; and in
`hold-view.spec.ts`, the page's answer to a stand-in that asks). The rest against the
stand-in hold (`test/host/hold-panes.test.ts`) and in Vitest (`test/core/hold-agents.test.ts`,
`attention.test.ts`). Not tried:
- **The real Codex and Claude Code in a hold pane,** on This Mac and over ssh: Codex's row
  as it works, asks and ends; whether Claude Code reports once answered (its question's
  timing against its DA1; every terminal answers with the ending it asked with, checked for
  the bytes in `test/core/pane-mirror.test.ts` beside xterm.js's own parser, and for a
  stand-in that asks with BEL in `hold-view.spec.ts`); Claude Code named by
  the program in front (`front`) before it reports.
- **Two Macs on one session:** a bell looked at on one taken off the other's sidebar (`m`
  sets hold's `seen` for both).
- **A program that sets its title many times a second** (Claude Code's glyph): that `s` comes
  at most every 200 ms, as the Go test checks, and that the app does nothing with an `s` that
  changes no row, as the host test checks; not timed in the app.
- **By hand:** the rows and notices as they look; Dock badge and Notification Center (the
  test profile records them).

From M7 step 7's second part (`tessera` typed in a hold pane): the decision in Vitest
(`test/core/cli.test.ts`: `ranIn`, the form's fields, the real script with hold's names in its
environment); the store on the stand-in hold (`test/host/hold-tessera.test.ts`: every pane
verb through the real script and socket); a real hold on This Mac
(`test/thismac/hold-tessera.test.ts`: `new`, `context` typed in the pane, `read`, `type`,
`keys`, `write`, `wait --match`, `watch`, `tab claude --prompt` with a stand-in that asks
first, `agents`, `wait`, `seen`, `go`, `open`, `quit`, `delete`); and the app
(`test/e2e/hold-tessera.spec.ts`: the verbs typed into the page). Not tried:
- **A real ssh host:** the Docker hosts stand for it (`test/hosts/hold-tessera.test.ts`).
- **A real agent's `tessera`** from a hold pane (Codex or Claude Code calling `tessera send`
  on the pane beside it): the stand-ins never call it.
- **zellij started by hand inside a hold pane** while both sessions run: its panes say both
  pairs of names, and hold's wins. Reasoned in `ranIn`'s cases, not run.

From ISOLATION.md's part B (hold in the e2e and the Docker checks), what the other hold
specs left of a day's use:
- e2e (`test/e2e/hold-flows.spec.ts`): the link's process killed under a shown session (a new
  link by itself, the session's server and program untouched, the screen replayed once, typing
  going on); Quit Session (the programs end, hold lists nothing, the page goes, the row stays
  with Start); started again in the same folder; Delete Session. The rest of the flows are
  where they were: a new session, typing, tabs, splits, scroll, search and links in
  `hold-view.spec.ts`, an agent's row and notices in `hold-agents.spec.ts`, `tessera` in
  `hold-tessera.spec.ts`.
- Docker (`test/hosts/hold-tessera.test.ts`, Debian with dash and Alpine with busybox, the
  store with hold on): a session started in hold by the host's own `tessera new`; `tessera
  context` typed in the pane, through the forward; `type`, `keys`, `wait --match` and `read`;
  a stand-in agent that asks `OSC 7501 ; ?` first, answered over the link, listed working
  then done, and seen; `quit`. `hold.test.ts` already had hold written on connect, a session
  started, linked, listed and ended on both. No host script is new, so shellcheck's list is
  as it was.

Not tried: a real connection dropped under a hold session in the app (ssh's own end, a Mac
asleep): the e2e ends the link's process on This Mac, and the stand-in host covers a link
that ends (`test/host/hold-holder.test.ts`).

From ISOLATION.md's part B (what a hold session lacked against a zellij one): a program's
copy. The decision in Vitest (`test/core/osc52.test.ts`), and in the app
(`test/e2e/hold-copy.spec.ts`: a script's OSC 52 on the test profile's recorded clipboard, a
read after which the program reads no byte back, and nothing copied again when the link is ended and the pane
replayed). Not tried: neovim's own yank and tmux's copy in a hold pane, on This Mac and over
ssh, reaching the real clipboard.

From the review of commit 3 (the fixes after it): what a host does when it isn't reached is
checked only against a stand-in host (`test/host/hold-holder.test.ts`) and in the decisions
(`test/core`). Not tried:
- **A real connection that drops, or a host at its MaxSessions, while hold is checked or
  listed:** that the row of a hold session stays through it, that a start says "hold isn't
  answering yet" and works a poll later, and how that reads in the window.
- **A real host that turns the write down** (a `noexec` home, a full disk): that it is sent
  once and not at each reconnect, and what web.log says.
- **A hold server that is really stuck** (stopped with SIGSTOP, or swapping): the Go test
  uses sockets nobody accepts on. Its row should stay; nothing shows that it is stuck.
- **The install script ended by a real ssh going away** half way through a write: the test
  sends the signals to a local sh and dash.
- **`scripts/build.sh` on a Mac without Go**, and with an `out/hold` lost between the two
  steps: the first is checked with a PATH that has none, the second only by reading.
- **A hold that really hangs** (a `bin/hold` stopped in `version`, a link too slow for the
  write): the three timeouts and the remembered write are checked with a stand-in host and
  a 15 ms poll, never with the real 15 s and 300 s.
- **The app started with `TESSERA_HOLDER=hold` and a hold session selected last time:** that
  it shows again is checked in the store with a stand-in host, not in the window.

Day and Night: the e2e switches a session on This Mac (above), and the pictures are of the
demo; `SessionThemes`' decisions are in Vitest. With a throwaway zellij 0.46.1 and the terminal
page: a session started with 0.2's config (`theme` pinned) refused `set-light-theme`, and took
it once its config file was rewritten as 1.0's (live reload); a session told Day with no
client attached drew Day when the web client joined; zellij paints its bars, while a pane's
text and background are xterm.js's. Not tried: macOS's own switch with Follow macOS (the e2e
sets Day and Night); a session on an ssh host; a host with a zellij older than 0.46.1, also
after Install zellij with its sessions still running; a failed call told again; a
session resumed by its page, or reached in zellij's session manager, in Day; a conversation's
page, an HTML file and a PDF in the viewer, and the setup prompt's sheet, in Day; programs that
draw their own colours (nvim's colour scheme, htop) there.

From M6, by hand, with computer use (the Claude app now has Accessibility and Screen
Recording) in the built app in the test profile with the fake Codex, on This Mac:
- a turn's changes row ("1 file changed +1 −0") opening to its file, and a real click on the
  file's name opening it in the viewer with the fake's line in it;
- a run of looks reading "Read notes.md, 1 search, 1 listing" with "1 failed";
- ⌘Return, as macOS key events: with the box empty it approved the command once; with text
  in the box it did nothing (the text stayed, the question stayed up);
- the shortcuts list showing the conversation's keys, from the palette's `?` and from Help ▸
  Keyboard Shortcuts. ⌘/ sent by computer use opened nothing from the conversation or the
  terminal, where ⌘K did; this Mac has Karabiner-Elements, and ⌘/ wasn't tried on a real key.
- Found: an accessibility press on that file name did nothing (BACKLOG.md).

From M6 step 1, the queue against the fakes only: a real Codex's `turn/steer` from Send Now
and `tessera send --now`, and its answer to `turn/start` before or after it says the turn
began (either is handled; the fake answers first); a real agy's Send Now (the stop, then the
prompt), and whether a real agy takes a prompt mid-turn at all (Google's ACP page says it
steers); a queue held through an ssh drop and sent after; and the 30 s hold on a real clock
with a prompt queued. Attention through a queue (no finished news between its turns) is
checked in the store's tests, not with real notifications.

From M6 step 2, Start Again against the fakes only: a real agy that never answers a stop, or
is slow to load, started again; a real program's last words on stderr as it crashes (what
codex and agy write there, and whether 8 lines say why); Start Again on an ssh host; and the
host's menus after agy is installed by hand there. The stuck note's picture is of the demo
page, not the app's window.

From M6 step 5, the conversation's line only in the demo page and the e2e's window: the
narrowest case (200 px, waiting on you, a long Antigravity title) in
`sidebar-panels.spec.ts` with its picture, `sidebar-conversation-narrow.png`; the e2e's
`conversation-sidebar.png` shows a short title at its usual width. Neither is with VoiceOver
or Voice Control, which now hear "Codex · title, conversation".

From M6 step 7, the runs of looks with the fake Codex's `commandActions` (which it makes up
from the schema) and Vitest's ACP tool calls only: what a real Codex says of the commands it
runs (whether `sed -n`, `rg` and `ls` come as read, search and list, and how often it thinks
between them), and a real agy's tool kinds. agy's runs aren't in an e2e.

From M6 step 6, ⌘Return with Playwright's keys in the demo page and the agy e2e, and with
macOS key events in the app (below): not a real key held down (the events computer use sends
don't repeat), with an input method's candidate window open, or with VoiceOver. The wait after the page gets the keys again is checked with a focus event
sent in the demo page, not with the viewer's fill ending or another app in the app's window.

From M6 step 4, the changes row with the fake's, the demo's and Vitest's diffs only: a real
Codex's `turn/diff/updated` (its paths, taken here as relative to the repository; what it
sends for a turn outside one, for a binary file, a rename, and a name git quotes) and its
file changes' diffs (a whole file's text for an add, taken here as such), and a real agy's
edits. A file's name opening the viewer is checked in the e2e with the fake, and with a real
click in the app (below); an accessibility press on it is refused (BACKLOG.md).

From M6 step 3, the plan line with the demo's plans only: the plans a real Codex
(`turn/plan/updated`, and plan mode's text) and a real agy send as a turn goes, and how the
line reads with their wording.

From M5 step 3: the link against the fake only. Whether a real Codex asks its approvals for a
sub-agent's work (`collabAgentToolCall`) under the sub-agent's own thread: if so, the link
denies them as a thread no tab has (the log says so), and the tab shows nothing. And an ssh
drop is taken for a failure when codex's channel goes before the host is seen down, so its
next start may wait up to 30 s longer than a host coming back needs.

From M3 step 10, the checks the plan gave to computer use on the dev app, none of them done:
this Mac hadn't given the Claude app Accessibility and Screen Recording then (it has since M6,
whose checks by hand are above), so it couldn't press real keys or see the screen. The e2e drives the real app instead (its keys sent with
`sendInputEvent`, its menu items clicked as macOS clicks them), and `pictures.spec.ts` shows
the real window. Left, with real keys and the real screen:
- ⌘ shortcuts typed in a terminal, ⌃⇥, and ⌘ held alone for the hints;
- the keys going back to the terminal after the palette, a sheet or a question;
- the traffic lights and a double-click on the strip, in the app;
- a notification and the Dock's badge;
- a drag from Finder onto a terminal.

Also from step 10: the plan's e2e on one Docker host (a session's view loading over the tunnel
with its partition's cookie, and the host's Full Access) isn't written. It needs Docker where
Electron runs: this Mac has it since M6 (OrbStack), CI's macOS runner hasn't. The tunnel, the cookie and
Full Access are `check:hosts`' and the store's; the view on a tunnel is not checked. And
`check:hosts` didn't run on M3's steps here (no Docker then); it passes on M6.

Left for the person, as the plan says: input methods (Squirrel, and the case 0.2 needed
`shiftedInput` for); how scrolling and resizing feel; the LazyVim prompt run on one of their
hosts.

From the file targets: real agents' output (Codex's OSC 8 links, Chinese prose) in the app's
windows. The page's part is checked in node and in zellij's real page.

From the web server's environment: a real host whose login shell sets `XDG_RUNTIME_DIR` or
`ZELLIJ_SOCKET_DIR` differently from the server's (the Docker hosts start the server by hand
in another folder instead), and terminal pages in the app's windows reloading on a new server.
Which views go first is checked as a rule (`endedViews`), not through the store.

From M2 step 9: the pane verbs are checked on stand-in programs (cat, od, seq), not on a real
agent's screen. `keys` is checked for the bytes zellij sends, not in a kitty program (where
Shift+Enter is Enter, BACKLOG.md). `watch` is checked with `docker exec` and a pipe, not in a
terminal of a real ssh host, where Ctrl-C comes from the tty.

From M2 step 8: `tessera` from a real ssh host, and from a pane of a real agent, is checked
only against the Docker hosts. (Full Access in the Host menu came in M3 step 8.)

From M2 steps 6 and 7: the transfers panel and the settings are driven in the app by the e2e,
with the test profile's recorded pieces; what only the screen shows of notifications, the
badge and ⌘J is under M3 step 7.

From M3 step 7: a notification in Notification Center and a click on it there (the test profile
records them, and the click is called as Electron's would be; an unsigned build may not post at
all, step 0); the Dock's badge; a real sleep and wake, and the network going and coming back
(`net.isOnline` isn't faked); ⌘J pressed on the keyboard; a real agent's notification.

From M3 step 8: the Host menu as macOS draws it, and clicked with the pointer (the tests click
Electron's items); an install run from the menu, on This Mac or an ssh host (the installs
themselves are `test/hosts/installs.test.ts`', with a fake installer); the setup prompt opened
in the person's own editor.

From M3 step 9: Copy as Plain Text from the real menus onto the real clipboard, from an ssh
host; Open in Editor with a real editor (nvim, LazyVim) on This Mac and an ssh host, and the
keys going to it once its tab opens; `check:hosts` for the editor case was not run here (no
Docker on this Mac), so Debian's bash and Alpine's busybox sh are checked by CI first. Drags
by a real hand: with a trackpad, onto rows of other heights (the selected one with its agents),
in a sidebar long enough to scroll; the first favourite's drag, as Favourites comes up and
moves the row (whether the drag goes on, and how it feels); a drag let go over a terminal or
with Esc; a host moved last. The setup prompt's LazyVim item run by an agent, on This Mac and
on an ssh host (one without internet too); there, a copy in nvim reaching the Mac's clipboard
through zellij's web client, `p` pasting nvim's last copy without hanging, and ⌘V pasting the
Mac's clipboard. The block was tried in a headless neovim 0.12 here: `p`, `"+p`, `"*p`, a
blockwise yank and paste, `getreg` and `setreg` of `+`; its OSC 52 copy needs a terminal.

From M2 step 5: installing zellij from GitHub and the real agents' installers (the tests use
the relay and a fake installer, and download nothing); the relay through Electron's
`net.fetch` and the system proxy (wired in M3, not run).

From M2 step 3: a host's pages loading again after a reconnect is checked only as the event the
store gets (`reloadPages`); in the app's windows, it is under M3 step 3. Waking the Mac and a
network change are checked by calling `wake`, not by sleeping a real Mac.

From the palette's commands for the menus: none run from the keyboard in the app. The moves
were run through the store on the app's own page only, not on zellij's page (the same
`terminalMove`); `:install`, `:full-access` and `:remove-host` only as intents in Vitest.

From the keys moved by how often they are used, with real keys: ⌘↓ ⌘↑ in a terminal of
zellij's page and of the app's own (the e2e sends them to the window's page only), and left to
the cursor in a conversation's box and the viewer (Vitest only); ⌘] ⌘[ through a session's
agents in panes, split in one tab, and its conversations (the store was tried with
conversations only); ⌃1–⌃9 with Mission Control's "Switch to Desktop" keys turned on, which
would take them first; ⌥⌘[ ⌥⌘] on a layout where ⌥ and the bracket keys type other
characters.

From the key input, with real keys:
- Squirrel's text, punctuation and candidates, in Chromium. The e2e stands in for it with
  Chromium's own input method events and Squirrel's order as 0.2 saw it;
- where the candidate window comes up (on the cursor). The e2e checks only what the key
  input tells Chromium (`edit-bounds.ts`, read in the preload's world): that it follows the
  cursor down rows and along one in zellij's page, and to the other pane on the app's own
  page, with nothing composed. Not tried with a real input method: the first letter of a
  word after the cursor has moved (another row, pane, tab or session, a scroll, the window
  resized), in Squirrel and the system's Pinyin; and a program that hides the cursor and
  draws its own (Claude Code, Codex), where the candidates follow the terminal's cursor
  wherever the program left it;
- ⌥ with a dead key (⌥E, ⌥U): whether Chromium gives its keydown to the key input or to the
  input method (keyCode 229, and then it starts é);
- vim, less and Claude Code with real keys.

From Spike B and M3's step 0, with real keys: ⌘= and ⌘ held alone reach `before-input-event`
(⌘K and ⌃⇥ are checked; `terminals.spec.ts` sends them with `sendInputEvent`); a
double-click on the strip with AppleActionOnDoubleClick set to Minimize or None.

From M3 step 3: a real drag from Finder onto a terminal (the e2e uses CDP's drag events); ⌘V
from the menu (the menu comes in step 4; the e2e calls the pool); a live resize of the window
holding zellij's resizes; a page that crashes; a host whose pages reload after a reconnect,
in the app's windows.

From M3 step 4: context menus and the menu bar shown by Electron (the test profile keeps them
and clicks by id); Install run from the panel, which would download zellij for the Mac (the
host's side is `check:hosts`' installs, the panel is the demo's); the sidebar's look with real
agents; none of it was tried in the app by hand.

From M3 step 5: the overlay and the corner on screen by hand (the e2e looks at their views and
pages; `pictures.spec.ts` shows them in the real window, and `screens.spec.ts` compares the
demo's); keys typed in the moment between ⌘K and the palette
drawing, which go nowhere; Add Host for an ssh host, and its install of zellij (the store's
check is tried against a host it can't reach; the install is M2's, tested on the Docker hosts);
Open File with a real terminal's paths (the e2e has none on screen; the terminal page's list is
`terminal-page.spec.ts`'s); a paste question with a real paste.

From M3 step 6 (the viewer): none of it was used in the app by hand; a Markdown file in it is
in `pictures.spec.ts`' pictures of the real window, and the chrome is compared in the demo's
(`screens.spec.ts`). Files on an ssh host in the app's viewer (the reads are M2's, on the
Docker hosts; the e2e uses This Mac). A PDF's pages on screen, and where it is after the file
changes. A real click on a link (the e2e's clicks come through CDP, which `input-event` sees).
A real Esc while the viewer fills the window, and ⇧⌘\ from the keyboard. The scroll place
kept over a reload. A page that asks for a permission, starts a download, or crashes. Text
selected in the viewer and ⌘C. Large files near the 8 MB and 80 MB limits.

From M3 step 6 (hover previews and the Mac's side of files): an ssh host's cache and Download
in the app (the store's part is Vitest's with a stand-in host; Docker isn't on this Mac, so
`check:hosts` didn't run the new `readLines` case); a file copied with Copy “name” pasted in
Finder and a picture pasted in another app; the Dock's Downloads bouncing; the download
question on screen; HEIC, TIFF and big pictures through QuickLook; a card for a path the
pointer rests on with ⌥ held.

From the viewer's steps through a folder (⌥⌘→ ⌥⌘←, View's Next and Previous File in Folder,
the menu on the file's name): the e2e runs them on This Mac, the keys sent as the views' own
input events to the window's page, the viewer and the conversation's page out of its box, and
the name's menu clicked by id (the test profile keeps menus rather than showing them). The keys
from a terminal, `:next-file` and the decisions are Vitest's. Not tried:
- real keys from the keyboard (whether macOS, an input method or another app takes ⌥⌘← ⌥⌘→
  first), and a key held down: one beep at either end, not one a repeat;
- ⌥⌘→ in a conversation's composer and in the palette's field: main leaves it to the page,
  but on macOS View's item may still take it (`registerAccelerator` is Linux's and Windows'
  only), and step the viewer;
- the menu on screen: its place under the name, a long one scrolling, the tick on the shown
  file and none when it is no longer listed, and labels as names have them: "R&D.md" with its
  "&", a name with a line break or a turning mark with �, a long one cut in its middle;
- the menu not coming up when the viewer was hidden or the palette opened while a slow host
  listed the folder;
- a double-click on the name: its first click asks for the menu, so it doesn't select the
  name (left as it is; a drag still selects it);
- an ssh host: the folder listed through it, the listing kept 3 s, and the note when the host
  has dropped;
- a folder of thousands of files: how long it takes to list, over ssh above all, and the menu
  of 200 with how many more there are;
- a step from an HTML page or a PDF that has the keys.

From M7 step 5, hold: nothing here is by hand yet, since the app doesn't use hold until
commits 3 and 4. Not run: the Linux amd64 and macOS amd64 binaries (built only); hold over
ssh, and a connection that hangs rather than closes (the keepalive is checked with a client
that stops answering, not a network that drops); the keepalive over a slow link; a sockets
folder on NFS, where the start runs unlocked; the real agents; a second Mac on one session
(two clients in the tests). The step 4 spike's hold half, which compared a replay with a
terminal attached all along in xterm.js, went with the prototype; the app's own e2e takes that
over in commit 4.

From M7 step 4, the holder prototype (above). Not tried:
- the real Codex and Claude Code (stand-ins only);
- tmux over ssh: the test hosts have no tmux, and installing it is a package download; nor
  tmux older than 3.6b;
- nvim over ssh (the test hosts have no nvim);
- the Debian host and Linux on amd64 (hold was built for it, not run);
- the Mac asleep, a connection dropped by the network rather than a killed ssh (the drop was
  the local client killed), and sessions left for days;
- two windows on one session at different sizes;
- keys from the keyboard and a paste from the pasteboard (the spike typed one line with
  Playwright's keys, the rest through xterm.js's `input` and `paste`);
- the unicode11 addon.

From the usage counts (`usage.json`): the e2e counts a menu item clicked through
`tesseraTest.menus.click`, a context menu's, ⌘= sent with `sendInputEvent`, a click on the
sidebar's button, a palette command and a notification clicked as the test calls it, and checks
the file a little after and at quit. Not tried: a real key equivalent of the menu bar, which
should count as `key` by Electron's `triggeredByAccelerator` (`sendInputEvent` doesn't reach the
menu), nor one held down, which by Electron's API counts each repeat; the hold page's counts (its
intents' `key` and `mouse`, scroll mode and a search), checked as data in Vitest, not driven in
the app; the conversation page's Stop and answers by key and by button; a notification clicked
for real; links followed in a terminal, the viewer and a conversation.

Copy, Branch, Edit, ⌘F and Jump to the End in a conversation: checked in the app on This Mac
with the fake Codex (`test/e2e/conversation-actions.spec.ts`: a message and a block of code
copied into the recorded clipboard; ⌘F; Jump to the End; the last prompt edited and sent
again, the fake's record having the new prompt in the old one's place; an edit box kept as a
`tessera send` starts a turn, its changed text then in the composer; a branch from the first turn in
a new tab, the fake's copy having that turn only, and a prompt there), in the
demo page (`test/renderer/conversation.spec.ts`: what each asks of main, the notes where
Branch and Edit are chosen, agy with neither, ⌘G, Return and ⇧Return through the matches,
⌥⌘↑ and ⌥⌘↓, an untouched edit box closing with nothing put in the composer, and the real
reason it is held), against the fake through the link (`test/host/codex-link.test.ts`: a
drop refused, its answer lost, the program gone before or after it, and one carried out late,
the tab following Codex's record at the next prompt, edit or branch), in the store
(`test/app/conversations.test.ts`: a drop failing, or the link throwing, while a prompt waits,
the prompt then going), and in Vitest. Not tried:
- **A real Codex:** that `thread/fork` keeps the turn ids, as the fake does (if it doesn't,
  a branch is Codex's record alone, its commands and the app's notes left out, and its copy
  is checked by the turns' prompts); that fork and rollback answer with the turns, as the
  Thread schema says (the client reads the thread when they don't); a rollback on a thread
  whose turns changed files, the files staying; a fork of a thread whose record is long, or
  was compacted.
- **Whether Codex's rollback counts turns or prompts.** If its core counts prompts, dropping a
  turn with a prompt added as it ran (`turn/steer`) would drop only from that prompt in what
  the model remembers, while `thread/read` shows the whole turn gone; a turn with no prompt
  (a compaction) would drop one more. Until tried, Branch and Edit refuse a cut past such a
  turn (`evenCut`). The fake drops whole turns.
- **The branch's folder:** `thread/fork` sends no folder, so the branch works where Codex
  kept the thread's (its rollout's), which the app takes to be the tab's. Not checked with a
  real Codex, nor for a thread whose folder has moved.
- **A drop whose answer is lost or late** over a real ssh link: the fake carries out the
  rollback and answers with an error (`FAKE_CODEX_LOSE`), answers with an error and carries
  it out 300 ms later (`FAKE_CODEX_LATE`), exits before it (`FAKE_CODEX_EXIT_ON`) or after it
  unanswered (`FAKE_CODEX_EXIT_AFTER`); a real Codex timing out (60 s) isn't tried.
- **A record read just after a turn ends:** every Branch or Edit read of the record drops
  from the tab the end turns it lacks (`lateDropped`). If a real Codex's `thread/read` can lag
  a turn that has just ended, that turn would leave the tab until the next resume. The fake's
  record never lags.
- **By hand:** how Copy, Branch, Edit, the find field, its marks and the Jump button look in
  Day and Night; a refused Branch or Edit's tooltip; a real click's Copy reaching the Mac's
  clipboard (the test profile records it); a real ⌘F, ⌘G and ⌥⌘↑ from the keyboard, the
  e2e's being Playwright's; Space on a focused Copy (held, then let go), and VoiceOver
  pressing one, which may raise no input event and so be refused; an input method in the
  find field and the edit box.
- **Find while the agent writes:** the marks are made again 100 ms after a change, keeping
  the one shown; not tried, nor more than 1,000 matches ("1000+"), nor a match in a command
  opened after the search.
- **Over ssh,** where a branch's three requests are slow and a turn may start in between
  (the link then makes no branch, saying so).

**Previews and pictures in a conversation** (`conversation-preview.ts`,
`conversation-pictures.ts`): checked in Vitest, in the renderer's demo with stand-in schemes,
and in the app's e2e with the fake Codex's pictures and preview on This Mac; their pictures,
Day and Night, were looked at. Not tried:
- Pictures from an ssh host: the e2e reads them through This Mac's host only. A slow host's
  thumbnails as they come, and many large ones at once.
- A real Codex's images: `localImage` and `image` in a prompt (the app's composer attaches
  none), `imageView`, `imageGeneration` (saved or not) and an MCP tool's image are built from
  the schema and the fake, never seen from a real Codex.
- A preview's network: the e2e's server and UDP socket hear nothing from a page in its frame
  that tries fetch, an image, a WebSocket, a beacon, preconnect, a STUN server and a TURN server
  over TCP. Without `webRTCPolicy` and `pageProxy` they heard STUN over UDP and TURN's Allocate
  over TCP (tried in a plain Electron page too: CSP's `webrtc 'block'` changes nothing in
  Electron 45). Opened in the viewer, the same page gets only TURN's Allocate out (BACKLOG.md).
  A DNS lookup (`dns-prefetch`) can't be heard there.
- By hand: a real click on Preview, Code, Open in Viewer and a thumbnail; VoiceOver on the
  switch; a preview's page with focus, keys and text selection inside the frame; ⌘F, which
  doesn't search inside a preview.

**macOS Dictation** (agreed 2026-12-07: the app has no speech recognition of its own; it
relies on the system's). Not tried, as it needs a voice: Edit ▸ Start Dictation… shown (macOS
adds it to a menu named Edit); the Dictation key in the conversation's composer, its edit
box and find field, the palette, a sheet's fields, zellij's page and the hold page; what is
dictated arriving once, Return while it is still being composed not sending, and Chinese
and English mixed in one dictation.
