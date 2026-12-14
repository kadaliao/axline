// MCP server so any harness (Claude Code, Codex, DeepSeek-based agents) can drive macOS apps.
// The calling agent supplies the intelligence; these tools give it a cheap, exact view of the UI.
import { spawnSync } from "node:child_process";
import { borrows, setting } from "./env.ts";
// GUI hosts (DeepSeek Harness, Claude desktop...) don't inherit keys set up by an interactive shell.
// Borrow model keys from the user's shell once, in memory only.
if (!process.env.DEEPSEEK_API_KEY && !setting("AXLINE_API_KEY") && setting("AXLINE_SHELL_ENV") !== "0") {
  const sh = process.env.SHELL || "/bin/zsh";
  const r = spawnSync(sh, ["-i", "-l", "-c", "env"], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] });
  const before = { ...process.env };  // judged before anything is borrowed, so the shell's order doesn't matter
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && borrows(m[1], before)) process.env[m[1]] = m[2];
  }
}
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MacDriver, render, type Observation } from "./driver.ts";
import { runTask } from "./agent.ts";
import { VERSION } from "./version.ts";
import { actReply, describe, quitLine, readFollowing, runSteps, runWait, settle, shape, type StepResult } from "./screen.ts";

const driver = new MacDriver();
const env = process.env;
// Optional extras: each tool below appears only when its model is configured, so a caller never
// sees a tool that would just fail. The core tools need nothing but Accessibility permission.
const hasVision = !!(setting("AXLINE_VISION_API_KEY") ?? env.STEPFUN_API_KEY);
const hasPlanner = !!(setting("AXLINE_API_KEY") ?? env.DEEPSEEK_API_KEY);

const INSTRUCTIONS = `Drive macOS apps through their accessibility tree. The loop:
1. observe{app:"<name>"} once. Always name the app: the frontmost app is usually your own host.
2. act on refs. Refs are stable: an element keeps its ref as long as it is on screen, so a ref stays usable
   until a reply marks it gone. Each act reply says what changed:
   - "did not change": the screen is as before; all refs still hold.
   - "changed: ... Only these lines changed": a short list, every other ref is unchanged and still valid:
       + e45 Button "C"                       new element
       ~ e3 Text "7"   (was: Text "0")        same element, new label, value or state
       - e2 Button "AC"                       gone: don't use e2 any more
   - otherwise the full screen (another window, a big change, and every few replies): use only refs in it.
   State follows the label: [checked], [selected], [mixed], [disabled]; = "..." is a field's current value.
   A SecureTextField is a password field: its text is never shown, [filled] when it holds some. Type into it only with its ref.
   A "dialog open" line under the window means a sheet or alert is up: its controls are listed first; deal with it first.
3. Batch predictable steps with act{..., then:[...]} (e.g. typing a number on a keypad).
Picking an action:
- Text fields: set_value{ref,text} (or type{text,ref}); press return with key{key:"return"} if needed.
- Commands are often faster through menu{path:[...]} or a shortcut key{key:"cmd+n"} than through buttons.
- Long pages: find_text{text} searches the whole window, including off-screen content.
- Lists: a "showing N of M rows" line means rows are hidden: scroll{ref,direction} it, or find_text.
- Rows and file items (files in Finder or an open/save panel, mails): press{ref} is a single click: it selects the item (in Finder's
  column view that shows a folder's contents); press{ref, extend:true} adds it to the selection. open{ref} is a double click: it opens
  the file or goes into the folder.
- Repeated keys: key{key:"down", repeat:5} instead of listing the same key many times.
- Finder sizes: select the folder and use cmd+i; with many files selected, use cmd+ctrl+i (one summary window), not cmd+i (one window per file).
- Open things with open_app / open_url instead of clicking around Finder or the Dock.
- Slow work (export, download, page load): wait{text} (or ref+state) returns once it holds. Don't poll with observe or sleep.
When stuck:
- Watch "other windows of this app": an action may open several windows at once. Close extras in one batch or with a "close all" shortcut instead of one per step.
- "did not change" means the action had no effect: pick a different element, try the menu or a shortcut. Don't repeat the same action.
- "unknown ref": that element is no longer on screen; pick one from the latest reply.
- Element missing or the list is sparse (canvas, games, some web views): ${hasVision ? "click_visual{target} / read_visual{question}, or " : ""}screenshot, then click_at{x,y} with the screen point it tells you how to compute.
- Errors about Accessibility permission or a locked screen: stop and tell the user; retrying won't help.
- An error starting "refused:" says what was refused and why; nothing was done. Follow what it says; don't retry it.
Finish by checking the result in the latest reply rather than assuming the action worked.`;

