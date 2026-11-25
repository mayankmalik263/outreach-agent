// Local Outreach Agent MCP server (stdio), for Claude Code or Claude Desktop on this computer.
// The deployed app serves the same tools at /api/mcp for the Claude connector.
import path from "node:path";
import { config } from "dotenv";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "../src/lib/mcp-tools";

process.chdir(path.join(import.meta.dirname, ".."));
const loadEnv = () => config({ path: ".env.local", quiet: true });
loadEnv();

const server = new McpServer({ name: "outreach-agent", version: "0.2.0" });
registerTools(server, {
  dashboardUrl: process.env.APP_URL ?? "http://localhost:3000",
  // Re-read .env.local on each call, so keys added after Claude started the server still work.
  beforeCall: loadEnv,
});

await server.connect(new StdioServerTransport());
