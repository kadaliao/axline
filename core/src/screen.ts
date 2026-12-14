// The screen as callers see it, shared by the built-in agent (agent.ts) and the MCP server (mcp.ts):
// waiting until it settles after an action, and telling a caller what an action changed.
import { render, renderElement, renderHead, type Element, type Observation } from "./driver.ts";
import { setting } from "./env.ts";

const env = process.env;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const isBrowser = (app = "") => /safari|chrome|edge|firefox|arc|浏览器/i.test(app);

/** An element's line without its ref. */
const line = (e: Element) => renderElement(e).slice(e.ref.length + 1);
const lines = (o: Observation, f: (e: Element) => string) =>
  o.error || !o.elements ? `error: ${o.error ?? ""}` : `${renderHead(o)}\n${o.elements.map(f).join("\n")}`;
/**
 * The screen as settling compares it: without refs, so an app that hands out new element objects (new refs) on every
 * read can still be seen to settle, and without slider values, which move by themselves (a playing video's
 * position) and would keep a screen from ever settling. A slider an action moved shows in the reply all the same
 * (describe compares exact lines); the wait for it just runs the quiet time.
 */
export const shape = (o: Observation) => lines(o, (e) => (e.role === "Slider" && e.value !== undefined ? line({ ...e, value: undefined }) : line(e)));
/** Every line without refs, values included: "did the screen change at all". */
const exact = (o: Observation) => lines(o, line);

/** Waits in ms. Mutable so tests can shorten them. */
export const waits = {
  poll: 50,           // between reads; a quiet read costs 15-60 ms
  quiet: 600,         // an unchanged screen means "the action did nothing" only after this long,
  quietBrowser: 1200, // or this long in a browser, where page loads start late
  quietStep: 300,     // the same inside a batch, before the next step (browsers keep quietBrowser)
  max: 3000,
  // The wait action (waitFor). Its polls start at waitPoll and back off to waitPollMax: what it waits for takes
  // seconds, so being up to half a second late costs little, and a 2-minute wait stays near 250 reads, not 1200.
  waitPoll: 100,
  waitPollMax: 500,
  waitDefault: 30_000,
  waitMax: 120_000,
};

/**
 * Re-read the UI until it stops changing (window opened, page loaded), up to waits.max.
 * read(quiet): one observation. The first read may bring the window forward; the polls after it are quiet
 * (no raising, no glow), and the last one decides which refs can be acted on.
 * before: shape() of the screen the action ran on. While the screen still equals it, the action may just be
 * slow to show (page loads start late), so "nothing changed" is accepted only after the quiet time.
 * enough: stop as soon as this holds (an expected text is up). min: don't stop for stability before this many ms
 * (a settings pane highlights its row at once and switches its title a few hundred ms later).
 */
export async function settle(read: (quiet: boolean) => Promise<Observation>,
    opts: { before?: string; enough?: (o: Observation) => boolean; step?: boolean; min?: number } = {}): Promise<Observation> {
  const t0 = performance.now(), { before, enough } = opts;
  let prev = await read(false), was = shape(prev), stable = 0, reads = 1, why = "max";
  let first = before !== undefined && was !== before ? Math.round(performance.now() - t0) : -1;
  const quiet = isBrowser(prev.app) ? waits.quietBrowser : opts.step ? waits.quietStep : waits.quiet;
  while (performance.now() - t0 < waits.max) {
    if (enough?.(prev)) { why = "enough"; break; }
    const moved = before === undefined || was !== before, early = performance.now() - t0 < (opts.min ?? 0);
    if (!early && (moved ? stable >= 1 : stable >= 2 && performance.now() - t0 >= quiet)) { why = moved ? "stable" : "unchanged"; break; }
    await sleep(waits.poll);
    const cur = await read(true), now = shape(cur);
    reads++;
    stable = now === was ? stable + 1 : 0;
    if (first < 0 && before !== undefined && now !== before) first = Math.round(performance.now() - t0);
    prev = cur; was = now;
  }
  // For tuning the waits: when the change first showed and why the wait ended.
  if (setting("AXLINE_SETTLE_LOG")) process.stderr.write(`settle: ${why} after ${Math.round(performance.now() - t0)} ms, ${reads} reads, first change at ${first < 0 ? "-" : `${first} ms`}\n`);
  return prev;
}

// ---- Text matching (the wait action here, the agent's finish check in agent.ts) ----

