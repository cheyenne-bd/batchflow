import { z } from "zod";
import { undoLast } from "@/lib/state";
import { mutate } from "@/lib/store";
const body = z.object({ id: z.string().max(20) });
export async function POST(req: Request) {
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const { state, result } = await mutate((s) => { const next = undoLast(s, input.data.id); return { state: next, result: next !== s }; });
    return result ? Response.json({ state }) : Response.json({ error: "Only the last change can be undone." }, { status: 409 });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "The change was not undone. Please try again." }, { status: 500 });
  }
}
