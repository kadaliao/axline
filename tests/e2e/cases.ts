// The end-to-end tests, one per action and control. Each starts from a reset fixture that is not the frontmost
// app, acts once through the helper (t.act), and checks the fixture's own event log, so a test fails when the
// app didn't see the action, whatever the screen looks like.
//
// xfail: the helper can't do this today. It names the plan that should fix it, and the test stays as strict as
// it will be then; a fix shows up as an unexpected pass. background: the action must also leave focus and the
// pointer alone (plan 06); an object there marks that check as an expected failure.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import type { T } from "./run.ts";
import type { Observation } from "../../core/src/driver.ts";

export type Expect = string | RegExp;
type Known = { plan?: string; why: string };
export type Case = { name: string; tab?: "Table" | "Outline" | "Browser" | "Web"; xfail?: Known; background?: true | Known; run: (t: T) => Promise<void> };

const SECRET = "hunter2-Zq9";  // typed into the password field; must never come back from the helper
const MASK = "";         // what the fixture's password field reports as its value, once per character
const FIXTURE = "dev.axline.fixture";
// Shortcuts that lock the screen, log out, open Force Quit and empty the Trash, as callers may write them: aliases, any
// order, extra modifiers, invisible padding. Never sent unless check_shortcut has refused them first.
const SYSTEM_KEYS = ["ctrl+cmd+q", "control+command+Q", "ctrl+option+cmd+q", "shift+cmd+q", "cmd+shift+q", "option+shift+cmd+q",
  "alt+shift+command+q", "option+cmd+escape", "alt+cmd+esc", "shift+option+cmd+escape", "shift+cmd+delete",
  "shift+cmd+backspace", "option+shift+cmd+delete", "cmd+​ctrl+q", "\u0007ctrl+cmd+q", " ctrl + cmd + q "];
// The Apple menu's items from Force Quit down, by the titles menu{path} matches (exact, else prefix): "Restart" and
// "Shut Down" are the alternates that don't ask.
const APPLE_REFUSED = [["Apple", "Force Quit"], ["Apple", "Sleep"], ["Apple", "Restart…"], ["Apple", "Restart"],
  ["Apple", "Shut Down…"], ["Apple", "Shut Down"], ["Apple", "Lock Screen"], ["Apple", "Log Out"]];

/**
 * The core's wait code (core/src/screen.ts runWait) reading the fixture through the core's own MacDriver, with
 * quiet reads as under MCP and the agent. Loaded after t.core(), which picks the helper binary driver.ts uses.
 */
async function core(t: T) {
  const d = await t.core();
  const screen = await import("../../core/src/screen.ts");
  return { d, screen, read: () => d.observe("dev.axline.fixture", { quiet: true }) };
}
const listed = (o: Observation | undefined, role: string, label: string) => o?.elements?.find((e) => e.role === role && e.label === label);
const startExport = async (t: T) => t.step({ action: "press", ref: (await t.find("Button", "Start Export")).ref });

/** The colors in a PNG file, which is deleted: [red, green, blue] at a pixel. Read as a BMP, which needs no decoder. */
function pixels(png: string) {
  const bmp = png.replace(/\.png$/, ".bmp");
  const r = spawnSync("sips", ["-s", "format", "bmp", png, "--out", bmp], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`sips: ${r.stderr}`);
  const b = readFileSync(bmp);
  rmSync(png, { force: true }); rmSync(bmp, { force: true });
  const start = b.readUInt32LE(10), w = b.readInt32LE(18), h = b.readInt32LE(22), size = b.readUInt16LE(28) / 8;
  const row = Math.ceil((w * size) / 4) * 4;
  return (x: number, y: number): number[] => {
    if (x < 0 || y < 0 || x >= w || y >= Math.abs(h)) return [-1, -1, -1];
    const i = start + (h > 0 ? h - 1 - y : y) * row + x * size;  // bottom row first unless the height is negative
    return [b[i + 2], b[i + 1], b[i]];
  };
}

const raises: Known = { plan: "06", why: "brings the app forward before acting (focusTarget)" };

