#!/usr/bin/env bun
import { runTask, totals } from "./agent.ts";
import { MacDriver, render } from "./driver.ts";
import { oldCommandNotice } from "./env.ts";

const args = process.argv.slice(2);
const noCache = args.includes("--no-cache");
const [cmd, ...rest] = args.filter((a) => a !== "--no-cache");
const notice = oldCommandNotice(process.argv0, cmd, !!process.stderr.isTTY);
if (notice) process.stderr.write(notice + "\n");
if (cmd === "run" && rest.length) {
  const t0 = performance.now();
  const r = await runTask(rest.join(" "), { log: console.log, noCache });
  if (!r.ok) console.log(`failed: ${r.summary}`);  // why it stopped; a finished run logged its summary
  const t = totals(r.steps);
  console.log(`${r.ok ? "done" : "failed"} in ${((performance.now() - t0) / 1000).toFixed(1)}s, ${r.turns} planner calls ` +
    `(observe ${t.obs} + model ${t.model} + wait ${t.wait} + actions ${t.act} ms)`);
  process.exit(r.ok ? 0 : 1);
} else if (cmd === "observe") {
  const d = new MacDriver(); console.log(render(await d.observe(rest[0]))); d.close();
} else if (cmd === "mcp") {
  await import("./mcp.ts");
} else if (cmd === "version" || cmd === "--version") {
  console.log((await import("./version.ts")).versionLine());
} else if (cmd === "setup") {
  process.exit((await import("./setup.ts")).setup(rest));
} else if (cmd === "guide") {
  const { guide } = await import("./guide.ts");
  process.stdout.write(guide((await import("./instructions.ts")).visionConfigured()));
} else if (cmd === "doctor") {
  await (await import("./doctor.ts")).doctor();
} else if (cmd === "cache") {
  const { existsSync, readFileSync, rmSync } = await import("node:fs");
  const file = (await import("./cache.ts")).cacheFile();
  if (rest[0] === "clear") { rmSync(file, { force: true }); console.log("cache cleared"); }
  else {
    const db = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    for (const [k, e] of Object.entries<any>(db)) console.log(`${String(e.hits).padStart(3)} hits  ${e.steps.length} steps  ${k}`);
    console.log(`(${Object.keys(db).length} entries in ${file})`);
  }
} else {
  console.log('usage: axline run "<goal>" [--no-cache] | axline observe [app] | axline mcp | axline setup [client] | axline guide | axline doctor | axline cache [clear] | axline --version');
}
