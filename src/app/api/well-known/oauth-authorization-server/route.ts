import { authServerMetadata } from "@/lib/oauth";

// Served at /.well-known/oauth-authorization-server (see the rewrites in next.config.ts).
export function GET() {
  return Response.json(authServerMetadata());
}