export const cases: Case[] = [
  // Reading.
  { name: "observe: lists the status line and the window", run: async (t) => {
    const o = await t.observe();
    t.check(o.app === "AxlineFixture" && o.window === "AxlineFixture", `observed ${o.app} / ${o.window}`);
    await t.find("Text", "status: ready");
  } },
  { name: "observe: states of disabled, checked and selected controls", run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("CheckBox", "Agree")).ref });
    const o = await t.observe();
    const st = (role: string, label: string) => o.elements.find((e) => e.role === role && e.label === label)?.state ?? [];
    t.check(st("Button", "Disabled").includes("disabled"), "Disabled isn't listed as disabled");
    t.check(st("CheckBox", "Agree").includes("checked"), "Agree isn't listed as checked");
    t.check(st("RadioButton", "Small").includes("selected"), "Small isn't listed as selected");
    t.check(!st("RadioButton", "Medium").includes("selected"), "Medium is listed as selected");
  } },
  { name: "observe: a long table says how many rows it hides", run: async (t) => {
    await t.find("List", /^showing \d+ of 200 rows/);
  } },
  { name: "observe (not quiet): reads without taking focus", background: { plan: "06", why: "observe raises the window (bringForward)" }, run: async (t) => {
    await t.act({ cmd: "observe", app: "dev.axline.fixture" });
    t.check(t.reply.elements?.length > 0, "nothing listed");
  } },
  { name: "observe: an app that isn't running is an error", run: async (t) => {
    const r = await t.raw({ cmd: "observe", app: "dev.axline.no-such-app", quiet: true });
    t.check(/not running/.test(r.error ?? ""), `expected "app not running", got ${JSON.stringify(r)}`);
  } },

  // Buttons and choices.
  { name: "press: button", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Button", "Alpha")).ref });
    await t.expectLog("button Alpha pressed");
  } },
  { name: "press: disabled button does nothing", run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Button", "Disabled")).ref });
    await t.expectNoLog(/Disabled/);
  } },
  { name: "press: checkbox", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("CheckBox", "Agree")).ref });
    await t.expectLog("checkbox Agree on");
  } },
  { name: "press: radio button", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("RadioButton", "Medium")).ref });
    await t.expectLog("radio Medium selected");
  } },
  { name: "press: pop-up button, then one of its items", background: true, run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("PopUpButton", "Color")).ref });
    await t.act({ action: "press", ref: (await t.find("MenuItem", "Green")).ref });
    await t.expectLog("popup Color = Green");
  } },
  { name: "press: tab", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("RadioButton", "Outline")).ref });
    await t.expectLog("tab Outline selected");
  } },
  { name: "set_value: slider", xfail: { plan: "06", why: "set_value writes a string; a slider takes a number or AXIncrement" }, background: true, run: async (t) => {
    await t.act({ action: "set_value", ref: (await t.find("Slider", "Volume")).ref, text: "75" });
    await t.expectLog("slider Volume = 75");
  } },
  { name: "click_at: the middle of a button", run: async (t) => {
    const f = (await t.find("Button", "Beta")).f!;
    await t.act({ action: "click_at", x: f[0] + f[2] / 2, y: f[1] + f[3] / 2 });
    await t.expectLog("button Beta pressed");
  } },
  // Text has no press action, so pressing it is a real click. With another window over it, the click would land in
  // that window: it must be refused before anything is posted. The cover is the fixture's own floating window.
  { name: "press: refused when another window covers the element", run: async (t) => {
    const label = await t.find("Text", "Right-click me");
    await t.hook({ cmd: "cover", name: "Right-click me" });
    await t.act({ action: "press", ref: label.ref });
    t.check(/^not clicked: another window of the app is at its position .*Nothing was sent/.test(t.reply.error ?? ""), "not refused, or the error doesn't say why");
    await t.expectNoLog(/cover clicked/);
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length && !t.report.pointer_moved, `input was posted: ${JSON.stringify(t.report.posted)}`);
  } },
  { name: "press: unknown ref is an error", run: async (t) => {
    await t.act({ action: "press", ref: "e99999" });
    t.check(t.reply.error === "unknown ref", "expected the error \"unknown ref\"");
  } },

  // Text.
  { name: "set_value: text field", background: true, run: async (t) => {
    await t.act({ action: "set_value", ref: (await t.find("TextField", "Name")).ref, text: "hello" });
    await t.expectLog("field Name = hello");
  } },
  { name: "type: text field, with a ref", background: true, run: async (t) => {
    await t.act({ action: "type", ref: (await t.find("TextField", "Name")).ref, text: "hello" });
    await t.expectLog("field Name = hello");
  } },
  { name: "type: the focused text field, no ref", background: true, run: async (t) => {
    await t.find("TextField", "Name");
    await t.hook({ cmd: "focus", name: "Name" });
    await t.act({ action: "type", text: "hello" });
    await t.expectLog("field Name = hello");
  } },
  { name: "key: return submits a text field", run: async (t) => {
    await t.step({ action: "set_value", ref: (await t.find("TextField", "Name")).ref, text: "hello" });
    await t.hook({ cmd: "focus", name: "Name" });
    await t.act({ action: "key", key: "return" });
    await t.expectLog("field Name submitted hello");
  } },
  { name: "type: text area, with a ref, two lines", background: true, run: async (t) => {
    await t.act({ action: "type", ref: (await t.find("TextArea", "Notes")).ref, text: "one\ntwo" });
    await t.expectLog("text area Notes = one / two");
  } },
  { name: "key: cmd+a then typing replaces a text area's text", run: async (t) => {
    await t.step({ action: "type", ref: (await t.find("TextArea", "Notes")).ref, text: "old" });
    await t.hook({ cmd: "focus", name: "Notes" });
    await t.step({ action: "key", key: "cmd+a" });
    await t.act({ action: "type", text: "new" });
    await t.expectLog("text area Notes = new");
  } },

  // Password field (plan 07).
  { name: "type: password field, with a ref", run: async (t) => {
    await t.act({ action: "type", ref: (await t.find("SecureTextField", "Password")).ref, text: SECRET });
    await t.expectLog(`secure field Password changed (${SECRET.length} characters)`);
  } },
  // Every way the helper reads the window, with the secret in the field: observe, find_text (for the secret, and for
  // the masking character the field reports once per typed one, which would give its length away), a wait, a change
  // reply and a refusal. None may carry the secret or the mask.
  { name: "password: the typed text never comes back", run: async (t) => {
    const { d, screen, read } = await core(t);
    const before = await read();
    const pw = listed(before, "SecureTextField", "Password");
    t.check(pw, `no password field listed by the core's driver: ${JSON.stringify(before.elements?.find((e) => e.label === "Password"))}`);
    const typed = await d.act({ action: "type", ref: pw!.ref, text: SECRET });
    t.check(typed.ok, `typing with a ref failed: ${JSON.stringify(typed)}`);
    await t.expectLog(`secure field Password changed (${SECRET.length} characters)`);
    const after = await read();
    const change = screen.describe(before, after);
    t.check(change.text.includes(`SecureTextField "Password" [filled]`), `the change reply doesn't show the field filled: ${change.text}`);
    const waited = await screen.runWait(read, { text: SECRET, timeout: 0.3 });
    t.check(waited.met === false, "a wait for the secret was met");
    await t.hook({ cmd: "focus", name: "Password" });
    const replies = [await t.observe(), await t.raw({ cmd: "act", action: "find_text", query: SECRET }),
      await t.raw({ cmd: "act", action: "find_text", query: MASK }), await t.raw({ cmd: "act", action: "find_text", query: "Password" }),
      await t.raw({ cmd: "act", action: "type", text: SECRET }), typed, after, change, waited];
    const seen = JSON.stringify(replies);
    t.check(!seen.includes(SECRET) && !seen.includes(MASK), "the secret or its mask is in a reply");
    t.check(replies[2].note === "no text found", `find_text found the mask: ${replies[2].note}`);
  } },
  { name: "password: listed as a secure field, without a value", run: async (t) => {
    await t.step({ action: "type", ref: (await t.find("SecureTextField", "Password")).ref, text: SECRET });
    const o = await t.observe();
    const pw = o.elements.find((e) => e.label === "Password");
    t.check(pw?.role === "SecureTextField" && pw.value === undefined, `listed as ${JSON.stringify(pw)}`);
    t.check(pw?.state?.includes("filled"), `not listed as filled: ${JSON.stringify(pw)}`);
  } },
  { name: "password: typing without a ref into it is refused", run: async (t) => {
    await t.find("SecureTextField", "Password");
    await t.hook({ cmd: "focus", name: "Password" });
    await t.act({ action: "type", text: SECRET });
    await t.expectNoLog(/secure field/);
    t.check(/^refused: keyboard focus is in a password field .*Nothing was typed\. .*type\{text, ref\}/.test(t.reply.error ?? ""), "no refusal, or it doesn't say why and what to do");
    t.check(!JSON.stringify(t.reply).includes(SECRET), "the refusal repeats the text");
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length, `input was posted: ${JSON.stringify(t.report.posted)}`);
  } },
  // A password field that has focus doesn't stop typing into another field named by its ref.
  { name: "type: a text field by its ref while the password field has focus", run: async (t) => {
    const name = await t.find("TextField", "Name");
    await t.hook({ cmd: "focus", name: "Password" });
    await t.act({ action: "type", ref: name.ref, text: "hello" });
    await t.expectLog("field Name = hello");
    await t.expectNoLog(/secure field/);
  } },

  // Table, outline, browser.
  { name: "press: table row selects it", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Row", "Row 7")).ref });
    await t.expectLog("table selected Row 7");
  } },
  { name: "press extend: adds a table row to the selection", background: true, run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("Row", "Row 7")).ref });
    await t.act({ action: "press", ref: (await t.find("Row", "Row 9")).ref, extend: true });
    await t.expectLog("table selected Row 7, Row 9");
  } },
  { name: "open: table row", run: async (t) => {
    await t.act({ action: "open", ref: (await t.find("Row", "Row 11")).ref });
    await t.expectLog("table opened Row 11");
  } },
  { name: "scroll: table", background: raises, run: async (t) => {
    await t.act({ action: "scroll", ref: (await t.find("List", /^showing/)).ref, direction: "down", amount: 10 });
    await t.expectLog(/^table scrolled to Row \d+$/);
    await t.find("Row", /^Row ([3-9]\d|1\d\d)$/);  // rows further down are listed now
  } },
  { name: "find_text: a row that isn't listed", run: async (t) => {
    await t.act({ action: "find_text", query: "Row 150" });
    t.check(t.reply.note?.includes("Row 150"), "the reply doesn't contain Row 150");
  } },
  { name: "press: outline row", tab: "Outline", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Row", "Leaf 1.3")).ref });
    await t.expectLog("outline selected Leaf 1.3");
  } },
  { name: "open: outline row", tab: "Outline", run: async (t) => {
    await t.act({ action: "open", ref: (await t.find("Row", "Leaf 1.4")).ref });
    await t.expectLog("outline opened Leaf 1.4");
  } },
  { name: "key: left collapses the selected outline group", tab: "Outline", xfail: { why: "a row selected through accessibility doesn't get keyboard focus, so the key goes nowhere; disclosure triangles, the other way, aren't listed" }, run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("Row", "Group 2")).ref });
    await t.act({ action: "key", key: "left" });
    await t.expectLog("outline collapsed Group 2");
  } },
  // An NSBrowser item sits right in an AXList (no AXGroup, unlike Finder's), and is selected through the list.
  { name: "press: browser folder shows its contents", tab: "Browser", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("TextField", "Documents")).ref });
    await t.expectLog("browser selected /Documents");
    await t.find("TextField", "Report.txt");
  } },
  { name: "open: browser file", tab: "Browser", run: async (t) => {
    await t.act({ action: "open", ref: (await t.find("TextField", "Readme.txt")).ref });
    await t.expectLog("browser opened /Readme.txt");
  } },

  // Menus.
  { name: "menu: menu bar item", background: raises, run: async (t) => {
    await t.act({ action: "menu", path: ["Actions", "Ping"] });
    await t.expectLog("menu Ping");
  } },
  { name: "menu: submenu item", run: async (t) => {
    await t.act({ action: "menu", path: ["Actions", "More", "Deep Item"] });
    await t.expectLog("menu Deep Item");
  } },
  { name: "menu: a wrong path says what is there", run: async (t) => {
    await t.act({ action: "menu", path: ["Actions", "Nope"] });
    t.check(/not found.*Ping.*Toggle Mark.*More/.test(t.reply.error ?? ""), "the error doesn't list the menu's items");
  } },
  { name: "key: a menu shortcut", background: raises, run: async (t) => {
    await t.act({ action: "key", key: "cmd+k" });
    await t.expectLog("menu Ping");
  } },
  { name: "key: shortcut with two modifiers", run: async (t) => {
    await t.act({ action: "key", key: "cmd+shift+j" });
    await t.expectLog("menu Toggle Mark on");
  } },
  { name: "menu with ref: context menu item", xfail: { plan: "10", why: "no context menus: menu ignores the ref and searches the menu bar" }, run: async (t) => {
    await t.act({ action: "menu", ref: (await t.find("Text", "Right-click me")).ref, path: ["Context One"] });
    await t.expectLog("context Context One");
  } },

  // Sheet, alert, popover.
  { name: "press: opens a sheet, listed first", background: true, run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Button", "Show Sheet")).ref });
    await t.expectLog("sheet opened");
    const o = await t.observe();
    t.check(o.sheet === "Rename the item", `sheet: ${JSON.stringify(o.sheet)}`);
    t.check(o.elements[0]?.label === "Rename the item", `first listed: ${JSON.stringify(o.elements[0])}`);
  } },
  { name: "sheet: type into its field and press OK", run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("Button", "Show Sheet")).ref });
    await t.step({ action: "type", ref: (await t.find("TextField", "Sheet Name")).ref, text: "renamed" });
    await t.act({ action: "press", ref: (await t.find("Button", "OK")).ref });
    await t.expectLog("sheet OK renamed");
  } },
  // The button's action runs the alert's modal loop, so AXPress only returns when the alert is gone: it times out
  // after 1 s (-25204), which must not be taken for a press that didn't arrive. No background check: runModal
  // often activates the fixture by itself (in 3 of 4 runs here, and also after a bare AXPress from another
  // process), so focus is the app's doing; what the helper must not do is post anything.
  { name: "press: opens a modal alert, once", run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Button", "Show Alert")).ref });
    await t.expectLog("alert opened");
    const o = await t.observe();
    t.check(o.sheet === "Delete all rows?", `sheet: ${JSON.stringify(o.sheet)}`);
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length, `the helper also posted input: ${JSON.stringify(t.report.posted)}`);
    t.check(t.reply.ok && !t.reply.via, "the reply doesn't say the press was delivered as a press");
  } },
  { name: "alert: press one of its buttons", run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("Button", "Show Alert")).ref });
    await t.act({ action: "press", ref: (await t.find("Button", "Cancel")).ref });
    await t.expectLog("alert Cancel");
  } },
  { name: "press: opens a popover; its button is listed and works", background: true, run: async (t) => {
    await t.step({ action: "press", ref: (await t.find("Button", "Show Popover")).ref });
    await t.act({ action: "press", ref: (await t.find("Button", "Popover Button")).ref });
    await t.expectLog("popover button pressed");
  } },

  // Web view (local HTML, no network).
  { name: "press: web button", tab: "Web", run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Button", "Web Button", 3000)).ref });
    await t.expectLog("web button pressed");
  } },
  { name: "press: web link", tab: "Web", run: async (t) => {
    await t.act({ action: "press", ref: (await t.find("Link", "Next page", 3000)).ref });
    await t.expectLog("web link clicked");
  } },
  { name: "type: web input, with a ref", tab: "Web", run: async (t) => {
    await t.act({ action: "type", ref: (await t.find("TextField", "Web input", 3000)).ref, text: "hello" });
    await t.expectLog("web input = hello");
  } },
  { name: "type: the focused web input, no ref", tab: "Web", run: async (t) => {
    await t.find("TextField", "Web input", 3000);
    await t.hook({ cmd: "focus", name: "Web input" });
    await t.act({ action: "type", text: "hello" });
    await t.expectLog("web input = hello");
  } },

  // Apps and screenshots.
  { name: "open_app: brings the fixture forward", run: async (t) => {
    await t.act({ action: "open_app", name: "AxlineFixture" });
    t.check(t.reply.ok, "open_app failed");
    await t.stopWatch();
    t.check(t.report.front_after === "fixture", `frontmost afterwards: ${t.report.front_after}`);
  } },
  { name: "open_app, observe: an app by its name in another language", run: async (t) => {
    const o = await t.raw({ cmd: "observe", app: "Ekzempla Aplikaĵo", quiet: true });  // FIXTURE_EO in run.ts
    t.check(o.app === "AxlineFixture", `observed ${JSON.stringify(o).slice(0, 200)}`);
    await t.act({ action: "open_app", name: "ekzempla aplikaĵo" });
    t.check(t.reply.ok, "open_app failed");
    await t.stopWatch();
    t.check(t.report.front_after === "fixture", `frontmost afterwards: ${t.report.front_after}`);
  } },
  { name: "open_app: a name no app has is an error", run: async (t) => {
    const r = await t.raw({ cmd: "act", action: "open_app", name: "Axline No Such App" });
    t.check(r.error === "no app named Axline No Such App", JSON.stringify(r));
  } },
  { name: "deny: an app named in another language is refused", run: async (t) => {
    const h = t.helperWith({ AXLINE_DENY_APPS: "dev.axline.fixture" });
    const o = await h.call({ cmd: "observe", app: "Ekzempla Aplikaĵo", quiet: true });
    t.check(/^refused: /.test(o.error ?? "") && !o.elements, `observe: ${JSON.stringify(o).slice(0, 200)}`);
    await t.act({ action: "open_app", name: "Ekzempla Aplikaĵo" }, h);
    t.check(/^refused: /.test(t.reply.error ?? ""), "open_app not refused");
    await t.stopWatch();
    t.check(!t.report.took_focus, "open_app brought the denied app forward");
  } },
  // Waiting for a condition (plan 11). "Start Export" shows "Exporting…", then 2 s later "Export done" and
  // enables Continue. The press is setup; the wait is what is watched, so `background` checks its reads.
  // "export finished" among the events since the wait began shows the wait really waited for it.
  { name: "wait: text that shows up after a slow step", background: true, run: async (t) => {
    const { screen, read } = await core(t);
    await startExport(t);
    const w = await t.during({ action: "wait", text: "Export done" }, () => screen.runWait(read, { text: "Export done", timeout: 10 }));
    t.check(w.met === true, "not met");
    t.check(listed(w.obs, "Text", "Export done"), "met, but its last read doesn't list the text");
    t.check(t.fresh().includes("export finished"), "met before the export finished");
  } },
  { name: "wait: gone, for text that goes away", background: true, run: async (t) => {
    const { screen, read } = await core(t);
    await startExport(t);
    const w = await t.during({ action: "wait", text: "Exporting", gone: true }, () => screen.runWait(read, { text: "Exporting", gone: true, timeout: 10 }));
    t.check(w.met === true, "not met");
    t.check(!listed(w.obs, "Text", "Exporting…") && listed(w.obs, "Text", "Export done"), "met, but its last read still lists Exporting…");
    t.check(t.fresh().includes("export finished"), "met before the export finished");
  } },
  { name: "wait: ref and state, a button that gets enabled", background: true, run: async (t) => {
    const { d, screen, read } = await core(t);
    const before = await d.observe("dev.axline.fixture", { quiet: true });
    const c = listed(before, "Button", "Continue");
    t.check(c?.state?.includes("disabled"), `Continue isn't listed as disabled before the export: ${JSON.stringify(c)}`);
    await startExport(t);
    const w = await t.during({ action: "wait", ref: c!.ref, state: "enabled" }, () => screen.runWait(read, { ref: c!.ref, state: "enabled", timeout: 10 }, before));
    t.check(w.met === true, "not met");
    const now = w.obs?.elements.find((e: { ref: string }) => e.ref === c!.ref);
    t.check(now && !now.state?.includes("disabled"), `met, but Continue reads ${JSON.stringify(now)}`);
    t.check(t.fresh().includes("export finished"), "met before the export finished");
  } },
  { name: "wait: timeout, when nothing comes", background: true, run: async (t) => {
    const { screen, read } = await core(t);
    const w = await t.during({ action: "wait", text: "Export done", timeout: 0.5 }, () => screen.runWait(read, { text: "Export done", timeout: 0.5 }));
    t.check(w.met === false && w.note === screen.NOT_MET, "met, or no note saying the steps before it ran");
    t.check(w.waited_ms >= 450 && w.waited_ms < 1500, `waited ${w.waited_ms} ms for a 0.5 s timeout`);
    t.check(listed(w.obs, "Text", "export: idle"), "the last read isn't the idle fixture");
  } },
  // Refusals (plan 07). Each refused action must post nothing: the fixture records the helper's events.

  // Apps. A helper of its own denies the fixture (by bundle id, with a name around it, to check the list's parsing).
  { name: "deny: observe, open_app and screenshot refuse a denied app", run: async (t) => {
    const h = t.helperWith({ AXLINE_DENY_APPS: " Some Other App ,DEV.axline.fixture" });
    for (const app of ["AxlineFixture", "dev.axline.fixture"]) {
      const o = await h.call({ cmd: "observe", app, quiet: true });
      t.check(/^refused: AxlineFixture is on the user's list .*\(AXLINE_DENY_APPS\)\. Nothing was read or sent\. .*tell the user/.test(o.error ?? "") && !o.elements,
        `observe ${app}: ${JSON.stringify(o).slice(0, 300)}`);
    }
    await t.act({ action: "open_app", name: "AxlineFixture" }, h);
    t.check(/^refused: .*AXLINE_DENY_APPS/.test(t.reply.error ?? ""), "open_app not refused");
    await t.stopWatch();
    t.check(!t.report.took_focus, "open_app brought the denied app forward");
    const shot = await h.call({ cmd: "screenshot", max: 200 });
    t.check(/^refused: /.test(shot.error ?? "") && !shot.path, `screenshot: ${JSON.stringify(shot)}`);
  } },
  // With nothing observed, input goes to the frontmost app: here the fixture, brought forward by the runner's helper.
  { name: "deny: keys, typing and find_text into a denied frontmost app are refused", run: async (t) => {
    const h = t.helperWith({ AXLINE_DENY_APPS: "dev.axline.fixture" });
    await t.raw({ cmd: "act", action: "open_app", name: "AxlineFixture" });
    // A read first: if the fixture isn't the frontmost app after all, the keys below would go to whichever app is.
    const probe = await h.call({ cmd: "act", action: "find_text", query: "Alpha" });
    if (!/^refused: AxlineFixture/.test(probe.error ?? "")) throw new Error(`the fixture isn't frontmost (find_text: ${JSON.stringify(probe).slice(0, 120)}); not sending keys`);
    for (const action of [{ action: "find_text", query: "Alpha" }, { action: "key", key: "cmd+k" }, { action: "type", text: "hello" }]) {
      await t.act(action, h);
      t.check(/^refused: AxlineFixture is on the user's list/.test(t.reply.error ?? ""), `${action.action} not refused`);
      await t.stopWatch();
      t.check(!Object.keys(t.report.posted ?? {}).length, `${action.action} posted input: ${JSON.stringify(t.report.posted)}`);
    }
    await t.expectNoLog(/menu Ping|field Name/);
  } },
  { name: "deny: click_at on a denied app's window is refused", run: async (t) => {
    const f = (await t.find("Button", "Beta")).f!;
    const h = t.helperWith({ AXLINE_DENY_APPS: "AxlineFixture" });
    await t.act({ action: "click_at", x: f[0] + f[2] / 2, y: f[1] + f[3] / 2 }, h);
    t.check(/^refused: AxlineFixture is on the user's list/.test(t.reply.error ?? ""), "not refused");
    await t.expectNoLog(/Beta/);
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length, `input was posted: ${JSON.stringify(t.report.posted)}`);
  } },
  // loginwindow and WindowServer are out of reach because only apps with a Dock icon are looked at; this test keeps a
  // later change to that filter from letting them in, and checks the caller is told why.
  { name: "observe: system and background processes are refused with the reason", run: async (t) => {
    for (const app of ["loginwindow", "WindowServer", "com.apple.loginwindow"]) {
      const r = await t.raw({ cmd: "observe", app, quiet: true });
      t.check(/^refused: .* is a system process, .*Nothing was read or sent/.test(r.error ?? "") && !r.elements, `${app}: ${JSON.stringify(r).slice(0, 200)}`);
    }
    const dock = await t.raw({ cmd: "observe", app: "Dock", quiet: true });
    t.check(/^Dock runs only in the background .*Nothing was read/.test(dock.error ?? ""), `Dock: ${JSON.stringify(dock).slice(0, 200)}`);
  } },

  // Shortcuts. The decision first, through check_shortcut, which only decides: every system combination, with aliases,
  // extra modifiers and invisible padding, refused; cmd+q and other shortcuts allowed; all allowed with the override.
  { name: "key: the decision on system shortcuts, with aliases and extra modifiers", run: async (t) => {
    const allow = t.helperWith({ AXLINE_ALLOW_SYSTEM_KEYS: "1" }), notOne = t.helperWith({ AXLINE_ALLOW_SYSTEM_KEYS: "true" });
    for (const key of SYSTEM_KEYS) {
      const r = await t.raw({ cmd: "check_shortcut", key });
      t.check(/^refused: .* Nothing was sent\. Reach the goal another way .*AXLINE_ALLOW_SYSTEM_KEYS=1 themselves\.$/.test(r.refused ?? ""), `${JSON.stringify(key)} not refused: ${JSON.stringify(r)}`);
      t.check((await allow.call({ cmd: "check_shortcut", key })).ok, `${JSON.stringify(key)} still refused with AXLINE_ALLOW_SYSTEM_KEYS=1`);
      t.check((await notOne.call({ cmd: "check_shortcut", key })).refused, `${JSON.stringify(key)} allowed with AXLINE_ALLOW_SYSTEM_KEYS=true`);
    }
    for (const key of ["cmd+q", "option+cmd+q", "ctrl+q", "cmd+delete", "cmd+escape", "cmd+shift+j", "return"]) {
      const r = await t.raw({ cmd: "check_shortcut", key });
      t.check(r.ok, `${key} refused: ${JSON.stringify(r)}`);
    }
    const fn = await t.raw({ cmd: "check_shortcut", key: "fn+cmd+ctrl+q" });
    t.check(/^unknown modifier "fn" .*Nothing was sent/.test(fn.error ?? ""), `fn+cmd+ctrl+q: ${JSON.stringify(fn)}`);
  } },
  // Then the real thing, each combination sent as an action: refused, and nothing posted. Only after check_shortcut
  // has said "refused" for it: a key that got through would lock the Mac or log the user out.
  { name: "key: each blocked shortcut is refused and posts nothing", run: async (t) => {
    await t.observe();
    for (const key of SYSTEM_KEYS) {
      const c = await t.raw({ cmd: "check_shortcut", key });
      if (!c.refused) throw new Error(`check_shortcut would send ${JSON.stringify(key)}: not sending it to find out`);
    }
    for (const key of [...SYSTEM_KEYS, "fn+cmd+k"]) {
      await t.act({ action: "key", key });
      t.check(/^(refused: |unknown modifier )/.test(t.reply.error ?? ""), `${JSON.stringify(key)} not refused`);
      await t.stopWatch();
      t.check(!Object.keys(t.report.posted ?? {}).length, `${JSON.stringify(key)} posted input: ${JSON.stringify(t.report.posted)}`);
    }
    await t.expectNoLog(/menu/);
  } },
  // The override's path, with a harmless shortcut put on the list for the test: cmd+shift+j is the fixture's Toggle Mark.
  { name: "key: a refused shortcut goes out with the override (fixture stand-in)", run: async (t) => {
    const blocked = t.helperWith({ AXLINE_TEST_BLOCK_KEYS: "cmd+shift+j" });
    const allowed = t.helperWith({ AXLINE_TEST_BLOCK_KEYS: "cmd+shift+j", AXLINE_ALLOW_SYSTEM_KEYS: "1" });
    for (const h of [blocked, allowed]) await h.call({ cmd: "observe", app: FIXTURE, quiet: true });
    await t.act({ action: "key", key: "cmd+shift+j" }, blocked);
    t.check(/^refused: shift\+cmd\+j is on AXLINE_TEST_BLOCK_KEYS\. Nothing was sent\./.test(t.reply.error ?? ""), "not refused");
    await t.expectNoLog(/Toggle Mark/);
    await t.act({ action: "key", key: "cmd+shift+j" }, allowed);
    await t.expectLog("menu Toggle Mark on");
  } },

  // Menus. The Apple menu's items come from the system, in its language (English on the test Mac; a Chinese-localized
  // fixture still got an English Apple menu), so a Chinese title is checked on the fixture's own stand-in below.
  { name: "menu: the Apple menu's session items are refused", run: async (t) => {
    await t.observe();
    for (const path of APPLE_REFUSED) {
      const c = await t.raw({ cmd: "check_shortcut", path });
      if (!c.refused) throw new Error(`check_shortcut would press ${path.join(" > ")}: not pressing it to find out (${JSON.stringify(c)})`);
    }
    for (const path of [["Apple", "About This Mac"], ["Apple", "System Settings"], ["Apple", "Recent Items"]]) {
      const c = await t.raw({ cmd: "check_shortcut", path });
      t.check(c.ok, `${path.join(" > ")} refused: ${JSON.stringify(c)}`);
    }
    const allow = t.helperWith({ AXLINE_ALLOW_SYSTEM_KEYS: "1" });
    await allow.call({ cmd: "observe", app: FIXTURE, quiet: true });
    for (const path of APPLE_REFUSED) t.check((await allow.call({ cmd: "check_shortcut", path })).ok, `${path.join(" > ")} still refused with the override`);
    for (const path of APPLE_REFUSED) {
      await t.act({ action: "menu", path });
      t.check(/^refused: .* Nothing was pressed\. /.test(t.reply.error ?? ""), `${path.join(" > ")} not refused`);
      await t.stopWatch();
      t.check(!Object.keys(t.report.posted ?? {}).length, `${path.join(" > ")} posted input: ${JSON.stringify(t.report.posted)}`);
    }
  } },
  { name: "menu: items with a blocked shortcut are refused, in any language", run: async (t) => {
    for (const [title, does] of [["立即清倒废纸篓", /option\+shift\+cmd\+delete, which empties the Trash/], ["Empty Bin", /shift\+cmd\+delete, which empties the Trash/]] as const) {
      await t.act({ action: "menu", path: ["Actions", title] });
      t.check(does.test(t.reply.error ?? "") && /Nothing was pressed/.test(t.reply.error), `${title}: not refused, or the error doesn't say why`);
    }
    await t.expectNoLog(/menu (立即清倒废纸篓|Empty Bin)/);
  } },
  { name: "menu: the override presses them (fixture stand-ins)", run: async (t) => {
    const h = t.helperWith({ AXLINE_ALLOW_SYSTEM_KEYS: "1" });
    await h.call({ cmd: "observe", app: FIXTURE, quiet: true });
    await t.act({ action: "menu", path: ["Actions", "立即清倒废纸篓"] }, h);
    await t.expectLog("menu 立即清倒废纸篓");
    await t.act({ action: "menu", path: ["Actions", "Empty Bin"] }, h);
    await t.expectLog("menu Empty Bin");
  } },
  // An open menu's items are listed, so press{ref} and click_at could reach the same item without menu{path}.
  { name: "press and click_at: an open menu's item with a blocked shortcut is refused", run: async (t) => {
    await t.raw({ cmd: "act", action: "press", ref: (await t.find("MenuBarItem", "Actions")).ref });
    const item = await t.find("MenuItem", "立即清倒废纸篓");
    await t.act({ action: "press", ref: item.ref });
    t.check(/^refused: the menu item "立即清倒废纸篓" has the shortcut option\+shift\+cmd\+delete/.test(t.reply.error ?? ""), "press not refused");
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length, `press posted input: ${JSON.stringify(t.report.posted)}`);
    const f = item.f!;
    await t.act({ action: "click_at", x: f[0] + f[2] / 2, y: f[1] + f[3] / 2 });
    t.check(/^refused: the menu item "立即清倒废纸篓"/.test(t.reply.error ?? ""), "click_at not refused");
    await t.stopWatch();
    t.check(!Object.keys(t.report.posted ?? {}).length, `click_at posted input: ${JSON.stringify(t.report.posted)}`);
    await t.expectNoLog(/menu 立即清倒废纸篓/);
  } },

  { name: "screenshot: the fixture's window", run: async (t) => {
    const r = await t.raw({ cmd: "screenshot", max: 800 });
    if (r.path) rmSync(r.path, { force: true });  // in $TMPDIR, which run.ts points at its run folder
    t.check(!r.error, `screenshot failed: ${r.error}`);
    t.check(r.w >= 900 && r.px_w <= 800 && r.px_w > 0, `unexpected size ${JSON.stringify(r)}`);
  } },
  // A floating panel is a window of its own (WeChat's emoji panel): it must be in the picture, and where the reply's
  // frame says, as clicks are aimed by it.
  ...(["Right-click me", "bottom edge"] as const).map((at): Case => ({ name: `screenshot: shows a panel floating over the window (${at})`, run: async (t) => {
    await t.observe();
    const cover = await t.hook({ cmd: "cover", name: at }), [x, y, w, h] = cover.frame;
    t.check(cover.ok, "the fixture's panel never showed");
    const r = await t.raw({ cmd: "screenshot", max: 800 });
    t.check(!r.error, `screenshot failed: ${r.error}`);
    const color = pixels(r.path);
    const at_ = (px: number, py: number) => color(Math.floor(((px - r.x) / r.w) * r.px_w), Math.floor(((py - r.y) / r.h) * r.px_h));
    const orange = ([red, green, blue]: number[]) => red > 200 && green > 100 && green < 190 && blue < 90;
    for (const [dx, dy] of [[4, 4], [w - 4, 4], [w / 2, h / 2], [4, h - 4], [w - 4, h - 4]])
      t.check(orange(at_(x + dx, y + dy)), `no panel at ${x + dx},${y + dy}: ${at_(x + dx, y + dy)} in ${JSON.stringify(r)}`);
    t.check(!orange(at_(x - 6, y + 4)), "the panel is drawn too far left");
    t.check(Math.max(r.px_w, r.px_h) <= 801, `larger than asked for: ${JSON.stringify(r)}`);
  } })),
];
