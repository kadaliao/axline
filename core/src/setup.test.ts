// axline setup: edits of other programs' config files, the running binary's path, the guide.
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guide, SETUP_PART } from "./guide.ts";
import { instructions, visionConfigured } from "./instructions.ts";
import { ocuWarning, runsAxline, stablePath } from "./self.ts";
import {
  editJson, editToml, mcpServersShape, opencodeContainer, opencodeShape, planClaude, setup, SetupError, showClaude, writeConfig,
  type Ctx, type Io,
} from "./setup.ts";

const want = { command: "/opt/homebrew/opt/axline/bin/axline", args: ["mcp"] };
const SECRET = "sk-THIS-MUST-NOT-BE-PRINTED";
const tmp = () => mkdtempSync(join(tmpdir(), "axline-setup-"));
const servers = () => ["mcpServers"];
const json = (file: string, before: string | undefined, path?: string) => editJson(file, before, want, mcpServersShape, servers, path);

describe("JSON configs (Cursor, Claude Desktop, Gemini)", () => {
  test("a new file gets just our entry; a second run changes nothing", () => {
    const e = json("/x/mcp.json", undefined);
    expect(JSON.parse(e.after)).toEqual({ mcpServers: { axline: { command: want.command, args: ["mcp"] } } });
    expect(e.after.endsWith("\n")).toBe(true);
    const again = json("/x/mcp.json", e.after);
    expect(again.after).toBe(e.after);
    expect(again.before).toBe(e.after);
  });

  test("other servers, comments and the file's own indentation stay byte for byte", () => {
    const before = `{\n    // my servers\n    "mcpServers": {\n        "other": { "command": "/bin/echo", "args": ["hi"] }, // keep\n    },\n    "theme": "dark"\n}\n`;
    const e = json("/x/settings.json", before);
    expect(e.after.startsWith(`{\n    // my servers\n    "mcpServers": {\n        "other": { "command": "/bin/echo", "args": ["hi"] }, // keep\n`)).toBe(true);
    expect(e.after).toContain(`\n        "axline": {\n            "command": "${want.command}"`);
    expect(e.after.endsWith(`    "theme": "dark"\n}\n`)).toBe(true);
    expect(json("/x/settings.json", e.after).after).toBe(e.after);
  });

  test("an axline entry that runs something else: command and args change, env and the rest stay", () => {
    const before = JSON.stringify({ mcpServers: { axline: { command: "/old/axline", args: ["mcp", "--x"], env: { AXLINE_OVERLAY: "0", AXLINE_API_KEY: SECRET }, disabled: false } } }, null, 2);
    const e = json("/x/mcp.json", before);
    expect(JSON.parse(e.after).mcpServers.axline).toEqual({ command: want.command, args: ["mcp"], env: { AXLINE_OVERLAY: "0", AXLINE_API_KEY: SECRET }, disabled: false });
    expect(e.previous).toEqual({ command: "/old/axline", args: ["mcp", "--x"] });
    expect(e.kept).toEqual(["env (AXLINE_OVERLAY, AXLINE_API_KEY)", "disabled"]);
    expect(JSON.stringify([e.kept, e.notes, e.previous, e.entry])).not.toContain(SECRET);
  });

  test("a file that doesn't parse is refused", () => {
    expect(() => json("/x/mcp.json", `{"mcpServers": {"a": }`)).toThrow(SetupError);
    expect(() => json("/x/mcp.json", `{"mcpServers": {"a": }`)).toThrow(/does not parse .* line 1/);
    expect(() => json("/x/mcp.json", `[1, 2]`)).toThrow(/not a JSON object/);
    expect(() => json("/x/mcp.json", `{"mcpServers": []}`)).toThrow(/mcpServers is not an object/);
  });

  test("an empty file counts as {}", () => {
    expect(JSON.parse(json("/x/mcp.json", "\n").after).mcpServers.axline.command).toBe(want.command);
  });
});

