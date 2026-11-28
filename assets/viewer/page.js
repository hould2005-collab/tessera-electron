/* exported renderCode, highlightBlocks, imageView */
// The viewer pages' own script, inline under the page's nonce (src/core/viewer-page.ts): a small
// highlighter (comments, strings, numbers, keywords, types, calls; enough to read code
// comfortably, not a parser), and what the code and image pages do.
const KEYWORDS = {
  common: "if else for while do return break continue switch case default try catch finally throw new delete in of is as import export from class struct enum interface extends implements public private protected static const let var function func fn def async await yield true false null nil none None True False self this super",
  swift: "guard defer where extension protocol init deinit subscript typealias associatedtype inout some any override mutating nonisolated actor throws rethrows lazy weak unowned final open internal fileprivate repeat",
  python: "elif lambda with pass global nonlocal assert and or not raise del print",
  ts: "type namespace declare readonly keyof typeof instanceof void undefined abstract",
  js: "typeof instanceof void undefined",
  go: "package go chan select defer map range type interface struct goto fallthrough",
  rust: "pub mod use crate impl trait mut ref match loop move unsafe dyn where type Self",
  c: "int char float double long short unsigned signed void sizeof typedef union extern volatile register auto goto include define ifdef ifndef endif",
  cpp: "namespace template typename virtual operator friend using constexpr nullptr std auto noexcept",
  java: "package abstract synchronized volatile transient native instanceof void boolean int long",
  kotlin: "fun val object companion data sealed when inline reified suspend internal open override lateinit",
  shell: "then fi esac elif done do in function local export source alias unset echo printf cd set shift exit eval exec readonly",
  ruby: "def end module elsif unless until begin rescue ensure yield nil require attr_accessor do then",
  lua: "local function end then elseif repeat until not and or nil",
  sql: "select from where insert into update delete create table drop alter join left right inner outer on group by order limit as and or not null values set primary key index",
  yaml: "", json: "", toml: "", css: "important", html: "", text: "", diff: "",
};
const ALIASES = { javascript: "js", jsx: "js", typescript: "ts", tsx: "ts", py: "python", sh: "shell", bash: "shell", zsh: "shell",
  console: "shell", rs: "rust", golang: "go", "c++": "cpp", hpp: "cpp", objc: "c", objectivec: "c", kt: "kotlin", rb: "ruby",
  yml: "yaml", html: "html", xml: "html", vue: "html", svelte: "html", scss: "css", less: "css", jsonc: "json" };
const HASH = new Set(["python", "shell", "ruby", "yaml", "toml", "r", "nix", "perl", "julia", "elixir"]);
const DASH = new Set(["sql", "lua", "haskell"]);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function tokenize(code, lang) {
  lang = ALIASES[lang] || lang || "text";
  if (lang === "text") return [["", code]];
  if (lang === "diff") return code.split(/(?<=\n)/).map((l) => [l[0] === "+" ? "da" : l[0] === "-" ? "dd" : l.startsWith("@@") ? "dh" : "", l]);
  const words = new Set(((KEYWORDS[lang] ?? "") + " " + (lang === "json" || lang === "yaml" || lang === "toml" || lang === "html" ? "true false null" : KEYWORDS.common)).split(/\s+/).filter(Boolean));
  const comment = HASH.has(lang) ? "#[^\\n]*" : DASH.has(lang) ? "--[^\\n]*" : lang === "html" ? "<!--[\\s\\S]*?-->" : lang === "css" ? "\\/\\*[\\s\\S]*?\\*\\/" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
  const strings = '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'' + (["js", "ts", "go", "shell", "kotlin"].includes(lang) ? "|`(?:\\\\.|[^`\\\\])*`" : "");
  const re = new RegExp("(" + comment + ")|(" + strings + ")|(\\b(?:0x[0-9a-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b)|([A-Za-z_$@][\\w$]*)(\\s*\\()?|(" + (lang === "html" ? "<\\/?[A-Za-z][\\w:-]*|\\/?>" : "[{}()\\[\\];,]") + ")", "g");
  const out = [];
  let last = 0, m;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(["", code.slice(last, m.index)]);
    if (m[1]) out.push(["c", m[1]]);
    else if (m[2]) out.push(["s", m[2]]);
    else if (m[3]) out.push(["n", m[3]]);
    else if (m[4]) {
      const w = m[4];
      const cls = words.has(w) ? "k" : m[5] ? "f" : /^[A-Z][a-z0-9]/.test(w) && lang !== "yaml" ? "t" : (lang === "yaml" || lang === "toml") && /^\s*:|^\s*=/.test(code.slice(re.lastIndex, re.lastIndex + 3)) ? "p" : "";
      out.push([cls, w]);
      if (m[5]) out.push(["", m[5]]);
    } else if (m[6]) out.push([lang === "html" ? "k" : "", m[6]]);
    last = re.lastIndex;
  }
  if (last < code.length) out.push(["", code.slice(last)]);
  return out;
}

// Tokens to lines of HTML (a token may span lines).
function toLines(tokens) {
  const lines = [""];
  for (const [cls, text] of tokens) {
    const parts = text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push("");
      if (part) lines[lines.length - 1] += cls ? `<span class="${cls}">${esc(part)}</span>` : esc(part);
    });
  }
  return lines;
}

function renderCode(text, lang, target) {
  const big = text.length > 600000;
  const lines = toLines(big ? [["", text]] : tokenize(text, lang));
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const el = document.getElementById("code");
  el.innerHTML = lines.map((l, i) => `<div class="ln${i + 1 === target ? " target" : ""}" id="L${i + 1}"><span class="no">${i + 1}</span><span class="tx">${l || " "}</span></div>`).join("");
  if (target) document.getElementById("L" + target)?.scrollIntoView({ block: "center" });
}

function highlightBlocks() {
  for (const code of document.querySelectorAll("pre code")) {
    const lang = ([...code.classList].find((c) => c.startsWith("language-")) || "").slice(9).toLowerCase();
    if (!lang) continue;
    code.innerHTML = toLines(tokenize(code.textContent, lang)).join("\n");
  }
}

function imageView() {
  const img = document.getElementById("img"), frame = document.getElementById("frame"), size = document.getElementById("size");
  img.addEventListener("load", () => { size.textContent = img.naturalWidth + " × " + img.naturalHeight; });
  img.addEventListener("error", () => { size.textContent = "Can't show this image"; });
  img.addEventListener("click", () => frame.classList.toggle("actual"));
}
