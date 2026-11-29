// The 0.2 oracle: answers calls into 0.2's ZMCore, compiled from its sources, so the
// TypeScript port can be compared with it on many inputs (test/oracle/README.md).
import Foundation

func str(_ a: Any) -> String { a as! String }
func int(_ a: Any) -> Int { (a as! NSNumber).intValue }
func strs(_ a: Any) -> [String] { a as! [String] }
func opt(_ a: Any) -> Any { a is NSNull ? NSNull() : a }
func orNull(_ v: Any?) -> Any { v ?? NSNull() }

func toolJSON(_ t: HostSetup.ToolState) -> [String: String] {
    switch t {
    case .onPath: return ["kind": "onPath"]
    case .offPath(let p): return ["kind": "offPath", "path": p]
    case .missing: return ["kind": "missing"]
    }
}

func paneJSON(_ p: AgentPane) -> [String: Any] {
    ["session": p.session, "paneID": p.paneID, "tabID": p.tabID, "tabPosition": p.tabPosition, "tabName": p.tabName,
     "agent": p.agent, "state": p.state.rawValue, "message": p.message, "kind": orNull(p.kind), "seen": p.seen,
     "focused": p.focused, "cwd": orNull(p.cwd), "changedAt": orNull(p.changedAt?.timeIntervalSince1970),
     "attentionNews": p.attentionNews, "topic": orNull(p.topic), "label": p.label]
}

func commandJSON(_ c: CLICommand) -> [String: Any] {
    switch c {
    case .help(let x): return ["kind": "help", "command": orNull(x)]
    case .context: return ["kind": "context"]
    case .sessions: return ["kind": "sessions"]
    case .agents(let w): return ["kind": "agents", "waiting": w]
    case .go(let t): return ["kind": "go", "target": t]
    case .open(let t): return ["kind": "open", "target": t]
    case .new(let f, let go): return ["kind": "new", "folder": f, "go": go]
    case .tab(let a, let i, let p, let go): return ["kind": "tab", "agent": orNull(a), "in": orNull(i), "prompt": orNull(p), "go": go]
    case .send(let t, let text, let enter): return ["kind": "send", "target": t, "text": text, "enter": enter]
    case .read(let t, let lines, let full): return ["kind": "read", "target": t, "lines": orNull(lines), "full": full]
    case .wait(let t, let timeout): return ["kind": "wait", "target": t, "timeout": timeout]
    case .seen(let t): return ["kind": "seen", "target": orNull(t)]
    case .quit(let x): return ["kind": "quit", "session": x]
    case .delete(let x): return ["kind": "delete", "session": x]
    }
}
func resultJSON<T>(_ r: Result<T, CLIProblem>, _ f: (T) -> Any) -> Any {
    switch r {
    case .success(let v): return ["ok": true, "value": f(v)]
    case .failure(let e): return ["ok": false, "message": e.message]
    }
}
func hostsArg(_ a: Any) -> [CLI.Host] { (a as! [[String]]).map { CLI.Host(name: $0[0], home: $0[1]) } }
func sessionsArg(_ a: Any) -> [CLI.Session] { (a as! [[Any]]).map { CLI.Session(host: int($0[0]), name: str($0[1])) } }
func date(_ a: Any) -> Date? { a is NSNull ? nil : Date(timeIntervalSince1970: (a as! NSNumber).doubleValue) }
func agentRows(_ a: Any) -> [CLI.AgentRow] {
    (a as! [[Any]]).map { CLI.AgentRow(id: str($0[0]), agent: str($0[1]), state: str($0[2]), waiting: $0[3] as! Bool,
                                       since: $0[4] is NSNull ? nil : str($0[4]), label: str($0[5]), message: str($0[6])) }
}
func sessionRows(_ a: Any) -> [CLI.SessionRow] {
    (a as! [[Any]]).map { r in CLI.SessionRow(id: str(r[0]), host: str(r[1]), folder: r[2] is NSNull ? nil : str(r[2]), status: str(r[3]),
        agents: (r[4] as! [[Any]]).map { CLI.SessionRow.Agent(pane: int($0[0]), agent: str($0[1]), state: str($0[2])) }) }
}
func spotJSON(_ s: PaneSpot) -> [String: Any] {
    ["x": s.x, "y": s.y, "width": s.width, "height": s.height, "cwd": orNull(s.cwd), "focused": s.focused, "floating": s.floating]
}
func outcomeJSON(_ o: AgentWait.Outcome?) -> Any {
    switch o {
    case nil: return NSNull()
    case .state(let s): return ["kind": "state", "state": s.rawValue]
    case .gone: return ["kind": "gone"]
    case .notAgent: return ["kind": "notAgent"]
    }
}