const server = new McpServer({ name: "axline", version: VERSION }, { instructions: INSTRUCTIONS });
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
let lastApp: string | undefined;
let lastObs: Observation | undefined;  // what the caller last saw (its refs are the ones it may use)
let diffsInRow = 0;                    // change-only replies since the caller last got the full screen

/** The screen part of a reply: what changed since the caller's last view (see screen.ts describe). */
const show = (o: Observation, waited = false) => {
  const r = describe(lastObs, o, diffsInRow, { waited });
  diffsInRow = r.kind === "diff" ? diffsInRow + 1 : r.kind === "full" ? 0 : diffsInRow;
  lastObs = o;
  return r.text;
};

let quit: string | undefined;  // the caller's app, when a read during the current call found it gone
/**
 * One read of the caller's app. If it was quit (cmd+q), follow whatever is in front now instead of reporting "app not
 * running", and remember which app went: the reply says so (quitLine).
 */
async function read(quiet: boolean): Promise<Observation> {
  const r = await readFollowing((app, o) => driver.observe(app, o), lastApp, quiet);
  if (r.quit) { quit = r.quit; lastApp = undefined; }
  return r.obs;
}
/** The screen part of a reply, after the line saying the caller's app quit, when it did during this call. */
const withQuit = (o: Observation, screen: string) => {
  const q = quit;
  quit = undefined;
  return q ? `${quitLine(q, o)}\n${screen}` : screen;
};
/**
 * Re-read until the UI stops changing (window opened, page loaded). A web page often takes a few hundred ms to
 * start navigating, so an unchanged screen is watched a while before concluding the action did nothing: a false
 * "did not change" makes callers repeat the action. step: a wait inside a batch, before its next step.
 */
const settled = (before: string | undefined, step = false) => settle(read, { before, step });

server.tool("observe",
  "List the elements of a macOS app's focused window as `ref Role \"label\"` lines, with state ([checked], [selected], = \"value\") where there is one. " +
  "Refs are stable: an element keeps its ref while it stays on screen. " +
  "Pass `app` (name or bundle id) to target an app; its window is brought to the front. Otherwise the frontmost app (often your own terminal) is read. " +
  "The app is remembered for later calls.",
  { app: z.string().optional() },
  async ({ app }) => { if (app) lastApp = app; lastObs = await driver.observe(lastApp); diffsInRow = 0; return text(render(lastObs)); });

const one = {
  action: z.enum(["press", "open", "set_value", "type", "key", "open_app", "open_url", "menu", "find_text", "click_at", "scroll", "wait"]),
  ref: z.string().optional(), text: z.string().optional(), key: z.string().optional(), name: z.string().optional(),
  url: z.string().optional(), path: z.array(z.string()).optional(), x: z.number().optional(), y: z.number().optional(),
  repeat: z.number().int().min(1).max(50).optional(), extend: z.boolean().optional(),
  direction: z.enum(["up", "down"]).optional(), amount: z.number().int().optional(),
  // A timeout over the maximum is cut to it rather than refused: a refused call costs the caller a turn.
  gone: z.boolean().optional(), state: z.enum(["enabled", "checked", "selected"]).optional(), timeout: z.number().optional(),
};
/** Run one action, keeping track of which app later calls should read. */
async function run(a: any): Promise<StepResult> {
  // Waits read the named app without following the frontmost one (as read() does): it may still be starting.
  if (a.action === "wait") return runWait(() => driver.observe(lastApp, { quiet: true }), a, lastObs);
  if (a.action === "open_app" && a.name) lastApp = a.name;
  if (a.action === "open_url") lastApp = undefined;  // the browser comes forward
  return driver.act(a.action === "find_text" ? { action: "find_text", query: a.text } : a);
}
server.tool("act",
  "Perform one action, then return what changed on screen (see the server instructions; first time or after a big change, the full screen). " +
  "press{ref, extend?} (on a row or file: select it; extend adds to selection) | open{ref} double click: open a file, folder or row | set_value{ref,text} | type{text, ref?} (ref = insert into that field; a password field needs it) | key{key, repeat?} e.g. \"cmd+shift+g\", \"return\" | scroll{ref?, direction, amount?} | " +
  "open_app{name} | open_url{url} | menu{path:[\"File\",\"New Folder\"]} | find_text{text} search the whole window, incl. off-screen text | " +
  "wait{text?, gone?, ref?, state?, timeout?} until the text shows (gone: goes) or ref is \"enabled\"/\"checked\"/\"selected\"; timeout in s, default 30, max 120 | " +
  "click_at{x,y} global screen point. Keyboard actions bring the observed app forward first. " +
  "Work from refs: the reply already shows the new screen (menus and popups included), so don't take your own screenshots or guess coordinates; " +
  "use the screenshot tools only when the element really isn't listed.",
  { ...one, then: z.array(z.object(one)).optional().describe("more actions to run right after, in order, with refs you already have (e.g. a run of keypad presses). " +
    "After a step that changes the screen the batch waits for it to settle; a later step whose element has gone stops the batch with \"unknown ref\". Stops at the first error or unmet wait") },
  async ({ then, ...a }) => {
    quit = undefined;
    const steps = [a, ...(then ?? [])];
    const { results, screen } = await runSteps(steps, run, (before) => settled(before, true), lastObs && shape(lastObs));
    if (!then?.length && a.action === "find_text") return text(JSON.stringify(results[0]));
    // A batch that ended with a wait replies with the wait's last read: settling again would raise the window.
    const last = results.at(-1)?.obs ?? await settled(screen);
    return text(actReply(results, steps.length > 1, withQuit(last, show(last, steps.slice(0, results.length).every((s) => s.action === "wait")))));
  });

