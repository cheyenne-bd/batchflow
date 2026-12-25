import { z } from "zod";
import { Refused, chatReady, processMessage, worstCaseCost } from "@/lib/agent";
import { applyExtraction, type Outcome } from "@/lib/state";
import { loadState, mutate, reserveUsage, visitorIp } from "@/lib/store";

export const maxDuration = 60;
const body = z.object({
  text: z.string().trim().min(1).max(1000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().min(1).max(1000) })).max(6),
});
const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(req: Request) {
  const input = body.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail("Messages can be up to 1,000 characters.", 400);
  if (!chatReady()) return fail("Chat is not set up on this deployment. The plan and insights still work.", 503);
  const { text, history } = input.data;
  try {
    const state = await loadState();
    const usage = await reserveUsage(visitorIp(req), worstCaseCost(state, history, text));
    if (usage.verdict === "visitor_limit") return fail("You have reached today's message limit. You can still view the plan and use Insights.", 429);
    if (usage.verdict === "budget") return fail("Chat has reached its daily budget. You can still view the plan and use Insights.", 429);

    // If the call fails, the reservation stays: the tokens may have been used.
    const { extraction, cost } = await processMessage(state, history, text);
    await usage.settle(cost);
    const { state: next, result } = await mutate<Outcome>((s) => {
      const result = applyExtraction(s, extraction, text);
      return { state: result.state, result };
    });
    return Response.json({ state: next, reply: extraction.reply, saved: result.saved, suggestions: result.suggestions, updates: result.updates, undo: next.undo?.id !== state.undo?.id ? next.undo?.id : undefined });
  } catch (e) {
    if (e instanceof Refused) return fail(e.message, 422);
    console.error(e);
    return fail("Your message was not processed and nothing was saved. Please try again.", 502);
  }
}
