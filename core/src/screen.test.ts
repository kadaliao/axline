// Act replies (what changed) and settling, without a helper.
import { beforeEach, describe as group, expect, test } from "bun:test";
import type { Element, Observation } from "./driver.ts";
import { actReply, describe, FULL_AFTER, gapAfter, NOT_MET, quitLine, readFollowing, REDACTED, redactStep, runSteps, runWait, settle, shape, waitFor, waits } from "./screen.ts";

const el = (ref: string, role: string, label: string, more: Partial<Element> = {}): Element => ({ ref, role, label, ...more });
const scr = (els: Element[], window = "计算器", window_id = 7, app = "计算器"): Observation => ({ app, window, window_id, elements: els });
const keypad = () => [el("e1", "Text", "0"), ...[..."0123456789"].map((d, i) => el(`e${i + 2}`, "Button", d)),
  el("e20", "Button", "全部清除"), el("e21", "Button", "等于")];

group("act replies", () => {
  test("a small change lists only what changed and says the other refs still hold", () => {
    const a = scr(keypad()), b = scr(keypad().map((e) => (e.ref === "e1" ? { ...e, label: "7" } : e)));
    const r = describe(a, b);
    expect(r.kind).toBe("diff");
    expect(r.text).toContain("every other ref from your last screen is unchanged and still valid");
    expect(r.text).toContain('~ e1 Text "7"   (was: Text "0")');
    expect(r.text).toContain("app: 计算器 | window: 计算器");
    expect(r.text).not.toContain('e9 Button "7"');  // unchanged lines are left out
  });

  test("new and gone elements are marked, in screen order", () => {
    const a = scr(keypad());
    const b = scr([...keypad().filter((e) => e.ref !== "e20"), el("e40", "Button", "清除")]);
    const t = describe(a, b).text.split("\n");
    expect(t).toContain('+ e40 Button "清除"');
    expect(t).toContain('- e20 Button "全部清除"');
    expect(t[0]).toStartWith("changed: 1 new, 1 gone.");
  });

  test("state and value changes show as ~ with the old line", () => {
    const a = scr([el("e50", "CheckBox", "粗体"), el("e51", "PopUpButton", "字样", { value: "常规体" }), ...keypad()], "未命名");
    const b = scr([el("e50", "CheckBox", "粗体", { state: ["checked"] }), el("e51", "PopUpButton", "字样", { value: "粗体" }), ...keypad()], "未命名");
    const r = describe(a, b);
    expect(r.kind).toBe("diff");
    expect(r.text).toContain('~ e50 CheckBox "粗体" [checked]   (was: CheckBox "粗体")');
    expect(r.text).toContain('~ e51 PopUpButton "字样" = "粗体"   (was: PopUpButton "字样" = "常规体")');
  });

  test("a big change sends the whole screen", () => {
    const a = scr(keypad());
    const b = scr([el("e50", "Text", "x"), ...Array.from({ length: 10 }, (_, i) => el(`e${60 + i}`, "Button", `n${i}`)), ...keypad().slice(0, 5)]);
    const r = describe(a, b);
    expect(r.kind).toBe("full");
    expect(r.text).toContain("Full screen below; refs that are not in it are gone.");
    expect(r.text).toContain('e61 Button "n1"');
  });

  test("another window with the same title is told apart by window_id", () => {
    const doc = [el("e3", "TextArea", "")];
    const r = describe(scr(doc, "未命名", 7, "文本编辑"), scr([el("e9", "TextArea", "")], "未命名", 12, "文本编辑"));
    expect(r.kind).toBe("full");
    expect(r.text).toStartWith("changed: now in 文本编辑 | 未命名 (another window). Use only the refs below.");
  });

  test("after several change-only replies the next one is the full screen", () => {
    const a = scr(keypad()), b = scr(keypad().map((e) => (e.ref === "e1" ? { ...e, label: "7" } : e)));
    expect(describe(a, b, FULL_AFTER - 1).kind).toBe("diff");
    expect(describe(a, b, FULL_AFTER).kind).toBe("full");
  });

  test("nothing changed: say so, and don't repeat the list", () => {
    const r = describe(scr(keypad()), scr(keypad()));
    expect(r.kind).toBe("same");
    expect(r.text).toStartWith("did not change: the action probably had no effect.");
    expect(r.text).toContain("all its refs still hold");
    expect(r.text).not.toContain("Button");
  });

  test("an app that hands out fresh refs on every read gets full lists", () => {
    const renumber = (els: Element[], k: number) => els.map((e, i) => ({ ...e, ref: `e${k + i}` }));
    const same = describe(scr(renumber(keypad(), 100)), scr(renumber(keypad(), 200)));
    expect(same.kind).toBe("full");
    expect(same.text).toContain("did not change");
    expect(same.text).toContain("renumbered its elements: use only the refs below");
    const changed = keypad().map((e) => (e.ref === "e1" ? { ...e, label: "7" } : e));
    expect(describe(scr(renumber(keypad(), 100)), scr(renumber(changed, 200))).kind).toBe("full");
  });

  test("a dialog opening or closing is said first, with the full screen", () => {
    const doc = [el("e3", "TextArea", "hello"), ...keypad()];
    const up = scr([el("e40", "Text", "“a.rtf”已存在。要替换它吗？"), el("e41", "Button", "替换"), ...doc], "未命名", 7, "文本编辑");
    up.sheet = "“a.rtf”已存在。要替换它吗？";
    const r = describe(scr(doc, "未命名", 7, "文本编辑"), up);
    expect(r.kind).toBe("full");
    expect(r.text).toStartWith('changed: a dialog is up: "“a.rtf”已存在。要替换它吗？". Its controls are listed first');
    expect(r.text).toContain('dialog open: "“a.rtf”已存在。要替换它吗？" (its controls are listed first)');  // in the header too
    expect(r.text).toContain('e41 Button "替换"');
    const closed = describe(up, scr(doc, "未命名", 7, "文本编辑"));
    expect(closed.text).toStartWith("changed: the dialog closed.");
    const same = scr([el("e40", "Text", "x"), el("e41", "Button", "替换"), ...doc], "未命名", 7, "文本编辑");
    same.sheet = "导出";
    expect(describe({ ...same, elements: same.elements.slice(1) }, same).kind).toBe("diff");  // the same dialog, a small change
  });

  test("first sight and errors are full", () => {
    expect(describe(undefined, scr(keypad())).kind).toBe("full");
    expect(describe({ app: "", window: "", elements: [], error: "the screen is locked" }, scr(keypad())).kind).toBe("full");
    expect(describe(scr(keypad()), { app: "", window: "", elements: [], error: "app not running: X" }).text).toContain("error: app not running");
  });

  test("shape ignores refs but not labels, state or the window", () => {
    const k = keypad();
    expect(shape(scr(k))).toBe(shape(scr(k.map((e, i) => ({ ...e, ref: `e${300 + i}` })))));
    expect(shape(scr(k))).not.toBe(shape(scr(k.map((e) => (e.ref === "e2" ? { ...e, state: ["disabled"] } : e)))));
    expect(shape(scr(k, "A"))).not.toBe(shape(scr(k, "B")));
  });

  test("events get a short gap before the next step, accessibility actions none", () => {
    expect(gapAfter({ action: "press" }, {})).toBe(0);
    expect(gapAfter({ action: "set_value" }, {})).toBe(0);
    expect(gapAfter({ action: "type" }, { via: "ax" })).toBe(0);
    expect(gapAfter({ action: "type" }, { via: "keyboard" })).toBeGreaterThan(0);
    expect(gapAfter({ action: "press" }, { via: "click" })).toBeGreaterThan(0);
    expect(gapAfter({ action: "key" }, {})).toBeGreaterThan(0);
  });
});

