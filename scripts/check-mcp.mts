// Starts the MCP server, lists its tools, and reads the writing brief.
// Run: npx tsx scripts/check-mcp.mts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "mcp/server.mts"] });
const client = new Client({ name: "check", version: "0.0.1" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("Tools:", tools.map((t) => t.name).join(", "));

const brief = await client.callTool({ name: "get_writing_brief", arguments: { campaign: "internship" } });
const first = (brief.content as { text: string }[])[0]?.text ?? "";
console.log("Brief OK:", first.includes("Core pitch") ? "core pitch found" : "core pitch MISSING");

await client.close();