describe("old names (ocu, open-computer-use)", () => {
  // A fake install: .../share/axline/axline, an old ocu link to it, and another program's ocu.
  const fake = () => {
    const d = tmp();
    mkdirSync(join(d, "share/axline"), { recursive: true });
    mkdirSync(join(d, "other"));
    writeFileSync(join(d, "share/axline/axline"), "", { mode: 0o755 });
    symlinkSync(join(d, "share/axline/axline"), join(d, "share/ocu"));
    writeFileSync(join(d, "other/ocu"), "", { mode: 0o755 });
    return d;
  };

  test("an old entry of ours becomes the axline entry, keeping its env", () => {
    const d = fake();
    const before = JSON.stringify({ mcpServers: { ocu: { command: join(d, "share/ocu"), args: ["mcp"], env: { OCU_OVERLAY: "0" } }, keep: { command: "/bin/x" } } }, null, 2);
    const e = json("/x/mcp.json", before, "");
    expect(e.renamed).toBe("ocu");
    expect(JSON.parse(e.after).mcpServers).toEqual({ keep: { command: "/bin/x" }, axline: { command: want.command, args: ["mcp"], env: { OCU_OVERLAY: "0" } } });
    expect(e.kept).toEqual(["env (OCU_OVERLAY)"]);
  });

  test("with an axline entry already there, the old one is removed", () => {
    const d = fake();
    const before = JSON.stringify({ mcpServers: { axline: want, "open-computer-use": { command: "bun", args: ["/src/open-computer-use/core/src/mcp.ts"] } } });
    const e = json("/x/mcp.json", before, "");
    expect(e.removed).toEqual(["open-computer-use"]);
    expect(JSON.parse(e.after).mcpServers).toEqual({ axline: want });
    void d;
  });

  test("an ocu that is another program is left alone, with a note", () => {
    const d = fake();
    const before = JSON.stringify({ mcpServers: { "open-computer-use": { command: "ocu", args: ["mcp"] } } });
    const e = json("/x/mcp.json", before, join(d, "other"));
    expect(JSON.parse(e.after).mcpServers["open-computer-use"]).toEqual({ command: "ocu", args: ["mcp"] });
    expect(e.notes[0]).toMatch(/"open-computer-use" runs ocu mcp, which is not axline; left alone/);
    // The same bare ocu, with PATH finding our link first: ours.
    expect(json("/x/mcp.json", before, join(d, "share")).renamed).toBe("open-computer-use");
  });

  test("another key that runs axline is noted, not touched", () => {
    const before = JSON.stringify({ mcpServers: { mac: { command: "bun", args: ["/a/axline/core/src/mcp.ts"] } } });
    const e = json("/x/mcp.json", before, "");
    expect(e.notes[0]).toMatch(/"mac" also runs axline/);
    expect(JSON.parse(e.after).mcpServers.mac).toEqual({ command: "bun", args: ["/a/axline/core/src/mcp.ts"] });
  });
});

describe("opencode", () => {
  const oc = (before: string | undefined, major?: number) =>
    editJson("/x/opencode.jsonc", before, want, opencodeShape, opencodeContainer(() => major));

  test("comments and trailing commas stay; the entry is a command array", () => {
    const before = `{\n  // keep me\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": {\n    "other": { "type": "local", "command": ["x"], }, /* and me */\n  },\n}\n`;
    const e = oc(before);
    expect(e.entry).toBe("mcp.axline");
    expect(e.after.startsWith(`{\n  // keep me\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": {\n    "other": { "type": "local", "command": ["x"], }, /* and me */\n`)).toBe(true);
    expect(e.after.endsWith(`/* and me */\n    "axline": {\n      "type": "local",\n      "command": ["${want.command}", "mcp"]\n    }\n  },\n}\n`)).toBe(true);
    expect(oc(e.after).after).toBe(e.after);
  });

  test("the form the file uses, else the one the installed opencode writes", () => {
    expect(oc(`{"mcp": {"servers": {"a": {"type": "local", "command": ["x"]}}}}`, 1).entry).toBe("mcp.servers.axline");
    expect(oc(`{"mcp": {"a": {"type": "local", "command": ["x"]}}}`, 2).entry).toBe("mcp.axline");
    expect(oc(`{"mcp": {"axline": {"type": "local", "command": ["x"]}, "servers": {}}}`, 2).entry).toBe("mcp.axline");
    expect(oc(`{}`, 2).entry).toBe("mcp.servers.axline");
    expect(oc(`{}`, 1).entry).toBe("mcp.axline");
    expect(oc(`{}`, undefined).entry).toBe("mcp.axline");
  });

  test("an existing entry keeps environment and enabled", () => {
    const e = oc(JSON.stringify({ mcp: { axline: { type: "local", command: ["/old", "mcp"], environment: { AXLINE_MODEL: SECRET }, enabled: true } } }));
    expect(JSON.parse(e.after).mcp.axline).toEqual({ type: "local", command: [want.command, "mcp"], environment: { AXLINE_MODEL: SECRET }, enabled: true });
    expect(e.kept).toEqual(["environment (AXLINE_MODEL)", "enabled"]);
  });
});

