import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { appUrl } from "@/lib/gmail";
import { registerTools } from "@/lib/mcp-tools";
import { verifyAccessToken } from "@/lib/oauth";

// Remote MCP endpoint for the Claude connector. Stateless: one server per request.
async function handle(request: Request): Promise<Response> {
  if (!(await verifyAccessToken(request.headers.get("authorization")))) {
    return new Response(JSON.stringify({ error: "invalid_token" }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${appUrl()}/.well-known/oauth-protected-resource"`,
      },
    });
  }
  const server = new McpServer({ name: "outreach-agent", version: "0.2.0" });
  registerTools(server, { dashboardUrl: appUrl() });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;

// Lead search and email lookups can take a while.
export const maxDuration = 300;