group("settle", () => {
  beforeEach(() => { Object.assign(waits, { poll: 10, quiet: 120, quietBrowser: 120, quietStep: 40, max: 600 }); });
  /** A screen that turns into `after` once `at` ms have passed; records which reads were quiet. */
  function app(at: number, after = scr([el("e1", "Text", "7")])) {
    const t0 = performance.now(), reads: boolean[] = [];
    const read = async (quiet: boolean) => { reads.push(quiet); return performance.now() - t0 >= at ? after : scr([el("e1", "Text", "0")]); };
    return { read, reads, t0 };
  }
  const before = shape(scr([el("e1", "Text", "0")]));

  test("returns soon after the change, with only the first read non-quiet", async () => {
    const a = app(0);
    const o = await settle(a.read, { before });
    expect(o.elements[0].label).toBe("7");
    expect(performance.now() - a.t0).toBeLessThan(100);
    expect(a.reads[0]).toBe(false);
    expect(a.reads.slice(1).every((q) => q)).toBe(true);
  });

  test("keeps watching an unchanged screen for the quiet time, so a late change is caught", async () => {
    const late = app(70);
    expect((await settle(late.read, { before })).elements[0].label).toBe("7");
    const never = app(10_000);
    await settle(never.read, { before });
    expect(performance.now() - never.t0).toBeGreaterThanOrEqual(120);
    const step = app(10_000);
    await settle(step.read, { before, step: true });  // inside a batch: the shorter quiet time
    expect(performance.now() - step.t0).toBeLessThan(110);
  });

  test("a slider that moves by itself (a playing video) doesn't keep the screen from settling", async () => {
    let t = 0;
    const read = async () => scr([el("e1", "Slider", "播放位置", { value: String(t++) }), el("e2", "Button", "暂停")], "Video", 4, "QuickTime Player");
    const t0 = performance.now();
    await settle(read);
    expect(performance.now() - t0).toBeLessThan(100);  // not the 600 ms maximum
    // The reply still reports a slider that moved (here as the full list: two lines is a small screen).
    const a = await read(), b = await read();
    const r = describe(a, b);
    expect(r.kind).not.toBe("same");
    expect(r.text).toContain(`Slider "播放位置" = "${b.elements[0].value}"`);
  });

  test("stops as soon as `enough` holds", async () => {
    const a = app(0);
    await settle(a.read, { before, enough: (o) => o.elements[0].label === "7" });
    expect(a.reads.length).toBe(1);
  });
});

