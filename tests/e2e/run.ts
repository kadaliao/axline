#!/usr/bin/env bun
// End-to-end tests of the helper (axline-mac) against the fixture app in tests/fixture. Builds both, launches the
// fixture, drives the helper directly over its JSON protocol, and after each action checks what the fixture
// says happened to it (its event log), plus whether the action took focus or moved the pointer.
//
//   bun tests/e2e/run.ts [words…] [--overlay] [--verbose]
//
// Words pick the tests whose names contain any of them. --overlay keeps the helper's cursor and glow (off by
// default, so a run is less in the user's way). --verbose prints every helper reply.
//
// This drives a real window on the desktop: the terminal needs Accessibility, the screen must be unlocked, and
// the run takes focus now and then. It stays out of `bun test` for that reason. See CONTRIBUTING.md.
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cases, type Case, type Expect } from "./cases.ts";
import { setting } from "../../core/src/env.ts";

const root = resolve(import.meta.dir, "../..");
const build = join(root, "tests/.build");
const runDir = join(build, "run");
const appDir = join(build, "AxlineFixture.app");
const fixtureBin = join(appDir, "Contents/MacOS/AxlineFixture");
const helperBin = setting("AXLINE_MAC_BIN") ?? join(root, "mac/.build/release/axline-mac");
const logPath = join(runDir, "events.log");
export const FIXTURE = "dev.axline.fixture";
const FIXTURE_EO = "Ekzempla Aplikaĵo";  // also in cases.ts

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const overlay = args.includes("--overlay");
const words = args.filter((a) => !a.startsWith("--"));

// MARK: processes