describe("Codex config.toml", () => {
  const toml = (before: string | undefined, path = "") => editToml("/x/config.toml", before, want, path);
  const base = `# top comment\nmodel = "o3" # inline\n\n[mcp_servers.other]\ncommand = "/bin/echo" # trailing\nargs = ["a"]\n`;

  test("appends our table; comments and other servers stay; a second run changes nothing", () => {
    const e = toml(base);
    expect(e.after).toBe(`${base}\n[mcp_servers.axline]\ncommand = "${want.command}"\nargs = ["mcp"]\n`);
    expect(toml(e.after).after).toBe(e.after);
    expect(Bun.TOML.parse(e.after)).toMatchObject({ model: "o3", mcp_servers: { other: { command: "/bin/echo" }, axline: want } });
  });

  test("a new file", () => {
    expect(toml(undefined).after).toBe(`[mcp_servers.axline]\ncommand = "${want.command}"\nargs = ["mcp"]\n`);
  });

  test("an axline table that runs something else: command and args change in place, comments and env stay", () => {
    const before = `${base}\n[mcp_servers.axline] # ours\ncommand = "/old/axline"   # was the old path\nargs = [\n  "mcp",\n  "--x",\n]\nstartup_timeout_sec = 20\n\n[mcp_servers.axline.env]\nAXLINE_API_KEY = "${SECRET}"\n\n[after]\nx = 1\n`;
    const e = toml(before);
    expect(e.after).toBe(`${base}\n[mcp_servers.axline] # ours\ncommand = "${want.command}"   # was the old path\nargs = ["mcp"]\nstartup_timeout_sec = 20\n\n[mcp_servers.axline.env]\nAXLINE_API_KEY = "${SECRET}"\n\n[after]\nx = 1\n`);
    expect(e.kept).toEqual(["startup_timeout_sec", "env (AXLINE_API_KEY)"]);
    expect(JSON.stringify([e.kept, e.notes, e.previous])).not.toContain(SECRET);
    expect(toml(e.after).after).toBe(e.after);
  });

  test("missing args is added after command", () => {
    expect(toml(`[mcp_servers.axline]\ncommand = "/old"\n`).after).toBe(`[mcp_servers.axline]\ncommand = "${want.command}"\nargs = ["mcp"]\n`);
  });

  test("an old [mcp_servers.ocu] of ours is renamed with its subtables", () => {
    const d = tmp();
    writeFileSync(join(d, "axline"), "", { mode: 0o755 });
    symlinkSync(join(d, "axline"), join(d, "ocu"));
    const before = `[mcp_servers.ocu]\ncommand = "${join(d, "ocu")}"\nargs = ["mcp"]\n\n[mcp_servers.ocu.env]\nOCU_OVERLAY = "0"\n`;
    const e = toml(before);
    expect(e.renamed).toBe("ocu");
    expect(e.after).toBe(`[mcp_servers.axline]\ncommand = "${want.command}"\nargs = ["mcp"]\n\n[mcp_servers.axline.env]\nOCU_OVERLAY = "0"\n`);
  });

  test("refused: a file that doesn't parse, and an entry setup can't edit in place", () => {
    expect(() => toml(`[mcp_servers.axline\ncommand = 1`)).toThrow(/does not parse as TOML/);
    expect(() => toml(`mcp_servers = { axline = { command = "/old", args = [] } }\n`)).toThrow(/inline table or dotted keys/);
    expect(() => toml(`mcp_servers = { other = { command = "/x" } }\n`)).toThrow(/inline table or dotted keys/);
    expect(() => toml(`mcp_servers = 3\n`)).toThrow(/not a table/);
  });

  test("a header-looking line inside a multi-line value is not a table", () => {
    const before = `[mcp_servers.axline]\ncommand = "/old"\nargs = [\n["not a header"]\n]\n`;
    expect(() => toml(before)).not.toThrow();
  });
});

