import { z } from "zod";
import { decide } from "@/lib/state";
import { mutate } from "@/lib/store";
const body = z.object({ id: z.string().max(20), approve: z.boolean() });
export async function POST(req: Request) {
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    return Response.json({ state: (await mutate((s) => ({ state: decide(s, input.data.id, input.data.approve), result: null }))).state });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Your decision was not saved. Please try again." }, { status: 500 });
  }
}