/** A child that speaks one JSON object per line on stdin and stdout, replies matched by id. */
class Lines {
  proc;
  private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  private id = 1;
  dead?: string;
  constructor(readonly name: string, bin: string, env: Record<string, string>) {
    this.proc = spawn(bin, [], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    createInterface({ input: this.proc.stdout! }).on("line", (l) => {
      let m: any;
      try { m = JSON.parse(l); } catch { return; }
      this.pending.get(m.id)?.res(m);
      this.pending.delete(m.id);
    });
    // AppKit logs a line or two at launch; keep them out of the report unless asked for.
    this.proc.stderr!.on("data", (b) => { if (verbose) process.stderr.write(`[${name}] ${b}`); });
    this.proc.on("exit", (code, sig) => {
      this.dead = `${name} exited (${sig ?? code})`;
      for (const p of this.pending.values()) p.rej(new Error(this.dead));
      this.pending.clear();
    });
  }
  call(req: object, ms = 10000): Promise<any> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    const id = this.id++;
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`${this.name} did not answer ${JSON.stringify(req)} within ${ms / 1000} s`)); }, ms);
      this.pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
      this.proc.stdin!.write(JSON.stringify({ ...req, id }) + "\n");
    });
  }
  close() { this.proc.stdin!.end(); setTimeout(() => this.proc.kill(), 1000).unref(); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newer = (a: string, ...b: string[]) => !existsSync(a) || b.some((p) => statSync(p).mtimeMs > statSync(a).mtimeMs);

function sh(cmd: string, argv: string[], cwd: string) {
  const r = spawnSync(cmd, argv, { cwd, encoding: "utf8" });
  if (r.status !== 0) { console.error(`${cmd} ${argv.join(" ")} failed:\n${r.stdout}${r.stderr}`); process.exit(2); }
}

// MARK: one test's view of the world

export type El = { ref: string; role: string; label: string; value?: string; state?: string[]; f?: [number, number, number, number] };
export type Obs = { app: string; window: string; sheet?: string; elements: El[]; others?: string[]; error?: string };

export class T {
  action?: any;       // the action under test
  reply?: any;        // the reply to it
  report?: any;       // what happened to focus and the pointer during it
  watching = false;
  logAt = 0;
  last?: Obs;
  drivers: { close(): void }[] = [];
  constructor(readonly helper: Lines, readonly fixture: Lines) {}

  /** A quiet read (no raising, no glow), so reading doesn't disturb what the test measures. */
  async observe(): Promise<Obs> {
    const o: Obs = await this.helper.call({ cmd: "observe", app: FIXTURE, quiet: true });
    if (verbose) console.log("    observe:", o.elements?.map((e) => `${e.ref} ${e.role} ${JSON.stringify(e.label)}`).join(", "));
    if (o.error) throw new Error(`observe failed: ${o.error}`);
    return (this.last = o);
  }
  /** The listed element with this role and label, waiting up to `ms` for it to show up. */
  async find(role: string, label: string | RegExp, ms = 1500): Promise<El> {
    const end = Date.now() + ms;
    for (;;) {
      const o = await this.observe();
      const hit = o.elements.find((e) => e.role === role && (typeof label === "string" ? e.label === label : label.test(e.label)));
      if (hit) return hit;
      if (Date.now() > end) {
        const near = o.elements.filter((e) => e.role === role).map((e) => JSON.stringify(e.label)).slice(0, 12).join(", ");
        throw new Error(`not listed: ${role} ${label}${near ? ` (listed ${role}s: ${near})` : ` (no ${role} listed)`}`);
      }
      await sleep(100);
    }
  }
  /** A helper request outside the action under test (screenshot, a read-only act). */
  async raw(req: object) {
    const r = await this.helper.call(req, 20000);
    if (verbose) console.log("    reply:", JSON.stringify(r));
    return r;
  }
  /** Setup through the helper: must succeed, isn't measured, and hands focus away again afterwards. */
  async step(action: object, settle = 150) {
    const r = await this.raw({ cmd: "act", ...action });
    if (!r.ok) throw new Error(`setup ${JSON.stringify(action)} failed: ${JSON.stringify(r)}`);
    await sleep(settle);
    await yieldFocus(this.fixture);
    this.logAt = logLines().length;
  }
  /** Setup through the fixture's own hook (focus a field), not through the helper. */
  hook(req: object) { return this.fixture.call(req); }
  /** The action under test, watched for focus and pointer changes; `via` another helper than the runner's. */
  async act(action: object, via: Lines = this.helper): Promise<any> {
    await this.fixture.call({ cmd: "watch", helper: via.proc.pid });
    this.watching = true;
    this.logAt = logLines().length;
    this.action = action;
    this.reply = await via.call({ cmd: "act", ...action }, 20000);
    if (verbose) console.log("    reply:", JSON.stringify(this.reply));
    return this.reply;
  }
  /**
   * A helper process of its own, started with extra settings (AXLINE_DENY_APPS, AXLINE_ALLOW_SYSTEM_KEYS, ...), which
   * the helper reads once at start. Same binary and overlay setting as the runner's; it has observed nothing yet.
   * Closed when the test ends.
   */
  helperWith(env: Record<string, string>): Lines {
    const h = new Lines("axline-mac (own settings)", helperBin, { TMPDIR: runDir + "/", ...(overlay ? {} : { AXLINE_OVERLAY: "0" }), ...env });
    this.drivers.push(h);
    return h;
  }
  /** Core code under test that drives the helper itself (a wait), watched like act; `action` labels it. */
  async during(action: object, run: () => Promise<any>): Promise<any> {
    await this.fixture.call({ cmd: "watch", helper: this.helper.proc.pid });
    this.watching = true;
    this.logAt = logLines().length;
    this.action = action;
    const r = await run();
    const { obs: _, ...shown } = r ?? {};  // a wait's last read: the whole screen, too long for the report
    this.reply = shown;
    return r;
  }
  /**
   * The core's own MacDriver (core/src/driver.ts), on a helper process of its own, for tests of core code that
   * reads through one: the code then runs as it does under MCP and the agent, instead of being copied here.
   * Same helper binary and overlay setting as the runner's; closed when the test ends. Its refs are its own.
   */
  async core() {
    process.env.AXLINE_MAC_BIN = helperBin;  // read once, when driver.ts first loads
    if (!overlay) process.env.AXLINE_OVERLAY = "0";
    const { MacDriver } = await import("../../core/src/driver.ts");
    const d = new MacDriver();
    this.drivers.push(d);
    return d;
  }
  async stopWatch() {
    if (!this.watching) return;
    this.watching = false;
    this.report = await this.fixture.call({ cmd: "report" });
  }
  /** Fixture events since the action started. */
  fresh() { return logLines().slice(this.logAt); }
  /** Wait for an event line equal to `want` (or matching it). */
  async expectLog(want: Expect, ms = 2000) {
    const ok = (l: string) => typeof want === "string" ? l === want : want.test(l);
    const end = Date.now() + ms;
    while (!this.fresh().some(ok)) {
      if (Date.now() > end) throw new Error(`fixture never reported ${JSON.stringify(String(want))}`);
      await sleep(25);
    }
  }
  /** No event matching `want` within `ms`. */
  async expectNoLog(want: RegExp, ms = 400) {
    await sleep(ms);
    const hit = this.fresh().find((l) => want.test(l));
    if (hit) throw new Error(`fixture reported ${JSON.stringify(hit)}, which shouldn't have happened`);
  }
  check(ok: unknown, why: string) { if (!ok) throw new Error(why); }
}

function logLines(): string[] {
  const s = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  return s.split("\n").filter(Boolean);
}

/** Hand focus to another app, so a test can see whether its action takes it. Stops the run if another app's
 *  window covers the fixture: a click the helper sends without raising the fixture would land in that app. */
async function yieldFocus(fixture: Lines) {
  const y = await fixture.call({ cmd: "yield" });
  if (y.covered_by?.length) {
    console.error(`\nstopping: ${y.covered_by.join(", ")} has a window over the fixture's. Stray clicks would land there.`);
    throw new Stop();
  }
  return y;
}
class Stop extends Error {}

/** Seconds since the last keyboard or mouse input, from the HID system (also counts input the helper posts). */
function idleSeconds(): number {
  const r = spawnSync("ioreg", ["-c", "IOHIDSystem", "-d", "4"], { encoding: "utf8" });
  const m = r.stdout?.match(/"HIDIdleTime" = (\d+)/);
  return m ? Number(m[1]) / 1e9 : Infinity;
}

/** Wait until the user has left the keyboard and mouse alone for a few seconds. The suite types and presses
 *  return; if the user switched windows in the middle, that input would land in their app. `quietSince` is
 *  when the helper last sent input, so its own events don't count as the user's. */
async function waitForIdle(quietSince: number) {
  const need = 3, give = 120;
  const busy = () => { const idle = idleSeconds(); return idle < need && idle < (performance.now() - quietSince) / 1000 - 0.2; };
  if (!busy()) return;
  process.stdout.write(`         (waiting for keyboard and mouse to be idle for ${need} s…)`);
  const end = performance.now() + give * 1000;
  while (idleSeconds() < need) {
    if (performance.now() > end) { console.error(`\nstopping: the Mac has been in use for ${give} s.`); throw new Stop(); }
    await sleep(250);
  }
  process.stdout.write("\n");
}

// MARK: results

type Outcome = "pass" | "FAIL" | "xfail" | "XPASS";
type Row = { name: string; outcome: Outcome; ms: number; detail?: string; t?: T; why?: string };

const focusCol = (r: any) => !r ? "" : r.took_focus ? "took focus" : "focus kept";
const pointerCol = (r: any) => !r ? "" : !r.pointer_moved ? "pointer still"
  : r.pointer_back === undefined ? "pointer moved (user moved it too)" : r.pointer_back ? "pointer moved, put back" : "pointer moved, LEFT THERE";

/** The disturbance problems the helper promises never to cause today: the pointer it moves goes back. */
function pointerLeft(r: any) {
  return r?.pointer_moved && r.pointer_back === false ? `the pointer was left where the action moved it` : undefined;
}
function backgroundProblem(r: any) {
  if (!r) return "no disturbance report";
  const p = [r.took_focus && "it took focus", r.pointer_moved && "it moved the pointer"].filter(Boolean);
  return p.length ? p.join(" and ") : undefined;
}
// Real clicks, click_at and scroll put the pointer back 30 ms (scroll: 100 ms) after posting their events. Now
// and then the posted events are applied after that, and the pointer stays where the helper clicked: 3 of 21
// such actions over three full runs, 0 of 24 run alone. A helper bug of its own, so it gets its own row, listed only
// when it happens, instead of failing whichever test it hit.
const pointerRace = { why: "the pointer is put back a fixed 30 ms after the click is posted, and sometimes the click is applied later" };
const restores = (t: T) => ["click", "double-click"].includes(t.reply?.via) || ["click_at", "scroll"].includes(t.action?.action);

const planText = (x: { plan?: string; why: string }) => `${!x.plan ? "known bug, no plan yet" : x.plan.includes(",") ? `plans ${x.plan}` : `plan ${x.plan}`}: ${x.why}`;

async function runOne(c: Case, helper: Lines, fixture: Lines): Promise<Row[]> {
  const t = new T(helper, fixture);
  const t0 = performance.now();
  let err: string | undefined, raced = false;
  try {
    await fixture.call({ cmd: "reset", tab: c.tab ?? "Table", web: c.tab === "Web" }, 15000);
    await yieldFocus(fixture);
    await c.run(t);
    await t.stopWatch();
    err = pointerLeft(t.report);
    if (err && restores(t)) { raced = true; err = undefined; }
  } catch (e) {
    if (e instanceof Stop) { for (const d of t.drivers) d.close(); throw e; }
    err = (e as Error).message;
    await t.stopWatch().catch(() => {});
  }
  for (const d of t.drivers) d.close();
  const ms = Math.round(performance.now() - t0);
  const detail = [err, t.reply && `helper replied ${JSON.stringify(t.reply)}`,
    err && t.fresh().length ? `fixture events: ${JSON.stringify(t.fresh())}` : undefined].filter(Boolean).join("\n         ");
  const rows: Row[] = [];
  const outcome: Outcome = c.xfail ? (err ? "xfail" : "XPASS") : err ? "FAIL" : "pass";
  rows.push({ name: c.name, outcome, ms, t, detail: err || outcome === "XPASS" ? detail : undefined, why: c.xfail && planText(c.xfail) });
  // Plan 06's check: the action left focus and the pointer alone. Only meaningful once the action worked.
  if (c.background && !err) {
    const bad = backgroundProblem(t.report);
    const x = typeof c.background === "object" ? c.background : undefined;
    const o: Outcome = x ? (bad ? "xfail" : "XPASS") : bad ? "FAIL" : "pass";
    rows.push({ name: `${c.name}: in the background`, outcome: o, ms: 0, detail: bad, why: x && planText(x) });
  }
  if (raced) rows.push({ name: `${c.name}: pointer put back`, outcome: "xfail", ms: 0, detail: "the pointer was left where the action clicked", why: planText(pointerRace) });
  return rows;
}

// MARK: main

async function main() {
  const t0 = performance.now();
  const list = cases.filter((c) => !words.length || words.some((w) => c.name.includes(w)));
  if (!list.length) { console.error(`no test matches ${words.join(" ")}`); process.exit(2); }

  // Build. swift build is incremental (about a second when nothing changed); the fixture only when stale.
  process.stdout.write("building helper… ");
  if (!setting("AXLINE_MAC_BIN")) sh("swift", ["build", "-c", "release"], join(root, "mac"));
  const src = join(root, "tests/fixture/Fixture.swift"), plist = join(root, "tests/fixture/Info.plist");
  process.stdout.write("fixture… ");
  if (newer(fixtureBin, src, plist, import.meta.path)) {
    mkdirSync(join(appDir, "Contents/MacOS"), { recursive: true });
    // A name in a language nobody runs the suite in (Esperanto), for the test that finds an app by it. English is there
    // too, or macOS would take the only language there is and the fixture would go by that name.
    for (const [lang, name] of [["en", "AxlineFixture"], ["eo", FIXTURE_EO]]) {
      mkdirSync(join(appDir, `Contents/Resources/${lang}.lproj`), { recursive: true });
      writeFileSync(join(appDir, `Contents/Resources/${lang}.lproj/InfoPlist.strings`), `"CFBundleName" = "${name}";\n`);
    }
    copyFileSync(plist, join(appDir, "Contents/Info.plist"));
    sh("swiftc", ["-O", "-o", fixtureBin, src, "-framework", "AppKit", "-framework", "WebKit"], root);
  }
  const built = performance.now();
  console.log(`done in ${((built - t0) / 1000).toFixed(1)} s`);

  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(join(runDir, "home"), { recursive: true });
  writeFileSync(logPath, "");

  // Overlay off by default: it draws over every screen, and the test reads nothing from it.
  const helper = new Lines("axline-mac", helperBin, { TMPDIR: runDir + "/", ...(overlay ? {} : { AXLINE_OVERLAY: "0" }) });
  const trust = await helper.call({ cmd: "trust" });
  if (!trust.trusted) {
    console.error("Accessibility is not granted to the app this runs in (the terminal). Grant it in System Settings >\n" +
      "Privacy & Security > Accessibility and restart the terminal; nothing was run.");
    helper.close(); process.exit(2);
  }
  // CFFIXED_USER_HOME keeps the fixture's preferences and caches in the run folder, not the user's Library.
  const fixture = new Lines("fixture", fixtureBin, { AXLINE_FIXTURE_LOG: logPath, CFFIXED_USER_HOME: join(runDir, "home") });
  const rows: Row[] = [];
  let stopped = false;
  try {
    let hello: any;
    for (let i = 0; i < 50 && !hello; i++) hello = await fixture.call({ cmd: "hello" }, 200).catch(() => undefined);
    if (!hello) throw new Error("the fixture didn't start");
    // The helper sees the fixture by bundle id once Launch Services knows it, a moment after launch.
    let seen: Obs | undefined;
    for (let i = 0; i < 30; i++) {
      seen = await helper.call({ cmd: "observe", app: FIXTURE, quiet: true });
      if (!seen?.error && seen?.elements.length) break;
      if (seen?.error?.includes("locked")) break;
      await sleep(100);
    }
    if (seen?.error) {
      console.error(`the helper can't read the fixture: ${seen.error}\nnothing was run.`);
      process.exitCode = 2;
      return;
    }
    console.log(`fixture pid ${hello.pid}; ${list.length} tests\n`);
    let quietSince = 0;  // the helper sent no input before the first test
    for (const c of list) {
      await waitForIdle(quietSince);
      const got = await runOne(c, helper, fixture);
      quietSince = performance.now();
      for (const r of got) {
        rows.push(r);
        const cols = r.t && r.ms ? `  ${(r.t.reply?.via ?? "").padEnd(12)} ${focusCol(r.t.report).padEnd(11)} ${pointerCol(r.t.report).padEnd(24)} ${String(r.ms).padStart(5)} ms` : "";
        console.log(`  ${r.outcome.padEnd(6)} ${r.name.padEnd(58)}${cols}`);
        if (r.why) console.log(`         expected to fail (${r.why})`);
        if (r.ms && r.t?.report?.user_input) console.log(`         (the user moved the mouse or typed during this test: ${r.t.report.user_input} events)`);
        if (r.detail && r.outcome !== "pass") console.log(`         ${r.detail}`);
      }
    }
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    stopped = true;
  } finally {
    await fixture.call({ cmd: "quit" }, 2000).catch(() => {});
    fixture.close();
    helper.close();
    cleanup();
  }
  const n = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`\n${rows.length} checks: ${n("pass")} passed, ${n("FAIL")} failed, ${n("xfail")} expected failures, ` +
    `${n("XPASS")} unexpected passes, in ${secs} s (${((built - t0) / 1000).toFixed(1)} s building)`);
  if (n("XPASS")) console.log("An unexpected pass means a fix landed: remove the test's xfail mark.");
  if (stopped) process.exitCode = 2;
  else if (n("FAIL") || n("XPASS")) process.exitCode = 1;
}

/** What macOS keeps of the fixture outside the run folder: its Metal shader cache, saved window state, and the
 *  Launch Services record made when it launched. */
function cleanup() {
  spawnSync("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-u", appDir]);
  for (const v of ["DARWIN_USER_CACHE_DIR", "DARWIN_USER_TEMP_DIR"]) {
    const r = spawnSync("getconf", [v], { encoding: "utf8" });
    const dir = r.stdout?.trim();
    if (!dir) continue;
    for (const name of [FIXTURE, `${FIXTURE}.savedState`]) rmSync(join(dir, name), { recursive: true, force: true });
  }
}

await main();