describe("writing", () => {
  test("a backup with the same mode, an atomic replace, and nothing else left behind", () => {
    const d = tmp(), f = join(d, "c.json");
    writeFileSync(f, "old", { mode: 0o600 });
    const backup = writeConfig(f, "new", "20261214-120000")!;
    expect(readFileSync(f, "utf8")).toBe("new");
    expect(readFileSync(backup, "utf8")).toBe("old");
    expect(backup).toBe(`${realpathSync(f)}.axline-20261214-120000.bak`);
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(readdirSync(d).sort()).toEqual(["c.json", "c.json.axline-20261214-120000.bak"]);
  });
  test("a config that is a link is written where it points and stays a link", () => {
    const d = tmp(), real = join(d, "dotfiles.json"), link = join(d, "c.json");
    writeFileSync(real, "old");
    symlinkSync(real, link);
    writeConfig(link, "new", "s");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe("new");
  });
  test("a new file creates its folder and has no backup", () => {
    const d = tmp(), f = join(d, "a/b/c.json");
    expect(writeConfig(f, "x")).toBeUndefined();
    expect(readFileSync(f, "utf8")).toBe("x");
  });
});

/** A scratch HOME, and an io that records what setup prints. */
function harness(opts: { tty?: boolean; answer?: boolean; files?: Record<string, string>; which?: Record<string, string> } = {}) {
  const home = tmp();
  for (const [p, t] of Object.entries(opts.files ?? {})) { mkdirSync(join(home, p, ".."), { recursive: true }); writeFileSync(join(home, p), t); }
  const printed: string[] = [], ran: string[][] = [];
  const c: Ctx = {
    home, env: { PATH: "" }, cwd: join(home, "proj"),
    which: (n) => opts.which?.[n], exists: existsSync,
    read: (p) => (existsSync(p) ? readFileSync(p, "utf8") : undefined), opencodeMajor: () => undefined,
  };
  const io: Io = { out: (s) => printed.push(s), tty: opts.tty ?? false, confirm: () => opts.answer ?? false, run: (bin, a) => { ran.push([bin, ...a]); return 0; } };
  return { home, c, io, printed, ran, run: (...argv: string[]) => setup(argv, c, io, want) };
}