group("MCP batches (act then:[...])", () => {
  const recorder = (fail?: string) => {
    const log: string[] = [];
    const run = async (st: { action: string; key?: string; ref?: string }) => { log.push(`run ${st.action} ${st.key ?? st.ref ?? ""}`.trim());
      return fail && st.ref === fail ? { error: "unknown ref" } : { ok: true }; };
    const wait = async (before: string | undefined) => { log.push(`wait ${before === undefined ? "?" : "known"}`); return scr([el("e9", "TextArea", "")], "未命名 2", 9); };
    return { log, run, wait };
  };
  test("keypad presses go straight on; a key combo waits for the screen before the next step", async () => {
    const k = recorder();
    await runSteps([{ action: "press", ref: "e1" }, { action: "press", ref: "e2" }, { action: "press", ref: "e3" }], k.run, k.wait, "s");
    expect(k.log).toEqual(["run press e1", "run press e2", "run press e3"]);
    const n = recorder();
    const r = await runSteps([{ action: "key", key: "cmd+n" }, { action: "type" }], n.run, n.wait, "s");
    expect(n.log).toEqual(["run key cmd+n", "wait known", "run type"]);
    expect(r.screen).toBe(shape(scr([el("e9", "TextArea", "")], "未命名 2", 9)));  // the final wait starts from there
  });
  test("open (a double click on a file or folder) changes the screen: the next step waits for it", async () => {
    const k = recorder();
    await runSteps([{ action: "open", ref: "e1" }, { action: "press", ref: "e2" }], k.run, k.wait, "s");
    expect(k.log).toEqual(["run open e1", "wait known", "run press e2"]);
  });
  test("stops at the first error", async () => {
    const k = recorder("e2");
    const r = await runSteps([{ action: "press", ref: "e1" }, { action: "press", ref: "e2" }, { action: "press", ref: "e3" }], k.run, k.wait);
    expect(r.results.length).toBe(2);
    expect(k.log).not.toContain("run press e3");
  });
});

