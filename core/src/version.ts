// The version has one source, package.json. The JSON import is bundled into the compiled binary by `bun build --compile`.
import pkg from "../package.json";
import { BIN } from "./driver.ts";

export const VERSION: string = pkg.version;

/** `axline --version` and the first line of `axline doctor`: what a bug report needs to say which build ran. */
export const versionLine = () => `axline ${VERSION} (${process.arch}, helper ${BIN})`;