func answer(_ fn: String, _ a: [Any]) -> Any {
    switch fn {
    case "shq": return shq(str(a[0]))
    case "sessions": return ZellijOutput.sessions(str(a[0])).map { ["name": $0.name, "exited": $0.exited, "created": $0.created] }
    case "createdToken": return orNull(ZellijOutput.createdToken(str(a[0])).map { ["name": $0.name, "token": $0.token] })
    case "portInStatus": return orNull(ZellijOutput.port(inStatus: str(a[0])))
    case "version": return orNull(ZellijOutput.version(str(a[0])).map { [$0.0, $0.1, $0.2] })
    case "keyValues": return ZellijOutput.keyValues(str(a[0]))
    case "nameForDisplayPath": return SessionName.name(forDisplayPath: str(a[0]))
    case "displayPathForName": return orNull(SessionName.displayPath(forName: str(a[0])))
    case "abbreviate": return SessionName.abbreviate(str(a[0]), home: str(a[1]))
    case "expand": return SessionName.expand(str(a[0]), home: str(a[1]))
    case "normalize": return SessionName.normalize(str(a[0]))
    case "problemWithDisplayPath": return orNull(SessionName.problem(withDisplayPath: str(a[0])))
    case "urlPathComponent": return SessionName.urlPathComponent(forName: str(a[0]))
    case "fuzzyScore": return orNull(Fuzzy.score(str(a[0]), str(a[1])))
    case "fuzzyTerms": return orNull(Fuzzy.terms(str(a[0]), primary: str(a[1]), text: str(a[2])))
    case "ghostText": return orNull(Ghost.text(typed: str(a[0]), completed: a[1] is NSNull ? nil : str(a[1])))
    case "parsePaletteInput":
        let p = PaletteInput.parse(str(a[0]))
        let mode: String = switch p.mode { case .goTo: "goTo"; case .command: "command"; case .help: "help" }
        return ["mode": mode, "query": p.query, "argument": orNull(p.argument)]
    case "splitTyped": let s = FolderCompletion.split(str(a[0])); return ["parent": s.parent, "leaf": s.leaf]
    case "listed": return FolderCompletion.listed(str(a[0]))
    case "matches": return FolderCompletion.matches(strs(a[0]), leaf: str(a[1]))
    case "tab": return orNull(FolderCompletion.tab(str(a[0]), matches: strs(a[1])))
    case "target": return FolderCompletion.target(str(a[0]), matches: strs(a[1]), picked: a[2] is NSNull ? nil : int(a[2]))
    case "mayHoldSecrets": return PathPreview.mayHoldSecrets(str(a[0]))
    case "previewWindow": let w = PathPreview.window(line: a[0] is NSNull ? nil : int(a[0])); return [w.lowerBound, w.upperBound]
    case "linesScript": return PathPreview.linesScript(str(a[0]), int(a[1])...int(a[2]))
    case "previewLines": return PathPreview.lines(str(a[0]))
    case "previewEntries":
        let list = (a[0] as! [[Any]]).map { (name: str($0[0]), isDirectory: $0[1] as! Bool) }
        let e = PathPreview.entries(list, limit: int(a[1]))
        return ["shown": e.shown.map { ["name": $0.name, "isDirectory": $0.isDirectory] }, "more": e.more]
    case "modeScript": return PathPreview.modeScript(PathPreview.Mode(rawValue: str(a[0]))!)
    case "sshCommand": return SetupPrompt.sshCommand(str(a[0]))
    case "fillSetupPrompt":
        let f = SetupPrompt.Facts(host: str(a[1]), ssh: a[2] is NSNull ? nil : str(a[2]), system: str(a[3]), zsh: str(a[4]))
        return SetupPrompt.fill(a[0] is NSNull ? SetupPrompt.defaultTemplate : str(a[0]), f)
    case "writeConfig": HostSetup.writtenBy = str(a[0]); return HostSetup.preferredShell + HostSetup.writeConfig
    case "cliScript": return HostSetup.cliScript
    case "writeCLI": return HostSetup.writeCLI
    case "socketPath": return HostSetup.socketPath(home: str(a[0]), via: str(a[1]))
    case "prepareSocket": return HostSetup.prepareSocket(str(a[0]))
    case "zellijTarget": return orNull(HostSetup.zellijTarget(system: str(a[0])))
    case "installZellij": return HostSetup.installZellij
    case "installZellijFromInput": return HostSetup.installZellijFromInput(target: str(a[0]), sha256: str(a[1]))
    case "installAgent": return HostSetup.installAgent(HostSetup.agents[int(a[0])])
    case "tools": return HostSetup.tools
    case "parseTools": return HostSetup.parseTools(str(a[0])).mapValues(toolJSON)
    case "agentForNewTab":
        let found = (a[1] as! [String: [String: String]]).mapValues { t -> HostSetup.ToolState in
            switch t["kind"]! { case "onPath": .onPath; case "offPath": .offPath(t["path"]!); default: .missing }
        }
        return orNull(HostSetup.agentForNewTab(last: str(a[0]), found: found))
    case "probe": return HostScripts.probe
    case "ensureWebServer": HostSetup.writtenBy = str(a[1]); return HostScripts.ensureWebServer(zellij: str(a[0]))
    case "freshToken": return HostScripts.freshToken(zellij: str(a[0]), revoking: a[1] is NSNull ? nil : str(a[1]))
    case "revokeToken": return HostScripts.revokeToken(zellij: str(a[0]), name: str(a[1]))
    case "listSessions": return HostScripts.listSessions(zellij: str(a[0]))
    case "resolveFolder": return HostScripts.resolveFolder(str(a[0]))
    case "createSession":
        HostSetup.writtenBy = str(a[3])
        return HostScripts.createSession(zellij: str(a[0]), name: str(a[1]), folder: str(a[2]))
    case "terminalEnvironment": return HostScripts.terminalEnvironment
    case "shareSession": return HostScripts.shareSession(zellij: str(a[0]), name: str(a[1]))
    case "waitForClient": return HostScripts.waitForClient(zellij: str(a[0]), session: str(a[1]))
    case "killSession": return HostScripts.killSession(zellij: str(a[0]), name: str(a[1]))
    case "deleteSession": return HostScripts.deleteSession(zellij: str(a[0]), name: str(a[1]))
    case "listFolders": return HostScripts.listFolders(str(a[0]))
    case "agentTitle": return Agents.title(for: str(a[0]))
    case "agentIn": return orNull(Agents.agent(in: str(a[0])))
    case "agentInCommand": return orNull(Agents.agent(inCommand: str(a[0])))
    case "agentInTitle": return orNull(Agents.agent(inTitle: str(a[0])))
    case "topicInTitle": return orNull(Agents.topic(inTitle: str(a[0]), agent: str(a[1]), tabName: str(a[2]), folders: strs(a[3])))
    case "tabLabel": return Agents.tabLabel(str(a[0]), agent: str(a[1]))
    case "labeled":
        let panes = (a[0] as! [[Any]]).enumerated().map { i, x in
            AgentPane(session: "s", paneID: i, tabID: 0, tabPosition: 0, tabName: str(x[1]), agent: str(x[0]), state: .idle,
                      message: "", kind: nil, seen: false, focused: false, cwd: nil, topic: x[2] is NSNull ? nil : str(x[2]))
        }
        return Agents.labeled(panes).map(\.label)
    case "listPanesScript": return Agents.listPanesScript(zellij: str(a[0]), sessions: strs(a[1]))
    case "splitSessions": return Agents.splitSessions(str(a[0])).map { ["session": $0.session, "json": $0.json, "tabs": $0.tabs] }
    case "watchedTabs": return orNull(Agents.watchedTabs(str(a[0])).map { $0.sorted() })
    case "parsePanes": return orNull(Agents.parse(session: str(a[0]), json: str(a[1]))?.map(paneJSON))
    case "focusScript": return Agents.focusScript(zellij: str(a[0]), session: str(a[1]), tabID: int(a[2]), paneID: int(a[3]))
    case "markSeenScript": return Agents.markSeenScript(zellij: str(a[0]), session: str(a[1]), paneID: int(a[2]))
    case "newTabScript": return Agents.newTabScript(zellij: str(a[0]), session: str(a[1]), name: str(a[2]), folder: a[3] is NSNull ? nil : str(a[3]))
    case "newestShellPane": return orNull(Agents.newestShellPane(named: str(a[0]), json: str(a[1])))
    case "typeScript": return Agents.typeScript(zellij: str(a[0]), session: str(a[1]), paneID: int(a[2]), text: str(a[3]))
    case "decodeForm": return Form.decode(str(a[0])).map { [$0.0, $0.1] }
    case "requestFromForm":
        let r = CLIRequest(form: (a[0] as! [[String]]).map { ($0[0], $0[1]) })
        return ["args": r.args, "via": r.via, "session": r.session, "pane": r.pane, "cwd": r.cwd, "stdin": orNull(r.stdin)]
    case "parseHTTP":
        switch MiniHTTP.parse(Data((a[0] as! [NSNumber]).map { $0.uint8Value })) {
        case .incomplete: return ["kind": "incomplete"]
        case .bad(let m): return ["kind": "bad", "message": m]
        case .request(let r): return ["kind": "request", "request": ["method": r.method, "path": r.path, "headers": r.headers, "body": [UInt8](r.body)]]
        }
    case "httpResponse": return [UInt8](MiniHTTP.response(CLIReply(status: int(a[0]), body: str(a[1]))))
    case "reply": return CLIReply(status: 200, body: str(a[0])).body
    case "parseCLI": return resultJSON(CLI.parse(strs(a[0]))) { ["command": commandJSON($0.command), "json": $0.json] }
    case "helpText": return CLI.help(a[0] is NSNull ? nil : str(a[0]))
    case "handle": return CLI.handle(str(a[0]))
    case "via": return CLI.via(for: UUID(uuidString: str(a[0]))!)
    case "targetID": return CLI.id(host: CLI.Host(name: str(a[0]), home: "/"), session: str(a[1]), pane: a[2] is NSNull ? nil : int(a[2]))
    case "splitHost": let r = CLI.splitHost(str(a[0]), hosts: hostsArg(a[1])); return ["host": orNull(r.host), "rest": r.rest]
    case "absolutePath": return CLI.absolute(str(a[0]), home: str(a[1]), cwd: a[2] is NSNull ? nil : str(a[2]))
    case "standardize": return CLI.standardize(str(a[0]))
    case "resolveTarget":
        let here = a[3] as! [Any]
        let place = CLI.Place(host: here[0] is NSNull ? nil : int(here[0]), session: here[1] is NSNull ? nil : str(here[1]), cwd: here[2] is NSNull ? nil : str(here[2]))
        return resultJSON(CLI.resolve(str(a[0]), hosts: hostsArg(a[1]), sessions: sessionsArg(a[2]), here: place)) { ["session": $0.session, "pane": orNull($0.pane)] }
    case "ago": return CLI.ago(date(a[0]), now: date(a[1])!)
    case "table": return CLI.table(a[0] as! [[String]])
    case "agentsJSON": return CLI.json(agentRows(a[0]))
    case "sessionsJSON": return CLI.json(sessionRows(a[0]))
    case "contextJSON":
        let c = (a[0] as! [Any]).map { $0 is NSNull ? nil : str($0) }
        return CLI.json(CLI.Context(host: c[0], session: c[1], pane: c[2], cwd: c[3], app: c[4]!))
    case "contextText":
        let c = (a[0] as! [Any]).map { $0 is NSNull ? nil : str($0) }
        return CLI.contextText(CLI.Context(host: c[0], session: c[1], pane: c[2], cwd: c[3], app: c[4]!))
    case "iso": return orNull(CLI.iso(date(a[0])))
    case "agentsText": return CLI.agentsText(agentRows(a[0]), now: date(a[1])!)
    case "sessionsText": return CLI.sessionsText(sessionRows(a[0]))
    case "screen": return CLI.screen(str(a[0]), lines: a[1] is NSNull ? nil : int(a[1]))
    case "waitLine": return CLI.waitLine(id: str(a[0]), state: AgentPane.State(rawValue: str(a[1]))!, message: str(a[2]))
    case "startLine": return CLI.startLine(agent: str(a[0]), prompt: a[1] is NSNull ? nil : str(a[1]))
    case "agentWait":
        var w = AgentWait(start: date(a[0])!, initial: a[1] is NSNull ? nil : AgentPane.State(rawValue: str(a[1]))!)
        return (a[2] as! [[Any]]).map { st in
            outcomeJSON(w.step(st[0] is NSNull ? nil : AgentPane.State(rawValue: str(st[0]))!, changedAt: date(st[1]), now: date(st[2])!))
        }
    case "paneSend": return PaneScripts.send(zellij: str(a[0]), session: str(a[1]), pane: int(a[2]), text: str(a[3]), enter: a[4] as! Bool)
    case "paneRead": return PaneScripts.read(zellij: str(a[0]), session: str(a[1]), pane: int(a[2]), full: a[3] as! Bool)
    case "paneFocus": return PaneScripts.focus(zellij: str(a[0]), session: str(a[1]), pane: int(a[2]))
    case "channelLoop": return ShellChannelProtocol.loop
    case "channelRequest": return [UInt8](ShellChannelProtocol.request(str(a[0])))
    case "channelParse":
        var p = ShellChannelProtocol.Parser()
        return (a[0] as! [[Any]]).map { chunk -> Any in
            let answers = p.feed(Data(chunk.map { UInt8(int($0)) }))
            return ["ready": p.isReady, "answers": answers.map { ["status": Int($0.status), "out": [UInt8]($0.out), "err": [UInt8]($0.err)] }] as [String: Any]
        }
    case "placeScript": return Transfer.placeScript(a[0] is NSNull ? .temporary : .folder(str(a[0])))
    case "catScript": return Transfer.catScript(str(a[0]))
    case "tarScript": return Transfer.tarScript(str(a[0]))
    case "sizeScript": return Transfer.sizeScript(str(a[0]))
    case "freeName":
        let taken = Set(strs(a[1]))
        return Transfer.freeName(str(a[0])) { taken.contains($0) }
    case "focusedPaneScript": return FocusedPane.script(zellij: str(a[0]), session: str(a[1]))
    case "parseFocusedPane":
        let c: (x: Int, y: Int)? = a[2] is NSNull ? nil : (x: int((a[2] as! [Any])[0]), y: int((a[2] as! [Any])[1]))
        guard let f = FocusedPane.parse(str(a[0]), session: str(a[1]), cursor: c) else { return NSNull() }
        return ["id": f.id, "kind": f.kind.rawValue, "cwd": orNull(f.cwd), "command": orNull(f.command)] as [String: Any]
    case "placeFor":
        guard let k = a[0] as? String else { return "temporary" }
        let place = Transfer.place(for: FocusedPane(id: 1, kind: FocusedPane.Kind(rawValue: k)!, cwd: a[1] is NSNull ? nil : str(a[1]), command: nil))
        if case .folder(let path) = place { return path }
        return "temporary"
    case "escapedPath": return ShellText.escaped(str(a[0]))
    case "typedPaths": return ShellText.typed(strs(a[0]))
    case "fileKind":
        let k = FileKind.of(path: str(a[0]))
        let name: String
        switch k {
        case .markdown: name = "markdown"
        case .html: name = "html"
        case .image: name = "image"
        case .pdf: name = "pdf"
        case .directory: name = "directory"
        case .binary: name = "binary"
        case .code(let l): name = "code:" + l
        }
        return [name, k.isText] as [Any]
    case "pathToken":
        let t = PathToken(str(a[0]))
        return ["path": t.path, "line": orNull(t.line), "column": orNull(t.column)] as [String: Any]
    case "escapeHTML": return MarkdownHTML.escape(str(a[0]))
    case "escapeAttribute": return MarkdownHTML.attr(str(a[0]))
    case "statScript": return FileScripts.stat(str(a[0]))
    case "readScript": return FileScripts.read(str(a[0]), limit: int(a[1]))
    case "readWithinScript": return FileScripts.readWithin(str(a[0]), root: str(a[1]), limit: int(a[2]))
    case "isWithin": return FileScripts.isWithin(str(a[0]), root: str(a[1]))
    case "listScript": return FileScripts.list(str(a[0]))
    case "existScript": return FileScripts.exist(strs(a[0]))
    case "editScript": return FileScripts.edit(zellij: str(a[0]), session: str(a[1]), path: str(a[2]), line: a[3] is NSNull ? nil : int(a[3]))
    case "parsePaneSpots": return PaneSpot.parse(str(a[0])).map(spotJSON)
    case "foldersAt": return PaneSpot.folders(at: int(a[0]), row: int(a[1]), in: PaneSpot.parse(str(a[2])))
    default: return ["error": "unknown fn \(fn)"]
    }
}

let input = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let cases = try! JSONSerialization.jsonObject(with: input) as! [[String: Any]]
let results = cases.map { c in answer(c["fn"] as! String, c["args"] as! [Any]) }
let out = try! JSONSerialization.data(withJSONObject: results, options: [.sortedKeys, .fragmentsAllowed])
FileHandle.standardOutput.write(out)