if (hasVision) server.tool("click_visual", "Screenshot fallback for apps with little accessibility info (canvas, games, some Electron apps): a vision model finds the described element and clicks it.",
  { target: z.string() }, async ({ target }) => {
    const { locate, VISION_MAX } = await import("./vision.ts");
    await driver.observe(lastApp);
    const shot = await driver.screenshot(VISION_MAX);
    if (shot.error) return text(`screenshot failed: ${shot.error}`);
    const p = await locate(shot, target);
    if (!p) return text(`not found: ${target}`);
    quit = undefined;
    const res = await driver.act({ action: "click_at", x: p.x, y: p.y });
    const now = await settled(lastObs ? shape(lastObs) : undefined);
    return text(`result: ${JSON.stringify(res)}\n\n${withQuit(now, show(now))}`);
  });

if (hasVision) server.tool("read_visual", "Screenshot fallback: ask a vision model a question about the observed app's window.",
  { question: z.string() }, async ({ question }) => {
    const { ask, VISION_MAX } = await import("./vision.ts");
    await driver.observe(lastApp);
    return text(await ask(await driver.screenshot(VISION_MAX), question));
  });

if (hasPlanner) server.tool("run_task",
  "Hand a whole goal to the built-in agent (its own planner model, plus a cache that replays tasks it has done before). " +
  "Use when you'd rather not spend your own steps; returns a summary and the step log. Observe again afterwards: the screen has changed.",
  { goal: z.string() }, async ({ goal }) => {
    // Same helper as the other tools: no second process, and refs stay one numbering.
    const r = await runTask(goal, { driver });
    lastObs = undefined; diffsInRow = 0;  // the caller hasn't seen what the agent left on screen
    return text(JSON.stringify({ ok: r.ok, summary: r.summary, steps: r.steps.length, planner_calls: r.turns, tiers: [...new Set(r.steps.map((s) => s.tier))] }));
  });

server.tool("screenshot",
  "Image of the observed app's window, for when the element list doesn't show what you need. " +
  "To click something you see in it, call act{action:\"click_at\"} with the screen point given in the reply.",
  {}, async () => {
    await driver.observe(lastApp);
    const shot = await driver.screenshot(1280);  // the helper scales while capturing (shrink only)
    if (shot.error) return text(`screenshot failed: ${shot.error}`);
    const sx = shot.w / shot.px_w, sy = shot.h / shot.px_h;
    return { content: [
      { type: "image" as const, data: readFileSync(shot.path).toString("base64"), mimeType: "image/png" },
      { type: "text" as const, text: `Image is ${shot.px_w}x${shot.px_h}. Image pixel (px,py) is screen point x = ${shot.x} + px*${sx.toFixed(4)}, y = ${shot.y} + py*${sy.toFixed(4)}.` },
    ] };
  });

await server.connect(new StdioServerTransport());
// The host closed our stdin (it quit or restarted the server): exit and take the helper with us.
const bye = () => { driver.close(); process.exit(0); };
process.stdin.on("end", bye);
process.stdin.on("close", bye);