// Case, width, line breaks and digit grouping ("6,912", "6 912" vs "6912") don't matter (NFKC turns no-break spaces into
// spaces), nor invisible format marks (Calculator writes "‎21" and "‎7‎+‎7").
export const norm = (s: string) => s.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase().replace(/(\d)[,' ](?=\d{3}(?!\d))/g, "$1").replace(/\s+/g, " ").trim();
export const textOf = (e: Element) => [e.label, e.value].filter(Boolean).join(" ");

const alnum = /[a-z0-9]/;
/**
 * `want` in `text` as a whole token: a digit or latin letter may not continue it on either side, so "444" is not in
 * "4440", "-444" or "444.5", and "port" not in "report". Chinese and Japanese have no word breaks and match anywhere.
 * Both sides are norm()ed.
 */
export function has(text: string, want: string): boolean {
  if (!want) return false;
  const num0 = /^\d/.test(want), num1 = /\d$/.test(want);
  for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
    const b = text[i - 1] ?? "", bb = text[i - 2] ?? "", a = text[i + want.length] ?? "", aa = text[i + want.length + 1] ?? "";
    if (alnum.test(want[0]) && alnum.test(b)) continue;
    if (alnum.test(want.at(-1)!) && alnum.test(a)) continue;
    if (num0 && ((b === "." && /\d/.test(bb)) || (/[-−]/.test(b) && !alnum.test(bb)))) continue;  // 1.444, -444
    if (num1 && a === "." && /\d/.test(aa)) continue;                                             // 444.5
    return true;
  }
  return false;
}

// ---- Waiting for a condition: wait{text?, gone?, ref?, state?, timeout?} ----

/** What a wait waits for. timeout is in seconds: callers write 60 for a minute, and 60 ms would always time out. */
export type WaitFor = { text?: string; gone?: boolean; ref?: string; state?: "enabled" | "checked" | "selected"; timeout?: number | string };
export type Waited = { obs: Observation; met: boolean; waited_ms: number; stopped?: string };

/** Why a wait can't run, if it can't. */
export const badWait = (w: WaitFor) =>
  !w.text?.trim() && !w.ref ? "wait needs text or ref" : w.state && !w.ref ? "wait needs a ref for state" : undefined;

/**
 * Whether the condition holds on this screen. text: in the window title or in any element's label or value. Unlike
 * the finish check, controls and fields count: a wait proves nothing, and a "Done" button or a filled field coming up
 * is a common thing to wait for. ref: that element is listed, with the state if one is given. gone: the opposite.
 */
export function holds(w: WaitFor, o: Observation): boolean {
  // Nothing of an app that isn't running is on screen; any other unreadable screen says nothing either way.
  if (o.error || !o.elements) return !!w.gone && !!o.error?.startsWith("app not running");
  let on = true;
  if (w.text) {
    const t = norm(w.text);
    on = has(norm(o.window ?? ""), t) || o.elements.some((e) => has(norm(textOf(e)), t));
  }
  if (w.ref && on) {
    const e = o.elements.find((x) => x.ref === w.ref);
    on = !!e && (!w.state || (w.state === "enabled" ? !e.state?.includes("disabled") : !!e.state?.includes(w.state)));
  }
  return w.gone ? !on : on;
}
// Errors that waiting won't fix (the helper says so in them): stop at once instead of polling them for minutes.
const hopeless = (o: Observation) => !!o.error && /retrying won't help|permission is missing/i.test(o.error);

/**
 * Read until the condition holds, or for the timeout. read() must be quiet (no raising, no glow): a wait only
 * looks. A read that fails (the app not running yet, no window yet) counts as "not yet", so a wait can start before
 * the app or window it waits on is up.
 */
export async function waitFor(read: () => Promise<Observation>, w: WaitFor): Promise<Waited> {
  const s = Number(w.timeout);
  const limit = w.timeout === undefined || !Number.isFinite(s) ? waits.waitDefault : Math.min(Math.max(s * 1000, 0), waits.waitMax);
  const t0 = performance.now();
  let gap = waits.waitPoll;
  for (;;) {
    const obs = await read(), waited_ms = Math.round(performance.now() - t0);
    if (holds(w, obs)) return { obs, met: true, waited_ms };
    const left = limit - (performance.now() - t0);
    if (hopeless(obs)) return { obs, met: false, waited_ms, stopped: obs.error };
    if (left <= 0) return { obs, met: false, waited_ms };
    await sleep(Math.min(gap, left));
    gap = Math.min(gap * 1.5, waits.waitPollMax);
  }
}

/** One step's entry in an act reply's results. met, waited_ms: a wait's; obs: a wait's last read (not sent). */
export type StepResult = { ok?: boolean; error?: string; target?: string; via?: string; note?: string; met?: boolean; waited_ms?: number; obs?: Observation };
/** A timed-out wait doesn't undo what ran before it: say so, so it isn't done twice. */
export const NOT_MET = "not met in time. The steps before it did run: don't redo them. Check the screen, then wait longer or go on another way.";
/**
 * A wait step's result for an act reply; obs (its last read) is the screen to reply with. on: the screen the caller
 * planned on. A ref that isn't on it is refused at once, like any action's: waiting would only run out the timeout.
 */
export async function runWait(read: () => Promise<Observation>, w: WaitFor,
    on?: Observation): Promise<StepResult> {
  const bad = badWait(w);
  if (bad) return { error: bad };
  if (w.ref && on?.elements && !on.error && !on.elements.some((e) => e.ref === w.ref)) return { error: "unknown ref" };
  const r = await waitFor(read, w);
  return { met: r.met, waited_ms: r.waited_ms, ...(r.met ? {} : { note: r.stopped ? "stopped: the screen can't be read (see below)." : NOT_MET }), obs: r.obs };
}

const CHANGERS = ["press", "open", "menu", "open_app", "open_url", "click_visual", "click_at"];
/** Actions after which the screen is expected to change (so refs may be gone and the next step must wait). */
export const changesUI = (a: { action: string; key?: string }) => CHANGERS.includes(a.action) ||
  (a.action === "key" && !!a.key && (a.key.includes("+") || a.key === "return"));
/**
 * Pause before the next step of a batch. Accessibility actions (AXPress, set value, inserted text) are done
 * when they return; keys, clicks and scrolls are events the app handles later, so give it a moment.
 */
export const gapAfter = (a: { action: string }, res: { via?: string }) =>
  ["key", "click_at", "scroll"].includes(a.action) || res.via === "keyboard" || res.via === "click" ? 40 : 0;

/**
 * Run a caller's batch (MCP act{..., then}) in order, stopping at the first error or at a wait that was not met
 * (the steps after it count on its condition). Before the step after a screen-changing one, wait for the screen to
 * settle: keys must reach a window that just opened, and a ref that went away must fail ("unknown ref") instead of
 * hitting something else. Runs of presses (keypads) go straight on.
 * Returns the results and the shape of the last screen read (for the final settle's `before`).
 */
export async function runSteps<S extends { action: string; key?: string },
    R extends { error?: string; via?: string; met?: boolean; obs?: Observation }>(steps: S[],
    run: (s: S) => Promise<R>, wait: (before: string | undefined) => Promise<Observation>, screen?: string) {
  const results: R[] = [];
  for (const [k, s] of steps.entries()) {
    const r = await run(s);
    results.push(r);
    if (r.obs) screen = shape(r.obs);  // a wait's last read: what the next step's change is measured against
    const next = steps[k + 1];
    if (r.error || r.met === false || !next) break;
    if (changesUI(s) && !(s.action === "press" && next.action === "press")) screen = shape(await wait(screen));
    else { const gap = gapAfter(s, r); if (gap) await sleep(gap); }
  }
  return { results, screen };
}

// ---- What changed, for act replies ----

export type Changes = { other: boolean; added: Element[]; gone: Element[]; changed: [before: Element, now: Element][] };
const otherWindow = (a: Observation, b: Observation) => a.app !== b.app ||
  (a.window_id !== undefined && b.window_id !== undefined ? a.window_id !== b.window_id : a.window !== b.window);
/** Refs are stable, so elements are matched by ref: new refs, refs that went away, refs whose line changed. */
export function changes(prev: Observation, cur: Observation): Changes {
  const was = new Map(prev.elements.map((e) => [e.ref, e])), now = new Set(cur.elements.map((e) => e.ref));
  const added: Element[] = [], changed: [Element, Element][] = [];
  for (const e of cur.elements) {
    const p = was.get(e.ref);
    if (!p) added.push(e); else if (renderElement(p) !== renderElement(e)) changed.push([p, e]);
  }
  return { other: otherWindow(prev, cur), added, gone: prev.elements.filter((e) => !now.has(e.ref)), changed };
}
/** Too much changed for a list of changes to be easier to follow than the whole screen. */
export const bigChange = (c: Changes, cur: Observation) => {
  const n = c.added.length + c.gone.length + c.changed.length;
  return c.other || n > 40 || n > 0.4 * cur.elements.length;
};
const count = (c: Changes) => [c.added.length && `${c.added.length} new`, c.changed.length && `${c.changed.length} changed`,
  c.gone.length && `${c.gone.length} gone`].filter(Boolean).join(", ");

/** After this many change-only replies in a row the next one repeats the full screen, so the caller's copy can't drift. */
export const FULL_AFTER = 4;
const NO_EFFECT = "did not change: the action probably had no effect. Don't repeat it; try another element, menu{path}, a shortcut key, or screenshot.";

/**
 * The screen part of an act reply, given what the caller saw last (`prev`) and how many change-only replies it has
 * had in a row. A reply is one of:
 * - "same": nothing changed; the caller's screen and all its refs still hold.
 * - "diff": only the changed lines (+ new, ~ changed, - gone); every other ref is unchanged.
 * - "full": the whole screen (first sight, another window, a big change, or every FULL_AFTER+1 replies).
 * Readers are often small models, so each reply says in words which refs still hold.
 */
export function describe(prev: Observation | undefined, cur: Observation, diffsInRow = 0,
    opts: { waited?: boolean } = {}): { kind: "same" | "diff" | "full"; text: string } {
  const full = (head: string) => ({ kind: "full" as const, text: `${head}${head ? "\n" : ""}${render(cur)}` });
  if (!prev || prev.error || !prev.elements || cur.error || !cur.elements) return full("");
  const c = changes(prev, cur);
  // A dialog that opens or closes changes what can be used (the window behind a sheet waits): say so first, and
  // send the whole screen so its buttons (or what is usable again) are in front of the caller.
  if (cur.sheet !== prev.sheet) return full(cur.sheet !== undefined
    ? `changed: a dialog is up${cur.sheet ? `: "${cur.sheet}"` : ""}. Its controls are listed first; full screen below.`
    : "changed: the dialog closed. Full screen below; refs that are not in it are gone.");
  // Before the no-change test: a new window can look exactly like the old one ("Untitled", empty).
  if (c.other) return full(`changed: now in ${cur.app} | ${cur.window}${cur.window === prev.window && cur.app === prev.app ? " (another window)" : ""}. Use only the refs below.`);
  if (exact(prev) === exact(cur)) {
    // After waits alone, "the action had no effect, don't repeat it" would be wrong: a wait has no effect to have.
    const none = opts.waited ? "did not change while waiting." : NO_EFFECT;
    if (render(prev) === render(cur)) return { kind: "same", text: `${none}\nThe screen is the same as in your last reply, and all its refs still hold.\n${renderHead(cur)}` };
    return full(`${none}\nThis app renumbered its elements: use only the refs below.`);
  }
  const what = count(c) || "only the window line";
  if (bigChange(c, cur) || diffsInRow >= FULL_AFTER) return full(`changed: ${what}. Full screen below; refs that are not in it are gone.`);
  // New and changed lines in screen order (so their place among the others shows), then the gone ones.
  const added = new Set(c.added), was = new Map(c.changed.map(([p, n]) => [n, p]));
  const lines = [
    ...cur.elements.flatMap((e) => added.has(e) ? [`+ ${renderElement(e)}`] : was.has(e) ? [`~ ${renderElement(e)}   (was: ${line(was.get(e)!)})`] : []),
    ...c.gone.map((e) => `- ${renderElement(e)}`),
  ];
  return { kind: "diff", text: `changed: ${what}. Only these lines changed (+ new, ~ changed, - gone: don't use it); ` +
    `every other ref from your last screen is unchanged and still valid.\n${renderHead(cur)}${lines.length ? `\n${lines.join("\n")}` : ""}` };
}

// ---- Password fields and quit apps ----

/** The role the helper lists password fields with. It never sends their text, only [filled] when they hold some. */
export const SECURE = "SecureTextField";
export const REDACTED = "(redacted)";
/**
 * A step as logs and traces may keep it: the text of a type or set_value into a password field on `on` (the screen it
 * was planned on) blanked. The helper never sends a password field's value, so what a step typed is the only copy.
 */
export function redactStep<S extends { action: string; ref?: string; text?: string }>(step: S, on?: Observation): S {
  if (!["type", "set_value"].includes(step.action) || step.text === undefined || !step.ref) return step;
  const e = on?.elements?.find((x) => x.ref === step.ref);
  return e?.role === SECURE ? { ...step, text: REDACTED } : step;
}

/**
 * One read of the caller's app (`app`, else the frontmost one). When that app is no longer running (it quit, say after
 * cmd+q), the frontmost app is read instead, and `quit` names the app that went, so the reply can say so rather than
 * show another app's screen as if it were the same task's.
 */
export async function readFollowing(observe: (app?: string, opts?: { quiet?: boolean }) => Promise<Observation>,
    app: string | undefined, quiet: boolean): Promise<{ obs: Observation; quit?: string }> {
  const o = await observe(app, { quiet });
  if (!app || !o.error?.startsWith("app not running")) return { obs: o };
  return { obs: await observe(undefined, { quiet }), quit: app };
}
/** The line an act reply starts its screen with when the app it worked in quit. */
export const quitLine = (app: string, now: Observation) =>
  `${app} quit: it is no longer running.${now.app ? ` The screen below is ${now.app}, the app now in front.` : ""}`;

/** An act reply: each step's result (a wait's last read left out: the screen part shows it), then the screen. */
export const actReply = (results: { obs?: Observation }[], batch: boolean, screen: string) => {
  const rs = results.map(({ obs: _, ...r }) => r);
  return `${batch ? `results: ${JSON.stringify(rs)}` : `result: ${JSON.stringify(rs[0])}`}\n\n${screen}`;
};