describe("axline setup", () => {
  test("not a terminal and no --yes: nothing written", () => {
    const h = harness();
    expect(h.run("cursor")).toBe(1);
    expect(existsSync(join(h.home, ".cursor/mcp.json"))).toBe(false);
    expect(h.printed.join("\n")).toContain("--yes");
  });
  test("asked and declined: nothing written", () => {
    const h = harness({ tty: true, answer: false });
    expect(h.run("gemini")).toBe(1);
    expect(existsSync(join(h.home, ".gemini/settings.json"))).toBe(false);
  });
  test("--yes writes with a backup; a second run writes nothing; values are never printed", () => {
    const h = harness({ files: { ".codex/config.toml": `# mine\n[mcp_servers.axline]\ncommand = "/old"\nargs = []\n[mcp_servers.axline.env]\nAXLINE_API_KEY = "${SECRET}"\n` } });
    expect(h.run("codex", "--yes")).toBe(0);
    const after = readFileSync(join(h.home, ".codex/config.toml"), "utf8");
    expect(after).toContain(`command = "${want.command}"`);
    expect(after).toContain(SECRET);
    expect(readdirSync(join(h.home, ".codex")).filter((f) => f.endsWith(".bak"))).toHaveLength(1);
    const out = h.printed.join("\n");
    expect(out).toContain("keeps: env (AXLINE_API_KEY)");
    expect(out).not.toContain(SECRET);
    h.printed.length = 0;
    expect(h.run("codex", "--yes")).toBe(0);
    expect(readFileSync(join(h.home, ".codex/config.toml"), "utf8")).toBe(after);
    expect(h.printed.join("\n")).toContain("nothing changed");
    expect(readdirSync(join(h.home, ".codex")).filter((f) => f.endsWith(".bak"))).toHaveLength(1);
  });
  test("a file that doesn't parse: refused and untouched", () => {
    const bad = `{"mcpServers": {,}`;
    const h = harness({ files: { ".cursor/mcp.json": bad } });
    expect(h.run("cursor", "--yes")).toBe(1);
    expect(readFileSync(join(h.home, ".cursor/mcp.json"), "utf8")).toBe(bad);
    expect(readdirSync(join(h.home, ".cursor"))).toEqual(["mcp.json"]);
    expect(h.printed.join("\n")).toMatch(/does not parse/);
  });
  test("opencode follows XDG_CONFIG_HOME and takes opencode.jsonc when that is the file there", () => {
    const h = harness({ files: { "xdg/opencode/opencode.jsonc": `{\n  // hi\n}\n` } });
    h.c.env.XDG_CONFIG_HOME = join(h.home, "xdg");
    expect(h.run("opencode", "--yes")).toBe(0);
    const t = readFileSync(join(h.home, "xdg/opencode/opencode.jsonc"), "utf8");
    expect(t).toContain("// hi");
    expect(existsSync(join(h.home, "xdg/opencode/opencode.json"))).toBe(false);
  });
  test("the list names every client", () => {
    const h = harness({ files: { ".cursor/mcp.json": JSON.stringify({ mcpServers: { axline: want } }) } });
    expect(h.run()).toBe(0);
    const out = h.printed.join("\n");
    for (const id of ["claude-code", "codex", "opencode", "cursor", "claude-desktop", "gemini"]) expect(out).toContain(id);
    expect(out).toMatch(/cursor +installed +set up/);
    expect(out).toMatch(/codex +not found +no axline server/);
  });
  test("unknown client: usage", () => {
    expect(harness().run("vim")).toBe(2);
  });
});

describe("Claude Code", () => {
  test("adds at user scope by default, through claude mcp", () => {
    const h = harness({ which: { claude: "/bin/claude" } });
    expect(h.run("claude-code", "--yes")).toBe(0);
    expect(h.ran).toEqual([["/bin/claude", "mcp", "add", "-s", "user", "axline", "--", want.command, "mcp"]]);
  });
  test("already there: no command runs", () => {
    const h = harness({ which: { claude: "/bin/claude" }, files: { ".claude.json": JSON.stringify({ mcpServers: { axline: { type: "stdio", ...want, env: {} } } }) } });
    expect(h.run("claude-code", "--yes")).toBe(0);
    expect(h.ran).toEqual([]);
  });
  test("another path: remove, then add again with its env; only names are shown", () => {
    const h = harness({ which: { claude: "/bin/claude" }, files: { ".claude.json": JSON.stringify({ mcpServers: { axline: { command: "/old", args: ["mcp"], env: { AXLINE_API_KEY: SECRET } } } }) } });
    expect(h.run("claude-code", "--yes")).toBe(0);
    expect(h.ran[0]).toEqual(["/bin/claude", "mcp", "remove", "axline", "-s", "user"]);
    expect(h.ran[1]).toEqual(["/bin/claude", "mcp", "add", "-s", "user", "axline", "-e", `AXLINE_API_KEY=${SECRET}`, "--", want.command, "mcp"]);
    expect(h.printed.join("\n")).not.toContain(SECRET);
    expect(h.printed.join("\n")).toContain("-e AXLINE_API_KEY=…");
  });
  test("CLAUDE_CONFIG_DIR, local scope, and notes about the other scope and old names", () => {
    const h = harness();
    const cfg = join(h.home, "cfg");
    mkdirSync(cfg);
    writeFileSync(join(cfg, ".claude.json"), JSON.stringify({ mcpServers: { axline: { command: "/old", args: [] }, ocu: { command: "/x/ocu", args: ["mcp"] } }, projects: { [h.c.cwd]: { mcpServers: {} } } }));
    h.c.env.CLAUDE_CONFIG_DIR = cfg;
    const p = planClaude(h.c, want, "user");
    expect(p.file).toBe(join(cfg, ".claude.json"));
    expect(p.notes.join("\n")).toMatch(/"ocu" runs \/x\/ocu mcp, which is not axline; left alone/);
    const l = planClaude(h.c, want, "local");
    expect(l.commands).toEqual([["mcp", "add", "-s", "local", "axline", "--", want.command, "mcp"]]);
    expect(l.notes[0]).toMatch(/user config also has axline/);
  });
  test("no claude on PATH: the command to run, nothing else", () => {
    const h = harness();
    expect(h.run("claude-code")).toBe(1);
    expect(h.printed.join("\n")).toContain(`claude mcp add -s user axline -- ${want.command} mcp`);
  });
  test("showClaude hides values", () => {
    expect(showClaude(["mcp", "add", "x", "-e", "K=v", "--", "/a b"])).toBe("claude mcp add x -e K=… -- '/a b'");
  });
});

