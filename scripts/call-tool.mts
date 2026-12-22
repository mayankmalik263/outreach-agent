// Calls one MCP tool on a fresh server process and prints the result.
// Run: npx tsx scripts/call-tool.mts <tool_name> '<json arguments>'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [name, json = "{}"] = process.argv.slice(2);
if (!name) {
  console.error("Usage: npx tsx scripts/call-tool.mts <tool_name> '<json arguments>'");
  process.exit(1);
}

const client = new Client({ name: "call-tool", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: "npx", args: ["tsx", "mcp/server.mts"] }));
// Scans and searches can take minutes; the SDK default is 60 s.
const result = await client.callTool({ name, arguments: JSON.parse(json) }, undefined, { timeout: 600_000 });
for (const part of result.content as { text?: string }[]) console.log(part.text ?? part);
if (result.isError) process.exitCode = 1;
await client.close();
