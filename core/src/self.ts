// Which axline is running, and the command that starts its MCP server: what `axline setup` writes into a client's
// config and what `axline doctor` and `axline setup` print. Also the check for an `ocu` on PATH that is another program.
import { accessSync, constants, realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

/** A path's resolved file, or undefined when it doesn't exist. */
export const resolved = (p: string): string | undefined => { try { return realpathSync(p); } catch { return undefined; } };

/**
 * The release binary is a compiled Bun executable: its modules live in Bun's virtual /$bunfs and process.argv[1] is
 * "/$bunfs/root/<name>". From a checkout, Bun.main is the real cli.ts (or mcp.ts).
 */
export const isCompiled = (main = Bun.main) => main.startsWith("/$bunfs/");

/**
 * A path to `real` that survives upgrades. In a compiled binary process.execPath is the resolved file, not the link it
 * was started through (Bun 1.4.5: started as opt/axline/bin/axline, it reports the Cellar's libexec/axline), and
 * Homebrew's Cellar/<formula>/<version> folder goes away with the next upgrade. So a Cellar path becomes the formula's
 * opt link, bin/<name> first (what Homebrew puts on PATH), when that leads to the same file. bun from Homebrew too.
 */
export function stablePath(real: string, resolve: (p: string) => string | undefined = resolved): string {
  const m = real.match(/^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/);
  if (!m) return real;
  const [, prefix, formula, rest] = m;
  for (const p of [join(prefix, "opt", formula, "bin", basename(real)), join(prefix, "opt", formula, rest)])
    if (resolve(p) === real) return p;
  return real;
}

export type Self = { compiled: boolean; command: string; args: string[] };

/** The MCP server command for this install: the release binary with `mcp`, or bun with this checkout's mcp.ts. */
export function self(): Self {
  const exe = stablePath(process.execPath);
  if (isCompiled()) return { compiled: true, command: exe, args: ["mcp"] };
  return { compiled: false, command: exe, args: [fileURLToPath(new URL("./mcp.ts", import.meta.url))] };
}

/** The line after the version line: which file runs, and where it really is when that differs. */
export function binaryLine(s: Self = self(), real = process.execPath): string {
  if (!s.compiled) return `binary: ${s.args[0]} (a checkout, run by ${s.command})`;
  return `binary: ${s.command}${s.command !== real ? ` (${real})` : ""}`;
}

/** The first executable named `name` on PATH, as it is listed there. */
export function which(name: string, path = process.env.PATH ?? ""): string | undefined {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    const p = join(dir, name);
    try { accessSync(p, constants.X_OK); return p; } catch {}
  }
}

/** Whether a command (a path, or a name looked up on PATH) runs some axline binary, as far as its file name says. */
export function runsAxline(command: string, path = process.env.PATH, resolve = resolved): boolean {
  const p = command.includes("/") ? command : which(command, path);
  const r = p && resolve(p);
  return !!r && basename(r) === "axline";
}

/**
 * Up to 0.7 this tool was `ocu`; iFurySt/open-computer-use also installs an `ocu`. Installs upgraded from 0.7 keep an
 * `ocu` link to axline. When the `ocu` that PATH finds is something else, configs that still run `ocu` start that
 * program: say so. Nothing when there is no `ocu` or it leads to axline.
 */
export function ocuWarning(path = process.env.PATH, resolve = resolved): string | undefined {
  const ocu = which("ocu", path);
  if (!ocu || runsAxline(ocu, path, resolve)) return undefined;
  const r = resolve(ocu);
  return `warning: the ocu on your PATH (${ocu}${r && r !== ocu ? ` -> ${r}` : ""}) is not axline, most likely ` +
    `iFurySt's open-computer-use. MCP configs and scripts that still run ocu start that program, not axline; ` +
    `\`axline setup <client>\` lists the ones it finds.`;
}