group("wait", () => {
  beforeEach(() => { Object.assign(waits, { waitPoll: 10, waitPollMax: 30, waitDefault: 300, waitMax: 1000 }); });
  /** An app whose screen follows a script: the last entry whose time has come. Counts reads. */
  function timeline(...script: [at: number, o: Observation][]) {
    const t0 = performance.now(), log = { reads: 0 };
    const read = async () => { log.reads++; const t = performance.now() - t0; return structuredClone(script.filter(([at]) => t >= at).at(-1)![1]); };
    return { read, log, t0 };
  }
  const menus = ["文件", "编辑", "显示", "前往", "工具", "窗口", "帮助", "书签", "标记", "共享"].map((m, i) => el(`e${150 + i}`, "MenuBarItem", m));
  const exporting = scr([el("e101", "Text", "正在导出…"), el("e102", "Button", "取消"), ...menus], "报告", 3, "预览");
  const exported = scr([el("e103", "Text", "Export complete"), el("e104", "Button", "完成"), ...menus], "报告", 3, "预览");

  test("text that appears: returns as soon as it is up", async () => {
    const a = timeline([0, exporting], [80, exported]);
    const w = await waitFor(a.read, { text: "export complete" });
    expect(w.met).toBe(true);
    expect(w.waited_ms).toBeGreaterThanOrEqual(80);
    expect(w.waited_ms).toBeLessThan(200);
    expect(w.obs.elements[0].label).toBe("Export complete");
    // Whole tokens, as in the finish check: "complete" is not in "completed"; a button's label counts here.
    expect((await waitFor(timeline([0, scr([el("e1", "Text", "Export completed")])]).read, { text: "export complete", timeout: 0.05 })).met).toBe(false);
    expect((await waitFor(timeline([0, exported]).read, { text: "完成" })).met).toBe(true);
    expect((await waitFor(timeline([0, exported]).read, { text: "报告" })).met).toBe(true);  // the window title
  });

  test("gone: text that disappears", async () => {
    const a = timeline([0, exporting], [60, exported]);
    const w = await waitFor(a.read, { text: "正在导出", gone: true });
    expect(w.met).toBe(true);
    expect(w.waited_ms).toBeGreaterThanOrEqual(60);
    expect(w.obs.elements[0].label).toBe("Export complete");
  });

  test("an element's state: enabled, checked, selected, and gone for the opposite", async () => {
    const off = scr([el("e110", "CheckBox", "我同意", {}), el("e111", "Button", "继续", { state: ["disabled"] })]);
    const on = scr([el("e110", "CheckBox", "我同意", { state: ["checked"] }), el("e111", "Button", "继续")]);
    expect((await waitFor(timeline([0, off], [50, on]).read, { ref: "e111", state: "enabled" })).waited_ms).toBeGreaterThanOrEqual(50);
    expect((await waitFor(timeline([0, off], [50, on]).read, { ref: "e110", state: "checked" })).met).toBe(true);
    expect((await waitFor(timeline([0, on], [50, off]).read, { ref: "e110", state: "checked", gone: true })).waited_ms).toBeGreaterThanOrEqual(50);
    expect((await waitFor(timeline([0, on]).read, { ref: "e110", state: "selected", timeout: 0.05 })).met).toBe(false);
    // ref alone: the element is listed; with gone, until it isn't.
    expect((await waitFor(timeline([0, on], [40, scr([el("e110", "CheckBox", "我同意")])]).read, { ref: "e111", gone: true })).met).toBe(true);
  });

  test("timeout: not met, after about the timeout, which defaults to waitDefault and stops at waitMax", async () => {
    const t0 = performance.now();
    const w = await waitFor(timeline([0, exporting]).read, { text: "Export complete", timeout: 0.1 });
    expect(w.met).toBe(false);
    expect(w.waited_ms).toBeGreaterThanOrEqual(90);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(w.obs.elements[0].label).toBe("正在导出…");  // the last read, to reply with
    const d = await waitFor(timeline([0, exporting]).read, { text: "x1" });
    expect(d.waited_ms).toBeGreaterThanOrEqual(290);
    expect(d.waited_ms).toBeLessThan(450);
    Object.assign(waits, { waitMax: 100 });
    expect((await waitFor(timeline([0, exporting]).read, { text: "x1", timeout: 120 })).waited_ms).toBeLessThan(200);
    expect((await waitFor(timeline([0, exporting]).read, { text: "x1", timeout: "soon" })).waited_ms).toBeGreaterThanOrEqual(290);  // nonsense: the default
  });

  test("polls back off from waitPoll to waitPollMax", async () => {
    Object.assign(waits, { waitPoll: 10, waitPollMax: 40 });
    const a = timeline([0, exporting]);
    await waitFor(a.read, { text: "x1", timeout: 0.3 });
    // 10, 15, 22.5, 33.75 ms, then 40 ms apart: about 10 reads in 300 ms, not the 30 a fixed 10 ms poll would make.
    expect(a.log.reads).toBeLessThan(14);
    expect(a.log.reads).toBeGreaterThan(5);
  });

  test("the app or window missing at first: keeps reading until it is up", async () => {
    const notRunning: Observation = { app: "", window: "", elements: [], error: "app not running: 预览" };
    const noWindow = scr([el("e1", "MenuBarItem", "文件")], "(no open window: open one with key cmd+n or a menu)", undefined, "预览");
    const a = timeline([0, notRunning], [50, noWindow], [100, exported]);
    const w = await waitFor(a.read, { text: "Export complete" });
    expect(w.met).toBe(true);
    expect(w.waited_ms).toBeGreaterThanOrEqual(100);
    // A ref on the window that isn't up yet: the same.
    expect((await waitFor(timeline([0, notRunning], [50, exported]).read, { ref: "e104" })).met).toBe(true);
    // What isn't running shows nothing: gone holds. Other unreadable screens say nothing either way.
    expect((await waitFor(timeline([0, notRunning]).read, { text: "正在导出", gone: true })).met).toBe(true);
    expect((await waitFor(timeline([0, { ...notRunning, error: "no frontmost app" }]).read, { text: "x1", gone: true, timeout: 0.05 })).met).toBe(false);
  });

  test("an error that waiting won't fix stops the wait at once", async () => {
    const locked: Observation = { app: "", window: "", elements: [], error: "the screen is locked, so no app windows can be read or used. Ask the user to unlock the Mac; retrying won't help." };
    const t0 = performance.now();
    const w = await waitFor(timeline([0, locked]).read, { text: "x1", timeout: 5 });
    expect(w.met).toBe(false);
    expect(w.stopped).toContain("locked");
    expect(performance.now() - t0).toBeLessThan(50);
    expect((await runWait(timeline([0, locked]).read, { text: "x1" })).note).toStartWith("stopped: the screen can't be read");
  });

  test("bad waits are refused at once: no condition, state without ref, a ref not on the caller's screen", async () => {
    const a = timeline([0, exported]);
    expect(await runWait(a.read, {})).toEqual({ error: "wait needs text or ref" });
    expect(await runWait(a.read, { text: "  " })).toEqual({ error: "wait needs text or ref" });
    expect(await runWait(a.read, { state: "enabled", text: "x" })).toEqual({ error: "wait needs a ref for state" });
    expect(await runWait(a.read, { ref: "e999" }, exporting)).toEqual({ error: "unknown ref" });
    expect(a.log.reads).toBe(0);
  });

  test("the reply: the change since the caller's screen, plus met and waited_ms", async () => {
    const met = await runWait(timeline([0, exporting], [50, exported]).read, { text: "Export complete" });
    const ok = actReply([met], false, describe(exporting, met.obs!, 0, { waited: true }).text).replace(/"waited_ms":\d+/, '"waited_ms":N');
    expect(ok).toBe(`result: {"met":true,"waited_ms":N}

changed: 2 new, 2 gone. Only these lines changed (+ new, ~ changed, - gone: don't use it); every other ref from your last screen is unchanged and still valid.
app: 预览 | window: 报告
+ e103 Text "Export complete"
+ e104 Button "完成"
- e101 Text "正在导出…"
- e102 Button "取消"`);
    const late = await runWait(timeline([0, exporting]).read, { text: "Export complete", timeout: 0.05 });
    const no = actReply([late], false, describe(exporting, late.obs!, 0, { waited: true }).text).replace(/"waited_ms":\d+/, '"waited_ms":N');
    expect(no).toBe(`result: {"met":false,"waited_ms":N,"note":${JSON.stringify(NOT_MET)}}

did not change while waiting.
The screen is the same as in your last reply, and all its refs still hold.
app: 预览 | window: 报告`);
    // Without waited (an action ran too), "did not change" keeps its advice about the action.
    expect(describe(exporting, late.obs!).text).toStartWith("did not change: the action probably had no effect.");
  });

  test("a wait as a step in a batch: runs after the change settles, and one that isn't met stops the batch", async () => {
    let done = false;
    const log: string[] = [];
    const read = async () => (done ? exported : exporting);
    const run = async (st: { action: string; ref?: string; text?: string; timeout?: number }) => {
      log.push(`run ${st.action} ${st.ref ?? st.text ?? ""}`.trim());
      if (st.action === "wait") return runWait(read, st);
      if (st.ref === "e102") setTimeout(() => { done = true; }, 60);
      return { ok: true };
    };
    const wait = async (before: string | undefined) => { log.push(`settle ${before ? "known" : "?"}`); return read(); };
    const r = await runSteps([{ action: "press", ref: "e102" }, { action: "wait", text: "Export complete" }, { action: "press", ref: "e104" }], run, wait, shape(exporting));
    expect(log).toEqual(["run press e102", "settle known", "run wait Export complete", "run press e104"]);
    expect(r.results[1]).toMatchObject({ met: true });
    expect(r.screen).toBe(shape(exported));  // the wait's last read: the final settle measures from there
    done = false; log.length = 0;
    const stop = await runSteps([{ action: "wait", text: "nope", timeout: 0.05 }, { action: "press", ref: "e104" }], run, wait, shape(exporting));
    expect(log).toEqual(["run wait nope"]);
    expect(stop.results).toHaveLength(1);
    expect(stop.results[0]).toMatchObject({ met: false, note: NOT_MET });
  });
});

