// The rename from ocu to axline: old variable names, the old cache folder and the old command name keep working.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheFile } from "./cache.ts";
import { borrows, OURS, oldCommandNotice, oldName, setting } from "./env.ts";

describe("setting", () => {
  test("reads the AXLINE_ name", () => {
    expect(setting("AXLINE_MODEL", { AXLINE_MODEL: "a" })).toBe("a");
  });
  test("falls back to the old OCU_ name", () => {
    expect(setting("AXLINE_MODEL", { OCU_MODEL: "o" })).toBe("o");
    expect(setting("AXLINE_VISION_API_KEY", { OCU_VISION_API_KEY: "k" })).toBe("k");
  });
  test("the AXLINE_ name wins when both are set, even when it is empty or 0", () => {
    expect(setting("AXLINE_MODEL", { AXLINE_MODEL: "a", OCU_MODEL: "o" })).toBe("a");
    expect(setting("AXLINE_JEV", { AXLINE_JEV: "", OCU_JEV: "0" })).toBe("");
    expect(setting("AXLINE_CACHE", { AXLINE_CACHE: "0", OCU_CACHE: "1" })).toBe("0");
  });
  test("undefined when neither is set; other names are not consulted", () => {
    expect(setting("AXLINE_MODEL", {})).toBeUndefined();
    expect(setting("AXLINE_API_KEY", { DEEPSEEK_API_KEY: "d", API_KEY: "x", OCU_MODEL: "o" })).toBeUndefined();
  });
  test("reads process.env by default", () => {
    const saved = [process.env.AXLINE_TEST_ONLY, process.env.OCU_TEST_ONLY];
    try {
      delete process.env.AXLINE_TEST_ONLY; process.env.OCU_TEST_ONLY = "old";
      expect(setting("AXLINE_TEST_ONLY")).toBe("old");
      process.env.AXLINE_TEST_ONLY = "new";
      expect(setting("AXLINE_TEST_ONLY")).toBe("new");
    } finally {
      if (saved[0] === undefined) delete process.env.AXLINE_TEST_ONLY; else process.env.AXLINE_TEST_ONLY = saved[0];
      if (saved[1] === undefined) delete process.env.OCU_TEST_ONLY; else process.env.OCU_TEST_ONLY = saved[1];
    }
  });
  test("old names and our prefixes", () => {
    expect(oldName("AXLINE_FAST_TIMEOUT_MS")).toBe("OCU_FAST_TIMEOUT_MS");
    expect(["AXLINE_MODEL", "OCU_MODEL", "DEEPSEEK_API_KEY", "XOCU_MODEL"].map((n) => OURS.test(n))).toEqual([true, true, false, false]);
  });
});

describe("borrowing from the shell (mcp)", () => {
  test("keys, base URLs and our settings under either name, when the host has none", () => {
    expect(["DEEPSEEK_API_KEY", "X_BASE_URL", "AXLINE_MODEL", "OCU_MODEL", "PATH", "HOME"].filter((n) => borrows(n, {})))
      .toEqual(["DEEPSEEK_API_KEY", "X_BASE_URL", "AXLINE_MODEL", "OCU_MODEL"]);
  });
  test("not over the host's own value, under either name", () => {
    expect(borrows("DEEPSEEK_API_KEY", { DEEPSEEK_API_KEY: "h" })).toBe(false);
    expect(borrows("AXLINE_MODEL", { OCU_MODEL: "h" })).toBe(false);
    expect(borrows("OCU_MODEL", { AXLINE_MODEL: "h" })).toBe(false);
    expect(borrows("AXLINE_MODEL", { OCU_API_KEY: "h" })).toBe(true);
  });
});

describe("cache folder", () => {
  const home = () => mkdtempSync(join(tmpdir(), "axline-home-"));
  test("moves an old ~/.cache/ocu over once, when ~/.cache/axline doesn't exist", () => {
    const h = home();
    mkdirSync(join(h, ".cache/ocu"), { recursive: true });
    writeFileSync(join(h, ".cache/ocu/actions.json"), '{"k":1}');
    expect(cacheFile(h, {})).toBe(join(h, ".cache/axline/actions.json"));
    expect(readFileSync(join(h, ".cache/axline/actions.json"), "utf8")).toBe('{"k":1}');
    expect(existsSync(join(h, ".cache/ocu"))).toBe(false);
  });
  test("leaves both alone when ~/.cache/axline already exists", () => {
    const h = home();
    mkdirSync(join(h, ".cache/ocu"), { recursive: true });
    mkdirSync(join(h, ".cache/axline"), { recursive: true });
    writeFileSync(join(h, ".cache/ocu/actions.json"), "old");
    writeFileSync(join(h, ".cache/axline/actions.json"), "new");
    expect(cacheFile(h, {})).toBe(join(h, ".cache/axline/actions.json"));
    expect(readFileSync(join(h, ".cache/axline/actions.json"), "utf8")).toBe("new");
    expect(readFileSync(join(h, ".cache/ocu/actions.json"), "utf8")).toBe("old");
  });
  test("nothing to move: the new path, nothing created", () => {
    const h = home();
    expect(cacheFile(h, {})).toBe(join(h, ".cache/axline/actions.json"));
    expect(existsSync(join(h, ".cache"))).toBe(false);
  });
  test("a configured file wins, under either name, and nothing is moved", () => {
    const h = home();
    mkdirSync(join(h, ".cache/ocu"), { recursive: true });
    expect(cacheFile(h, { AXLINE_CACHE_FILE: "/x/new.json", OCU_CACHE_FILE: "/x/old.json" })).toBe("/x/new.json");
    expect(cacheFile(h, { OCU_CACHE_FILE: "/x/old.json" })).toBe("/x/old.json");
    expect(existsSync(join(h, ".cache/ocu"))).toBe(true);
  });
});

describe("old command name", () => {
  test("a notice on a terminal when run as ocu", () => {
    expect(oldCommandNotice("ocu", "doctor", true)).toContain("axline");
    expect(oldCommandNotice("/Users/me/.local/bin/ocu", undefined, true)).toContain("axline");
  });
  test("nothing in mcp mode, nothing when stderr is not a terminal", () => {
    expect(oldCommandNotice("ocu", "mcp", true)).toBeUndefined();
    expect(oldCommandNotice("/Users/me/.local/share/ocu/ocu", "mcp", false)).toBeUndefined();
    expect(oldCommandNotice("ocu", "run", false)).toBeUndefined();
  });
  test("nothing under the new name or from a checkout", () => {
    expect(oldCommandNotice("axline", "doctor", true)).toBeUndefined();
    expect(oldCommandNotice("bun", "doctor", true)).toBeUndefined();
    expect(oldCommandNotice("/opt/bin/not-ocu", "doctor", true)).toBeUndefined();
  });
});
