// Start `<command...> mcp`, send MCP's initialize request, and check that the reply names axline at <version>.
// usage: bun scripts/mcp-handshake.ts <version> <command...>
//
// release.sh runs it on each archive's axline (under Rosetta for x86_64, when it can): `--version` alone doesn't start
// the MCP server, which is what a client runs. The helper is replaced by /bin/cat because the real one asks for
// Accessibility as it starts; only the core is under test here, and release.sh checks the helper's architecture.
const [version, ...command] = process.argv.slice(2);
if (!version || !command.length) {
  console.error("usage: bun scripts/mcp-handshake.ts <version> <command...>");
  process.exit(2);
}
const proc = Bun.spawn([...command, "mcp"], {
  stdin: "pipe", stdout: "pipe", stderr: "inherit",
  env: { ...process.env, AXLINE_MAC_BIN: "/bin/cat" },
});
const fail = (why: string) => { console.error(`mcp-handshake: ${why}`); proc.kill(); process.exit(1); };
// Rosetta translates a new x86_64 binary on its first start: 21 s for the first reply on an Apple silicon Mac,
// 0.3 s after that. Hosted runners are slower, hence the wide margin.
const timer = setTimeout(() => fail("no reply to initialize in 120 s"), 120_000);
proc.stdin.write(JSON.stringify({
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "release-check", version: "0" } },
}) + "\n");
await proc.stdin.flush();

let out = "";
const decoder = new TextDecoder();
for await (const chunk of proc.stdout) {
  out += decoder.decode(chunk, { stream: true });
  if (out.includes("\n")) break;
}
clearTimeout(timer);
let info: { name?: string; version?: string } | undefined;
try { info = JSON.parse(out.split("\n")[0]).result?.serverInfo; } catch { fail(`not a JSON-RPC reply: ${out.slice(0, 200)}`); }
if (info?.name !== "axline" || info.version !== version) fail(`unexpected server info: ${JSON.stringify(info)}`);
proc.kill();
console.log(`MCP initialize: ${info!.name} ${info!.version}`);
