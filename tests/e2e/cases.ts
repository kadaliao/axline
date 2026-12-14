// The end-to-end tests, one per action and control. Each starts from a reset fixture that is not the frontmost
// app, acts once through the helper (t.act), and checks the fixture's own event log, so a test fails when the
// app didn't see the action, whatever the screen looks like.
//
// xfail: the helper can't do this today. It names the plan that should fix it, and the test stays as strict as
// it will be then; a fix shows up as an unexpected pass. background: the action must also leave focus and the
// pointer alone (plan 06); an object there marks that check as an expected failure.
import { rmSync } from "node:fs";
import type { T } from "./run.ts";
import type { Observation } from "../../core/src/driver.ts";

export type Expect = string | RegExp;
type Known = { plan?: string; why: string };
export type Case = { name: string; tab?: "Table" | "Outline" | "Browser" | "Web"; xfail?: Known; background?: true | Known; run: (t: T) => Promise<void> };

const SECRET = "hunter2-Zq9";  // typed into the password field; must never come back from the helper

/**
 * The core's wait code (core/src/screen.ts runWait) reading the fixture through the core's own MacDriver, with
 * quiet reads as under MCP and the agent. Loaded after t.core(), which picks the helper binary driver.ts uses.
 */
async function core(t: T) {
  const d = await t.core();
  const screen = await import("../../core/src/screen.ts");
  return { d, screen, read: () => d.observe("dev.ocu.fixture", { quiet: true }) };
}
const listed = (o: Observation | undefined, role: string, label: string) => o?.elements?.find((e) => e.role === role && e.label === label);
const startExport = async (t: T) => t.step({ action: "press", ref: (await t.find("Button", "Start Export")).ref });

const raises: Known = { plan: "06", why: "brings the app forward before acting (focusTarget)" };

export const cases: Case[] = [
  // Reading.
  { name: "observe: lists the status line and the window", run: async (t) => {
    const o = await t.observe();
    t.check(o.app === "OcuFixture" && o.window === "OcuFixture", `observed ${o.app} / ${o.window}`);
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
    await t.act({ cmd: "observe", app: "dev.ocu.fixture" });
    t.check(t.reply.elements?.length > 0, "nothing listed");
  } },
  { name: "observe: an app that isn't running is an error", run: async (t) => {
    const r = await t.raw({ cmd: "observe", app: "dev.ocu.no-such-app", quiet: true });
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
    await t.act({ action: "type", ref: (await t.find("TextField", "Password")).ref, text: SECRET });
    await t.expectLog(`secure field Password changed (${SECRET.length} characters)`);
  } },
  { name: "password: the typed text never comes back", run: async (t) => {
    await t.step({ action: "type", ref: (await t.find("TextField", "Password")).ref, text: SECRET });
    const seen = JSON.stringify(await t.observe()) + JSON.stringify(await t.raw({ cmd: "act", action: "find_text", query: SECRET }));
    t.check(!seen.includes(SECRET), "the secret is in a helper reply");
  } },
  { name: "password: listed as a secure field, without a value", xfail: { plan: "07", why: "listed as TextField, with one masking character per typed one as its value" }, run: async (t) => {
    await t.step({ action: "type", ref: (await t.find("TextField", "Password")).ref, text: SECRET });
    const o = await t.observe();
    const pw = o.elements.find((e) => e.label === "Password");
    t.check(pw?.role === "SecureTextField" && pw.value === undefined, `listed as ${JSON.stringify(pw)}`);
  } },
  { name: "password: typing without a ref into it is refused", xfail: { plan: "07", why: "types into the focused password field" }, run: async (t) => {
    await t.find("TextField", "Password");
    await t.hook({ cmd: "focus", name: "Password" });
    await t.act({ action: "type", text: SECRET });
    await t.expectNoLog(/secure field/);
    t.check(t.reply.error, "no refusal");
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
  { name: "find_text: a row that isn't listed", xfail: { why: "the hit's context is cut at 30 texts and can lose the hit itself" }, run: async (t) => {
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
    await t.act({ action: "open_app", name: "OcuFixture" });
    t.check(t.reply.ok, "open_app failed");
    await t.stopWatch();
    t.check(t.report.front_after === "fixture", `frontmost afterwards: ${t.report.front_after}`);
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
    const before = await d.observe("dev.ocu.fixture", { quiet: true });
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
  { name: "screenshot: the fixture's window", run: async (t) => {
    const r = await t.raw({ cmd: "screenshot", max: 800 });
    if (r.path) rmSync(r.path, { force: true });  // in $TMPDIR, which run.ts points at its run folder
    t.check(!r.error, `screenshot failed: ${r.error}`);
    t.check(r.w >= 900 && r.px_w <= 800 && r.px_w > 0, `unexpected size ${JSON.stringify(r)}`);
  } },
];
