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
    default: return ["error": "unknown fn \(fn)"]
    }
}

let input = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let cases = try! JSONSerialization.jsonObject(with: input) as! [[String: Any]]
let results = cases.map { c in answer(c["fn"] as! String, c["args"] as! [Any]) }
let out = try! JSONSerialization.data(withJSONObject: results, options: [.sortedKeys, .fragmentsAllowed])
FileHandle.standardOutput.write(out)