group("password fields and apps that quit", () => {
  const rest = ["Sign in", "Forgot password?", "Create account", "Help"].map((l, i) => el(`e${i + 3}`, "Button", l));
  const login = scr([el("e1", "TextField", "User name"), el("e2", "SecureTextField", "Password", { state: ["filled"] }), ...rest], "Sign in", 3, "Bank");

  test("redactStep blanks only what goes into a password field", () => {
    expect(redactStep({ action: "type", ref: "e2", text: "hunter2" }, login)).toEqual({ action: "type", ref: "e2", text: REDACTED });
    expect(redactStep({ action: "set_value", ref: "e2", text: "hunter2" }, login).text).toBe(REDACTED);
    const name = { action: "type", ref: "e1", text: "alice" };
    expect(redactStep(name, login)).toBe(name);  // the same object: callers compare to see whether anything was blanked
    expect(redactStep({ action: "type", text: "hello" }, login).text).toBe("hello");  // no ref: the helper refuses a password field
    expect(redactStep({ action: "type", ref: "e2", text: "x" }, undefined).text).toBe("x");
    expect(redactStep({ action: "press", ref: "e2" }, login)).toEqual({ action: "press", ref: "e2" });
  });

  test("a password field shows in a change reply as filled, with no value", () => {
    const empty = scr([el("e1", "TextField", "User name"), el("e2", "SecureTextField", "Password"), ...rest], "Sign in", 3, "Bank");
    const r = describe(empty, login);
    expect(r.kind).toBe("diff");
    expect(r.text).toContain('~ e2 SecureTextField "Password" [filled]   (was: SecureTextField "Password")');
  });

  test("readFollowing: an app that quit is followed to the app in front, and named", async () => {
    const reads: (string | undefined)[] = [];
    const finder = scr([el("e1", "Row", "Documents")], "Recents", 9, "Finder");
    const observe = async (app?: string) => { reads.push(app); return app === "TextEdit" ? { app: "", window: "", elements: [], error: "app not running: TextEdit" } : finder; };
    const r = await readFollowing(observe, "TextEdit", true);
    expect(r).toEqual({ obs: finder, quit: "TextEdit" });
    expect(reads).toEqual(["TextEdit", undefined]);
    expect(quitLine("TextEdit", r.obs)).toBe("TextEdit quit: it is no longer running. The screen below is Finder, the app now in front.");
    expect((await readFollowing(observe, undefined, true)).quit).toBeUndefined();  // frontmost mode: nothing to follow
    const locked = async () => ({ app: "", window: "", elements: [], error: "the screen is locked" });
    expect(await readFollowing(locked, "TextEdit", true)).toEqual({ obs: await locked() });  // other errors are passed on
  });
});
