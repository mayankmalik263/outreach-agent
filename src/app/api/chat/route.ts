import { chatAvailable, chatTurn, listThreads } from "@/lib/chat";

// GET: is the chat available here, and the list of chats.
export async function GET() {
  const available = chatAvailable();
  try {
    return Response.json({ available, threads: await listThreads() });
  } catch (e) {
    return Response.json({ available, threads: [], error: String(e instanceof Error ? e.message : e) });
  }
}

// POST { threadId?, message }: runs one Claude turn and streams events as NDJSON (one JSON per line).
// The owner session is checked in src/proxy.ts.
export async function POST(request: Request) {
  const available = chatAvailable();
  if (!available.ok) return Response.json({ error: available.reason }, { status: 503 });
  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const threadId = typeof body?.threadId === "string" ? body.threadId : null;
  if (!message || message.length > 8000) return Response.json({ error: "Write a message (8,000 characters at most)." }, { status: 400 });

  const leadIds = Array.isArray(body?.leadIds) ? body.leadIds.filter((x: unknown): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100) : [];

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        // Keep reading to the end even when the browser leaves, so the answer is still saved.
        for await (const event of chatTurn({ threadId, message, leadIds, signal: request.signal })) send(event);
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        if (open) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

export const maxDuration = 800;
