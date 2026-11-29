// 0.2's state.json, read and written again by 0.2's own types (Persistence.swift), for
// test/core/state-oracle.test.ts. Persistence.load and save use a fixed file in Application
// Support, so the decoder and encoder are set up here as they set them up.
// Input: a JSON array of file texts. Output: a JSON array of {text} or {error}.
import Foundation

let inputs = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [String]
let decoder = JSONDecoder()
decoder.dateDecodingStrategy = .iso8601
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
encoder.dateEncodingStrategy = .iso8601
var out: [[String: String]] = []
for text in inputs {
    do {
        let state = try decoder.decode(SavedState.self, from: Data(text.utf8))
        out.append(["text": String(decoding: try encoder.encode(state), as: UTF8.self)])
    } catch {
        out.append(["error": "\(error)"])
    }
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
