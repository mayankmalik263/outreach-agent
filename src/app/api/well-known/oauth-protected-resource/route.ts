import { protectedResourceMetadata } from "@/lib/oauth";

// Served at /.well-known/oauth-protected-resource (see the rewrites in next.config.ts).
export function GET() {
  return Response.json(protectedResourceMetadata());
}
