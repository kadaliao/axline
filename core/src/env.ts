// Our settings are AXLINE_* environment variables. Up to 0.7 the project was called ocu and they were OCU_*;
// setups that still export those (shell profiles, MCP configs' env blocks) keep working: every read goes through
// setting(), which falls back to the OCU_ name. When both are set, the AXLINE_ one wins.
// Third-party key names (DEEPSEEK_API_KEY, STEPFUN_API_KEY, ...) are not ours and are read as they are.

export type Setting = `AXLINE_${string}`;

/** The OCU_ name a setting had before the rename. */
export const oldName = (name: Setting) => `OCU_${name.slice("AXLINE_".length)}`;

/** A setting's value: AXLINE_<name>, else the old OCU_<name>, else undefined. */
export const setting = (name: Setting, env: Record<string, string | undefined> = process.env): string | undefined =>
  env[name] ?? env[oldName(name)];

/** Variable names that are ours, under either prefix. */
export const OURS = /^(AXLINE|OCU)_/;

/**
 * Whether the MCP server takes a variable from the user's login shell (GUI hosts don't inherit it): model keys and
 * base URLs, and our own settings, unless the host already set them. One of ours counts as set when either of its
 * names is, so a host's OCU_MODEL is not overridden by a shell's AXLINE_MODEL.
 */
export const borrows = (name: string, env: Record<string, string | undefined>): boolean =>
  !env[name] && (OURS.test(name) ? setting(`AXLINE_${name.replace(OURS, "")}`, env) === undefined : /(_API_KEY|_BASE_URL)$/.test(name));

/**
 * What to tell a person who ran the old command name (installs keep an `ocu` link so existing MCP configs and scripts
 * still work). Only on a terminal, never in mcp mode: an MCP host or a script reading stderr may take any output there
 * as a failure, so those get nothing. stdout is never touched.
 */
export function oldCommandNotice(argv0: string, cmd: string | undefined, stderrIsTTY: boolean): string | undefined {
  if (argv0.split("/").pop() !== "ocu" || cmd === "mcp" || !stderrIsTTY) return undefined;
  return "note: ocu is now called axline; run axline instead (the ocu name still works for now).";
}