describe("which binary", () => {
  test("a Homebrew Cellar path becomes the opt link that leads to it", () => {
    const real = "/opt/homebrew/Cellar/axline/0.8.0/libexec/axline";
    const links: Record<string, string> = { "/opt/homebrew/opt/axline/bin/axline": real, "/opt/homebrew/opt/axline/libexec/axline": real };
    expect(stablePath(real, (p) => links[p] ?? (p === real ? real : undefined))).toBe("/opt/homebrew/opt/axline/bin/axline");
    expect(stablePath("/opt/homebrew/Cellar/bun/1.4.5/bin/bun", (p) => (p.includes("/opt/bun/bin/bun") ? "/opt/homebrew/Cellar/bun/1.4.5/bin/bun" : undefined)))
      .toBe("/opt/homebrew/opt/bun/bin/bun");
    // An older Cellar version that opt no longer points at: keep the real path.
    expect(stablePath("/opt/homebrew/Cellar/axline/0.7.0/libexec/axline", (p) => links[p])).toBe("/opt/homebrew/Cellar/axline/0.7.0/libexec/axline");
    expect(stablePath("/Users/me/.local/share/axline/axline", () => undefined)).toBe("/Users/me/.local/share/axline/axline");
  });
  test("an ocu on PATH that isn't axline is warned about", () => {
    const d = tmp();
    mkdirSync(join(d, "a")); mkdirSync(join(d, "b"));
    writeFileSync(join(d, "a/axline"), "", { mode: 0o755 });
    symlinkSync(join(d, "a/axline"), join(d, "a/ocu"));
    writeFileSync(join(d, "b/ocu"), "", { mode: 0o755 });
    expect(ocuWarning(join(d, "a"))).toBeUndefined();
    expect(ocuWarning(join(d, "b"))).toMatch(/ocu on your PATH .* is not axline, most likely iFurySt's/);
    expect(ocuWarning(`${join(d, "a")}:${join(d, "b")}`)).toBeUndefined();  // the first on PATH counts
    expect(ocuWarning("")).toBeUndefined();
    expect(runsAxline(join(d, "a/ocu"))).toBe(true);
    expect(runsAxline("ocu", join(d, "b"))).toBe(false);
  });
});

describe("guide", () => {
  test("is the MCP instructions plus the setup part, with and without vision", () => {
    for (const v of [false, true]) {
      const g = guide(v);
      expect(g).toContain(`\n\n${instructions(v)}\n\n${SETUP_PART}\n`);
    }
    expect(instructions(true)).toContain("click_visual{target}");
    expect(instructions(false)).not.toContain("click_visual");
  });
  test("mcp.ts sends the same text: its instructions come from instructions()", () => {
    const src = readFileSync(join(import.meta.dir, "mcp.ts"), "utf8");
    expect(src).toContain("const INSTRUCTIONS = instructions(hasVision);");
    expect(src).toContain("{ instructions: INSTRUCTIONS }");
    expect(src).toContain("const hasVision = visionConfigured();");
    expect(src).not.toContain("The loop:");
  });
  test("vision is configured under either name or with a StepFun key", () => {
    expect([{}, { AXLINE_VISION_API_KEY: "k" }, { OCU_VISION_API_KEY: "k" }, { STEPFUN_API_KEY: "k" }].map((e) => visionConfigured(e)))
      .toEqual([false, true, true, true]);
  });
  test("short enough to read in one go", () => {
    expect(SETUP_PART.length).toBeLessThan(1200);
  });
});
