// `axline setup [client]`: register this install's MCP server in an agent's config.
//
// These files belong to the user and to the client, so: only our own entry changes (its command and args; its env and
// anything else stay), everything else in the file is kept byte for byte (comments in .jsonc and TOML included), a
// file that doesn't parse is refused, a backup goes next to the file, and the new file replaces the old in one rename.
// Environment values are never printed, from a config or from this process: only their names.
// Claude Code rewrites ~/.claude.json while it runs, so for it setup runs `claude mcp` instead of editing the file.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { applyEdits, findNodeAtLocation, modify, parse, parseTree, printParseErrorCode, type JSONPath, type ParseError } from "jsonc-parser";
import { binaryLine, ocuWarning, runsAxline, self, which } from "./self.ts";
import { versionLine } from "./version.ts";

export type Want = { command: string; args: string[] };
const NAME = "axline";
/** Server names this tool had before the rename (0.7 and earlier). */
const OLD_NAMES = ["ocu", "open-computer-use"];

/** A refusal: nothing was written. The message says why and what to do. */
export class SetupError extends Error {}

const sameWant = (a: Want | undefined, b: Want) =>
  !!a && a.command === b.command && a.args.length === b.args.length && a.args.every((x, i) => x === b.args[i]);
const show = (w: Want) => [w.command, ...w.args].map((s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`)).join(" ");

/**
 * An entry that came from this tool: it runs some axline binary, or bun with a checkout's core/src/mcp.ts (or cli.ts).
 * Checked by file name, so an `ocu` link to axline counts and iFurySt's ocu doesn't.
 */
export const ours = (w: Want, path = process.env.PATH) =>
  runsAxline(w.command, path) || (basename(w.command) === "bun" && /\/core\/src\/(mcp|cli)\.ts$/.test(w.args[0] ?? ""));
/** An entry under an old name, or one that runs `ocu`: it may be this tool from before the rename, or another program. */
const oldLooking = (key: string, w: Want | undefined) => OLD_NAMES.includes(key) || (!!w && basename(w.command) === "ocu");

/** What an edit does to a config file. `after === before` means there is nothing to write. */
export type Edit = {
  file: string;
  before?: string;       // the file as it is, undefined when it doesn't exist
  after: string;
  entry: string;         // where our entry is, e.g. mcpServers.axline
  previous?: Want;       // what the entry ran before, when it existed and differed
  kept: string[];        // what else the entry holds and keeps (env names only)
  renamed?: string;      // an old entry of ours that became the axline entry
  removed: string[];     // old entries of ours dropped because the axline entry replaces them
  notes: string[];       // things left alone that the user should know about
};

// ---------- JSON and JSONC ----------

/** How a client spells a server entry. */
type Shape = {
  get(v: unknown): Want | undefined;
  /** The fields to set on an existing entry, as [path inside the entry, value]. */
  fields(w: Want): [JSONPath, unknown][];
  fresh(w: Want): object;
  env: string;  // the field that holds environment variables
};
const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** mcpServers.<name> = {command, args, env}: Cursor, Claude Desktop, Gemini CLI, and Claude Code's own file. */
export const mcpServersShape: Shape = {
  get: (v) => (isObj(v) && typeof v.command === "string" ? { command: v.command, args: strings(v.args) ? v.args : [] } : undefined),
  fields: (w) => [[["command"], w.command], [["args"], w.args]],
  fresh: (w) => ({ command: w.command, args: w.args }),
  env: "env",
};
/** opencode: {type: "local", command: [cmd, ...args], environment}. */
export const opencodeShape: Shape = {
  get: (v) => (isObj(v) && strings(v.command) && v.command.length ? { command: v.command[0], args: v.command.slice(1) } : undefined),
  fields: (w) => [[["type"], "local"], [["command"], [w.command, ...w.args]]],
  fresh: (w) => ({ type: "local", command: [w.command, ...w.args] }),
  env: "environment",
};

/** Parse JSON with comments and trailing commas (what opencode and VS Code-style editors accept), or refuse. */
export function parseJsonc(text: string, file: string): unknown {
  const errors: ParseError[] = [];
  const v = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const e = errors[0], line = text.slice(0, e.offset).split("\n").length;
    throw new SetupError(`${file} does not parse (${printParseErrorCode(e.error)} on line ${line}), so setup left it alone. ` +
      `Fix it, or move it away to start a new one, and run setup again.`);
  }
  return v;
}

/** The file's own indentation unit and line ends, so inserted lines look like the rest. */
function formatting(text: string): { unit: string; eol: string } {
  const m = text.match(/\n([ \t]+)\S/);
  return { unit: m ? (m[1].includes("\t") ? "\t" : m[1]) : "  ", eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

/** A value on one line, as people write short arrays: ["/path", "mcp"]. */
const inline = (v: unknown): string => (Array.isArray(v) ? `[${v.map(inline).join(", ")}]` : JSON.stringify(v));

/**
 * Set (or with undefined, remove) the value at `path`, touching nothing outside it. jsonc-parser's own formatting
 * reformats every line an edit touches, which rewrote a neighbouring server that shared a line with the insertion
 * point (`"other": {...}, // keep`), so edits are made unformatted and only our own text is laid out here.
 */
function setJson(text: string, path: JSONPath, value: unknown): string {
  const edits = modify(text, path, value, {});
  if (value === undefined) return applyEdits(text, edits);
  const root = parse(text, [], { allowTrailingComma: true });
  if (at(root, path) !== undefined || edits.length !== 1) return applyEdits(text, edits.map((e) => ({ ...e, content: inline(value) })));
  // An insertion: the first missing key along the path goes into the deepest object that exists.
  let i = 0;
  while (i < path.length - 1 && isObj(at(root, path.slice(0, i + 1)))) i++;
  const nested = path.slice(i + 1).reduceRight<unknown>((v, k) => ({ [k as string]: v }), value);
  const { unit, eol } = formatting(text);
  const tree = parseTree(text, [], { allowTrailingComma: true });
  const box = path.slice(0, i).length ? findNodeAtLocation(tree!, path.slice(0, i)) : tree;
  const lineStart = text.lastIndexOf("\n", (box?.offset ?? 0) - 1) + 1;
  const base = text.slice(lineStart).match(/^[ \t]*/)![0], inner = base + unit;
  const [e] = edits;
  const body = JSON.stringify(nested, (_, v) => v, unit).replace(/\n/g, eol + inner)
    .replace(/\[\s*((?:"(?:[^"\\]|\\.)*"\s*,?\s*)*)\]/g, (a) => inline(JSON.parse(a)));  // short string arrays on one line
  const prop = `${eol}${inner}${JSON.stringify(path[i])}: ${body}`;
  // After the last entry, on its line: the rest of that line (its comma, a comment on it) stays with it.
  if (e.content.startsWith(",") && e.length === 0) {
    const nl = text.indexOf("\n", e.offset), end = nl < 0 ? text.length : text[nl - 1] === "\r" ? nl - 1 : nl;
    const m = text.slice(e.offset, end).match(/^\s*(,?)\s*(?:\/\/.*|\/\*(?:(?!\*\/).)*\*\/\s*)?$/);
    if (m) return applyEdits(text, [...(m[1] ? [] : [{ offset: e.offset, length: 0, content: "," }]), { offset: end, length: 0, content: prop }]);
  }
  const after = text.slice(e.offset + e.length).match(/^\s*\}/) ? eol + base : "";
  const content = `${e.content.startsWith(",") ? "," : ""}${prop}${after}`;
  return applyEdits(text, [{ ...e, content }]);
}

const at = (v: any, path: JSONPath) => path.reduce((o, k) => (isObj(o) ? o[k as string] : undefined), v);
const without = (v: any, paths: JSONPath[]) => {
  const c = structuredClone(v);
  for (const p of paths) { const parent = at(c, p.slice(0, -1)); if (isObj(parent)) delete parent[p.at(-1) as string]; }
  return c;
};
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * Whether `now` is `root` with only the entries at `gone` changed. Containers the edit had to create (mcpServers in a
 * new file) don't count as changes.
 */
function onlyOurs(now: unknown, root: unknown, gone: JSONPath[], where: JSONPath): boolean {
  const n = without(now, gone);
  for (let i = where.length; i > 0; i--) {
    const p = where.slice(0, i), parent = at(n, p.slice(0, -1));
    if (at(root, p) === undefined && isObj(parent) && isObj(parent[p.at(-1) as string]) && !Object.keys(parent[p.at(-1) as string]).length)
      delete parent[p.at(-1) as string];
  }
  return sameJson(n, without(root, gone));
}
/** An entry without the fields setup sets. */
const others = (v: unknown, shape: Shape) => without(v, shape.fields({ command: "", args: [] }).map(([p]) => p));
/** What an entry keeps besides command and args: field names, and for its env only the variable names. */
function keptOf(v: unknown, shape: Shape): string[] {
  if (!isObj(v)) return [];
  const managed = new Set(shape.fields({ command: "", args: [] }).map(([p]) => p[0]));
  return Object.keys(v).filter((k) => !managed.has(k))
    .map((k) => (k === shape.env && isObj(v[k]) ? `${k} (${Object.keys(v[k]).join(", ") || "empty"})` : k));
}

/**
 * Put our entry at container.axline in a JSON(C) config. An entry that runs something else has its command and args
 * replaced and keeps the rest. An old entry of ours (ocu, open-computer-use) becomes the axline entry when there is
 * none yet, and is removed when there is one. Old-looking entries that run another program are left alone, with a note.
 */
export function editJson(file: string, before: string | undefined, want: Want, shape: Shape,
  container: (root: Record<string, any>) => JSONPath, path = process.env.PATH): Edit {
  const text = before === undefined || !before.trim() ? "{}" : before;
  const root = parseJsonc(text, file);
  if (!isObj(root)) throw new SetupError(`${file} is not a JSON object, so setup left it alone.`);
  const where = container(root);
  const box = at(root, where);
  if (box !== undefined && !isObj(box)) throw new SetupError(`${file}: ${where.join(".")} is not an object, so setup left it alone.`);
  const servers: Record<string, unknown> = box ?? {};
  const entry = [...where, NAME];
  const edit: Edit = { file, before, after: before ?? "", entry: entry.join("."), kept: [], removed: [], notes: [] };

  const old: string[] = [];
  for (const [k, v] of Object.entries(servers)) {
    if (k === NAME) continue;
    const w = shape.get(v);
    if (oldLooking(k, w) && w && ours(w, path)) old.push(k);
    else if (oldLooking(k, w)) edit.notes.push(`"${k}" runs ${w ? show(w) : "something setup can't read"}, which is not axline; left alone.`);
    else if (w && ours(w, path)) edit.notes.push(`"${k}" also runs axline (${show(w)}); left alone. Two servers would drive the same desktop: remove one.`);
  }

  let out = text;
  const set = (p: JSONPath, v: unknown) => { out = setJson(out, p, v); };
  const current = servers[NAME];
  const cur = shape.get(current);
  if (current !== undefined) {
    if (!isObj(current)) throw new SetupError(`${file}: ${edit.entry} is not an object, so setup left it alone.`);
    edit.kept = keptOf(current, shape);
    if (!sameWant(cur, want)) { edit.previous = cur; for (const [p, v] of shape.fields(want)) set([...entry, ...p], v); }
    for (const k of old) { set([...where, k], undefined); edit.removed.push(k); }
  } else if (old.length) {
    const first = old[0];
    const merged: Record<string, unknown> = { ...(servers[first] as object) };
    for (const [p, v] of shape.fields(want)) merged[p[0] as string] = v;
    edit.renamed = first; edit.previous = shape.get(servers[first]); edit.kept = keptOf(servers[first], shape);
    set(entry, merged);
    for (const k of old) { set([...where, k], undefined); if (k !== first) edit.removed.push(k); }
  } else {
    set(entry, shape.fresh(want));
  }
  if (out === text) return edit;  // already right: nothing to write, not even a reformatted copy

  // Check the result before anyone writes it: our entry is what we meant, and nothing else moved.
  const now = parseJsonc(out, file);
  const gone = [...old, NAME].map((k) => [...where, k]);
  const was = edit.renamed ? servers[edit.renamed] : current;
  if (!sameWant(shape.get(at(now, entry)), want) || !onlyOurs(now, root, gone, where) ||
    (was !== undefined && !sameJson(others(at(now, entry), shape), others(was, shape))))
    throw new SetupError(`setup could not edit ${file} safely and left it alone; add the entry by hand (see docs/mcp.md).`);
  edit.after = before === undefined && !out.endsWith("\n") ? out + "\n" : out;
  return edit;
}

// ---------- TOML (Codex) ----------

/** One line of a TOML file, as far as setup needs: a table header's key path, and where a trailing comment starts. */
type Line = { text: string; header?: string[]; array?: boolean; key?: string; open: boolean; comment?: number };

/** A dotted key (`mcp_servers."axline"`) as its parts, or undefined when it isn't one. */
function keyPath(s: string): string[] | undefined {
  const parts: string[] = [];
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(\.|$)/y;
  let m: RegExpExecArray | null;
  while (re.lastIndex < s.length && (m = re.exec(s))) {
    parts.push(m[1] !== undefined ? JSON.parse(`"${m[1]}"`) : (m[2] ?? m[3]));
    if (!m[4]) return re.lastIndex >= s.length ? parts : undefined;
  }
  return parts.length && re.lastIndex >= s.length ? parts : undefined;
}

/**
 * Classify lines: table headers (outside multi-line values), top-level `key =` lines inside a table, and continuation
 * lines of a value that spans several (an array, an inline table, a multi-line string).
 */
function scanToml(text: string): Line[] {
  const lines: Line[] = [];
  let depth = 0, multi: string | undefined;
  for (const raw of text.split("\n")) {
    const l: Line = { text: raw, open: depth > 0 || !!multi };
    if (!l.open) {
      const h = raw.match(/^\s*(\[\[?)([^\[\]]+)(\]\]?)\s*(#.*)?\r?$/);
      if (h && h[1].length === h[3].length) {
        l.header = keyPath(h[2]); l.array = h[1] === "[[";
        lines.push(l); continue;
      }
      const k = raw.match(/^\s*((?:"(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_.-]+)+)\s*=/);
      if (k) l.key = keyPath(k[1].trim())?.join("\u0000");
    }
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (multi) { if (raw.startsWith(multi, i)) { i += 2; multi = undefined; } continue; }
      if (c === "#") { l.comment ??= i; break; }
      if (raw.startsWith('"""', i) || raw.startsWith("'''", i)) { multi = raw.slice(i, i + 3); i += 2; continue; }
      if (c === '"') { for (i++; i < raw.length && raw[i] !== '"'; i++) if (raw[i] === "\\") i++; continue; }
      if (c === "'") { i = raw.indexOf("'", i + 1); if (i < 0) i = raw.length; continue; }
      if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth = Math.max(0, depth - 1);
    }
    lines.push(l);
  }
  return lines;
}

const tomlString = (s: string) => JSON.stringify(s);  // a TOML basic string: same escapes as JSON for these characters
const tomlArray = (a: string[]) => `[${a.map(tomlString).join(", ")}]`;
const startsWith = (p: string[] | undefined, q: string[]) => !!p && p.length >= q.length && q.every((x, i) => p[i] === x);
const samePath = (p: string[] | undefined, q: string[]) => !!p && p.length === q.length && startsWith(p, q);

function parseToml(text: string, file: string): Record<string, any> {
  try { return Bun.TOML.parse(text) as Record<string, any>; } catch (e) {
    throw new SetupError(`${file} does not parse as TOML (${String((e as Error).message ?? e).split("\n")[0]}), so setup left it alone. ` +
      `Fix it, or move it away to start a new one, and run setup again.`);
  }
}

/** The index range [from, to) of a table's own lines, header included, or undefined when it has no header of its own. */
function tableRange(lines: Line[], path: string[]): [number, number] | undefined {
  const from = lines.findIndex((l) => !l.array && samePath(l.header, path));
  if (from < 0) return undefined;
  let to = from + 1;
  while (to < lines.length && !lines[to].header) to++;
  return [from, to];
}

/** [mcp_servers.axline] in Codex's config.toml, with the same rules as editJson. */
export function editToml(file: string, before: string | undefined, want: Want, path = process.env.PATH): Edit {
  const text = before ?? "";
  const root = parseToml(text, file);
  const box = root.mcp_servers;
  if (box !== undefined && !isObj(box)) throw new SetupError(`${file}: mcp_servers is not a table, so setup left it alone.`);
  const servers: Record<string, any> = box ?? {};
  const edit: Edit = { file, before, after: text, entry: `mcp_servers.${NAME}`, kept: [], removed: [], notes: [] };
  const get = mcpServersShape.get;

  const old: string[] = [];
  for (const [k, v] of Object.entries(servers)) {
    if (k === NAME) continue;
    const w = get(v);
    if (oldLooking(k, w) && w && ours(w, path)) old.push(k);
    else if (oldLooking(k, w)) edit.notes.push(`[mcp_servers.${k}] runs ${w ? show(w) : "something setup can't read"}, which is not axline; left alone.`);
    else if (w && ours(w, path)) edit.notes.push(`[mcp_servers.${k}] also runs axline (${show(w)}); left alone. Two servers would drive the same desktop: remove one.`);
  }

  let lines = scanToml(text);
  const byHand = (what: string) => new SetupError(`${file}: ${what} is written in a form setup doesn't edit (an inline table or dotted keys). ` +
    `Set its command to ${tomlString(want.command)} and args to ${tomlArray(want.args)} by hand.`);
  /** Drop a table and its subtables ([x], [x.env], [x.tools.y]). */
  const drop = (key: string) => {
    const p = ["mcp_servers", key];
    if (!lines.some((l) => samePath(l.header, p))) throw byHand(`[mcp_servers.${key}]`);
    const keep: Line[] = [];
    let skipping = false;
    for (const l of lines) { if (l.header) skipping = startsWith(l.header, p); if (!skipping) keep.push(l); }
    lines = keep;
  };
  /** Set command and args in the table at `p`, keeping a trailing comment on a line that is replaced. */
  const setFields = (p: string[]) => {
    const r = tableRange(lines, p);
    if (!r) throw byHand(`[${p.join(".")}]`);
    const assign = (key: string, value: string, after: number) => {
      const i = lines.findIndex((l, j) => j > r[0] && j < r[1] && !l.open && l.key === key);
      const line = `${key} = ${value}`;
      if (i < 0) { lines.splice(after + 1, 0, { text: line, open: false, key }); r[1]++; return after + 1; }
      let end = i + 1;
      while (end < r[1] && lines[end].open) end++;
      const last = lines[end - 1];
      const tail = end - 1 === i && last.comment !== undefined ? last.text.slice(last.comment).replace(/\r$/, "") : "";
      const indent = lines[i].text.match(/^\s*/)![0];
      const cr = lines[end - 1].text.endsWith("\r") ? "\r" : "";
      const spaced = tail ? `${last.text.slice(0, last.comment).match(/\s*$/)![0] || " "}${tail}` : "";
      lines.splice(i, end - i, { text: `${indent}${line}${spaced}${cr}`, open: false, key });
      r[1] -= end - i - 1;
      return i;
    };
    const c = assign("command", tomlString(want.command), r[0]);
    assign("args", tomlArray(want.args), c);
  };
  const join = () => lines.map((l) => l.text).join("\n");

  const current = servers[NAME];
  if (current !== undefined) {
    if (!isObj(current)) throw new SetupError(`${file}: mcp_servers.${NAME} is not a table, so setup left it alone.`);
    edit.kept = keptOf(current, mcpServersShape);
    const cur = get(current);
    if (!sameWant(cur, want)) { edit.previous = cur; setFields(["mcp_servers", NAME]); }
    for (const k of old) { drop(k); edit.removed.push(k); }
  } else if (old.length) {
    const [first, ...rest] = old;
    const p = ["mcp_servers", first];
    if (!lines.some((l) => samePath(l.header, p))) throw byHand(`[mcp_servers.${first}]`);
    // Rename the table and its subtables in place: [mcp_servers.ocu] -> [mcp_servers.axline], [mcp_servers.ocu.env] -> ...
    lines = lines.map((l) => {
      if (!startsWith(l.header, p)) return l;
      const sub = l.header!.slice(2).map((s) => (/^[A-Za-z0-9_-]+$/.test(s) ? s : tomlString(s)));
      const open = l.array ? "[[" : "[", close = l.array ? "]]" : "]";
      const comment = l.text.match(/\s*#.*$/)?.[0] ?? "";
      return { ...l, header: ["mcp_servers", NAME, ...l.header!.slice(2)], text: `${open}${["mcp_servers", NAME, ...sub].join(".")}${close}${comment}` };
    });
    edit.renamed = first; edit.previous = get(servers[first]); edit.kept = keptOf(servers[first], mcpServersShape);
    setFields(["mcp_servers", NAME]);
    for (const k of rest) { drop(k); edit.removed.push(k); }
  } else {
    const body = join();
    const sep = !body ? "" : body.endsWith("\n\n") ? "" : body.endsWith("\n") ? "\n" : "\n\n";
    lines = scanToml(`${body}${sep}[mcp_servers.${NAME}]\ncommand = ${tomlString(want.command)}\nargs = ${tomlArray(want.args)}\n`);
  }
  const out = join();
  if (out === text) return edit;

  let now: Record<string, any>;
  try { now = Bun.TOML.parse(out) as Record<string, any>; } catch { now = {}; }
  const gone = [...old, NAME].map((k) => ["mcp_servers", k]);
  const was = edit.renamed ? servers[edit.renamed] : current;
  if (!sameWant(get(now.mcp_servers?.[NAME]), want) || !onlyOurs(now, root, gone, ["mcp_servers"]) ||
    (was !== undefined && !sameJson(others(now.mcp_servers?.[NAME], mcpServersShape), others(was, mcpServersShape))))
    throw byHand(`mcp_servers`);
  edit.after = out;
  return edit;
}

// ---------- writing ----------

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");

/**
 * Write a config: a backup of the old file next to it (same permissions: configs hold keys), then the new text into a
 * temporary file in the same folder, renamed over the old one, so a crash leaves either file whole. A config that is
 * a link (a dotfiles repo, chezmoi) is written where the link points, and stays a link.
 * Returns the backup's path, or undefined for a new file.
 */
export function writeConfig(file: string, text: string, now = stamp()): string | undefined {
  let target = file, mode = 0o600, backup: string | undefined;
  if (existsSync(file)) {
    target = realpathSync(file);
    mode = statSync(target).mode & 0o777;
    backup = `${target}.axline-${now}.bak`;
    copyFileSync(target, backup);
    chmodSync(backup, mode);
  } else mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(target), `.${basename(target)}.axline-${process.pid}.tmp`);
  try {
    writeFileSync(tmp, text, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (e) { try { unlinkSync(tmp); } catch {} throw e; }
  return backup;
}

// ---------- clients ----------

export type Ctx = {
  home: string;
  env: Record<string, string | undefined>;
  cwd: string;
  which: (name: string) => string | undefined;
  exists: (p: string) => boolean;
  read: (p: string) => string | undefined;
  /** opencode's major version, when it is on PATH. */
  opencodeMajor: () => number | undefined;
};

export function realCtx(): Ctx {
  return {
    home: homedir(), env: process.env, cwd: process.cwd(), which: (n) => which(n), exists: existsSync,
    read: (p) => (existsSync(p) ? readFileSync(p, "utf8") : undefined),
    opencodeMajor: () => {
      const bin = which("opencode");
      if (!bin) return undefined;
      const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
      const m = r.stdout?.match(/(\d+)\.\d+/);
      return m ? Number(m[1]) : undefined;
    },
  };
}

type FileClient = {
  id: string; name: string; gui: boolean;
  file(c: Ctx): string;
  installed(c: Ctx): boolean;
  edit(c: Ctx, before: string | undefined, want: Want): Edit;
};

const opencodeFile = (c: Ctx) => {
  const dir = join(c.env.XDG_CONFIG_HOME || join(c.home, ".config"), "opencode");
  // The order opencode itself looks in (opencode.json, then opencode.jsonc), so the edit lands in the file it reads.
  return [join(dir, "opencode.json"), join(dir, "opencode.jsonc")].find(c.exists) ?? join(dir, "opencode.json");
};
/** Where opencode's servers go: where axline already is, else the form the file uses, else what the installed opencode writes. */
export const opencodeContainer = (major: () => number | undefined) => (root: Record<string, any>): JSONPath => {
  const mcp = root.mcp;
  if (!isObj(mcp)) return major() !== undefined && major()! >= 2 ? ["mcp", "servers"] : ["mcp"];
  if (isObj(mcp.servers) && NAME in mcp.servers) return ["mcp", "servers"];
  if (NAME in mcp) return ["mcp"];
  if (isObj(mcp.servers)) return ["mcp", "servers"];
  if (Object.entries(mcp).some(([k, v]) => k !== "servers" && isObj(v))) return ["mcp"];
  return major() !== undefined && major()! >= 2 ? ["mcp", "servers"] : ["mcp"];
};

const fileClients: FileClient[] = [
  {
    id: "codex", name: "Codex", gui: false,
    file: (c) => join(c.env.CODEX_HOME || join(c.home, ".codex"), "config.toml"),
    installed: (c) => !!c.which("codex") || c.exists(c.env.CODEX_HOME || join(c.home, ".codex")),
    edit: (c, before, want) => editToml(fileClients[0].file(c), before, want, c.env.PATH),
  },
  {
    id: "opencode", name: "opencode", gui: false,
    file: opencodeFile,
    installed: (c) => !!c.which("opencode") || c.exists(dirname(opencodeFile(c))),
    edit: (c, before, want) => {
      let major: number | undefined | null = null;
      const once = () => (major === null ? (major = c.opencodeMajor()) : major);
      return editJson(opencodeFile(c), before, want, opencodeShape, opencodeContainer(once), c.env.PATH);
    },
  },
  {
    id: "cursor", name: "Cursor", gui: true,
    file: (c) => join(c.home, ".cursor", "mcp.json"),
    installed: (c) => c.exists("/Applications/Cursor.app") || c.exists(join(c.home, "Applications/Cursor.app")) || c.exists(join(c.home, ".cursor")),
    edit: (c, before, want) => editJson(join(c.home, ".cursor", "mcp.json"), before, want, mcpServersShape, () => ["mcpServers"], c.env.PATH),
  },
  {
    id: "claude-desktop", name: "Claude Desktop", gui: true,
    file: (c) => join(c.home, "Library/Application Support/Claude/claude_desktop_config.json"),
    installed: (c) => c.exists("/Applications/Claude.app") || c.exists(join(c.home, "Applications/Claude.app")),
    edit: (c, before, want) => editJson(fileClients[3].file(c), before, want, mcpServersShape, () => ["mcpServers"], c.env.PATH),
  },
  {
    id: "gemini", name: "Gemini CLI", gui: false,
    file: (c) => join(c.env.GEMINI_CLI_HOME || c.home, ".gemini", "settings.json"),
    installed: (c) => !!c.which("gemini") || c.exists(join(c.env.GEMINI_CLI_HOME || c.home, ".gemini")),
    edit: (c, before, want) => editJson(fileClients[4].file(c), before, want, mcpServersShape, () => ["mcpServers"], c.env.PATH),
  },
];

/** Claude Code: its config file is read here, and changed only through `claude mcp`. */
export const claudeFile = (c: Ctx) => (c.env.CLAUDE_CONFIG_DIR ? join(c.env.CLAUDE_CONFIG_DIR, ".claude.json") : join(c.home, ".claude.json"));
export type Scope = "user" | "local" | "project";
export type ClaudePlan = { file: string; scope: Scope; previous?: Want; envNames: string[]; same: boolean; commands: string[][]; notes: string[] };

/** What `claude mcp` commands make Claude Code run this axline, at the given scope. */
export function planClaude(c: Ctx, want: Want, scope: Scope): ClaudePlan {
  const file = scope === "project" ? join(c.cwd, ".mcp.json") : claudeFile(c);
  const text = c.read(file);
  const root = text === undefined || !text.trim() ? {} : parseJsonc(text, file);
  if (!isObj(root)) throw new SetupError(`${file} is not a JSON object, so setup left it alone.`);
  const servers = (s: Scope): Record<string, unknown> =>
    (s === "local" ? at(root, ["projects", c.cwd, "mcpServers"]) : s === "user" || s === "project" ? root.mcpServers : undefined) ?? {};
  const cur = servers(scope)[NAME];
  const prev = mcpServersShape.get(cur);
  const envNames = isObj(cur) && isObj(cur.env) ? Object.keys(cur.env) : [];
  const plan: ClaudePlan = { file, scope, previous: prev, envNames, same: sameWant(prev, want), commands: [], notes: [] };
  if (!plan.same) {
    if (cur !== undefined) plan.commands.push(["mcp", "remove", NAME, "-s", scope]);
    const env = isObj(cur) && isObj(cur.env) ? Object.entries(cur.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : [];
    plan.commands.push(["mcp", "add", "-s", scope, NAME, ...env, "--", want.command, ...want.args]);
  }
  for (const s of ["local", "user"] as Scope[]) {
    if (s === scope || scope === "project") continue;
    const w = mcpServersShape.get(servers(s)[NAME]);
    if (w && !sameWant(w, want)) plan.notes.push(`Claude Code's ${s} config also has axline (${show(w)})` +
      `${s === "local" ? ` for ${c.cwd}, and it wins there` : ""}: \`claude mcp remove axline -s ${s}\` if it is out of date.`);
  }
  for (const [k, v] of Object.entries(servers(scope))) {
    const w = mcpServersShape.get(v);
    if (k !== NAME && oldLooking(k, w)) plan.notes.push(`"${k}" runs ${w ? show(w) : "something setup can't read"}` +
      `${w && ours(w, c.env.PATH) ? ", an old name for axline" : ", which is not axline"}; left alone. \`claude mcp remove ${k} -s ${scope}\` removes it.`);
  }
  return plan;
}
/** A `claude` command line as it may be shown: env values replaced by their names. */
export const showClaude = (args: string[]) =>
  ["claude", ...args.map((a, i) => (args[i - 1] === "-e" ? `${a.split("=")[0]}=…` : a))].map((s) => (/\s/.test(s) ? `'${s}'` : s)).join(" ");

export const CLIENTS: { id: string; name: string; gui: boolean }[] = [
  { id: "claude-code", name: "Claude Code", gui: false },
  ...fileClients.map(({ id, name, gui }) => ({ id, name, gui })),
];

/** Where to grant Accessibility for a client, and what to do next. */
export function afterwards(id: string): string {
  const c = CLIENTS.find((x) => x.id === id)!;
  if (c.gui) return `Next: quit and reopen ${c.name} so it starts the server. Grant ${c.name} itself Accessibility ` +
    `(System Settings > Privacy & Security > Accessibility), then quit and reopen it again. Screen Recording, in the ` +
    `same place, is needed only for screenshots.`;
  return `Next: start a new ${c.name} session. Grant Accessibility to the terminal app you run ${c.name} in ` +
    `(System Settings > Privacy & Security > Accessibility), and run \`axline doctor\` from that terminal to check.`;
}

/** One line per client for `axline setup` alone: installed or not, and whether it runs this axline. */
export function listClients(c: Ctx, want: Want): string[] {
  const row = (id: string, installed: boolean, s: string) => `  ${id.padEnd(16)}${(installed ? "installed" : "not found").padEnd(12)}${s}`;
  const rows: string[] = [];
  try {
    const p = planClaude(c, want, "user");
    rows.push(row("claude-code", !!c.which("claude"), p.same ? "set up" : p.previous ? `axline runs ${show(p.previous)}` : "no axline server"));
  } catch { rows.push(row("claude-code", !!c.which("claude"), `config doesn't parse: ${claudeFile(c)}`)); }
  for (const f of fileClients) {
    const file = f.file(c);
    let s: string;
    try {
      const e = f.edit(c, c.read(file), want);
      s = e.before !== undefined && e.after === e.before ? "set up"
        : e.renamed ? `under its old name "${e.renamed}"`
        : e.previous ? `axline runs ${show(e.previous)}` : "no axline server";
    } catch { s = `config doesn't parse: ${file}`; }
    rows.push(row(f.id, f.installed(c), s));
  }
  return rows;
}

export type Io = { out: (s: string) => void; confirm: (q: string) => boolean; tty: boolean; run: (bin: string, args: string[]) => number };

const USAGE = `usage: axline setup [${CLIENTS.map((c) => c.id).join(" | ")}] [--yes] [--scope user|local|project]
  with no client: list the clients, whether each is installed, and whether it runs this axline`;

/** `axline setup ...`. Returns the exit code. */
export function setup(argv: string[], c: Ctx = realCtx(), io: Io = realIo(), want: Want = self()): number {
  const yes = argv.includes("--yes") || argv.includes("-y");
  const si = argv.indexOf("--scope");
  const scope = (si >= 0 ? argv[si + 1] : "user") as Scope;
  const rest = argv.filter((a, i) => !a.startsWith("-") && (si < 0 || i !== si + 1));
  const id = rest[0];
  io.out(versionLine());
  io.out(binaryLine());
  const warn = ocuWarning(c.env.PATH);
  if (warn) io.out(warn);
  io.out(`server command: ${show(want)}`);
  io.out("");
  if (!id) { for (const r of listClients(c, want)) io.out(r); io.out(""); io.out(USAGE); return 0; }
  const client = CLIENTS.find((x) => x.id === id);
  if (!client || rest.length > 1) { io.out(USAGE); return 2; }
  if (!["user", "local", "project"].includes(scope)) { io.out(USAGE); return 2; }
  const ask = (q: string) => {
    if (yes) return true;
    if (!io.tty) { io.out("nothing written: not a terminal, so setup can't ask. Run it again with --yes to go ahead."); return false; }
    return io.confirm(q);
  };

  try {
    if (id === "claude-code") {
      const p = planClaude(c, want, scope);
      for (const n of p.notes) io.out(`note: ${n}`);
      if (p.same) { io.out(`Claude Code (${scope} scope) already runs this axline; nothing changed.`); io.out(afterwards(id)); return 0; }
      const bin = c.which("claude");
      if (!bin) {
        io.out(`claude is not on PATH, so setup can't add the server. With Claude Code installed, run:`);
        for (const a of p.commands) io.out(`  ${showClaude(a)}`);
        return 1;
      }
      if (p.previous) io.out(`Claude Code's axline server (${scope} scope) runs ${show(p.previous)}; it will run ${show(want)}.`);
      if (p.envNames.length) io.out(`It keeps its environment variables: ${p.envNames.join(", ")}.`);
      io.out("setup will run:");
      for (const a of p.commands) io.out(`  ${showClaude(a)}`);
      if (!ask("Run these commands?")) { io.out("nothing changed."); return 1; }
      for (const a of p.commands) {
        const code = io.run(bin, a);
        if (code !== 0) { io.out(`${showClaude(a)} failed (exit ${code}).`); return 1; }
      }
      io.out(`Claude Code now runs this axline (${scope} scope). Check with: claude mcp list`);
      io.out(afterwards(id));
      return 0;
    }

    const f = fileClients.find((x) => x.id === id)!;
    const file = f.file(c);
    const e = f.edit(c, c.read(file), want);
    for (const n of e.notes) io.out(`note: ${n}`);
    if (e.after === e.before) { io.out(`${f.name} already runs this axline (${file}); nothing changed.`); io.out(afterwards(id)); return 0; }
    if (!f.installed(c)) io.out(`note: ${f.name} doesn't seem to be installed here; the config is written anyway.`);
    io.out(`${e.before === undefined ? "will create" : "will change"} ${file}:`);
    if (e.renamed) io.out(`  rename ${e.renamed} (${e.previous ? show(e.previous) : "?"}) to ${e.entry}, running ${show(want)}`);
    else if (e.previous) io.out(`  ${e.entry}: runs ${show(e.previous)}; will run ${show(want)}`);
    else io.out(`  add ${e.entry}, running ${show(want)}`);
    if (e.kept.length) io.out(`  keeps: ${e.kept.join("; ")}`);
    for (const k of e.removed) io.out(`  remove ${k}, an old name for axline (the axline entry replaces it)`);
    io.out(`  nothing else in the file changes${e.before !== undefined ? "; the old file is kept as a backup next to it" : ""}.`);
    if (!ask("Write it?")) { io.out("nothing written."); return 1; }
    const backup = writeConfig(file, e.after);
    io.out(`written: ${file}${backup ? ` (backup: ${backup})` : ""}`);
    if (id === "codex") io.out("Check with: codex mcp list");
    if (id === "opencode") io.out("Check with: opencode mcp list");
    io.out(afterwards(id));
    return 0;
  } catch (err) {
    if (err instanceof SetupError) { io.out(err.message); return 1; }
    throw err;
  }
}

function realIo(): Io {
  return {
    out: (s) => console.log(s),
    tty: !!process.stdin.isTTY && !!process.stdout.isTTY,
    confirm: (q) => ["y", "yes"].includes((prompt(`${q} [y/N]`) ?? "").trim().toLowerCase()),
    run: (bin, args) => spawnSync(bin, args, { stdio: "inherit" }).status ?? 1,
  };
}
