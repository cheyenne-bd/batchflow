import { reserveUsage, visitorIp } from "@/lib/store";
import { AUDIO_TYPES, MAX_AUDIO_BYTES, transcribe, voiceReady, worstVoiceCost } from "@/lib/voice";

export const maxDuration = 45;
const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(req: Request) {
  if (!voiceReady()) return fail("Voice messages are not set up on this deployment. Please type instead.", 503);
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!(type in AUDIO_TYPES)) return fail("This recording format is not supported. Please type instead.", 415);
  if (Number(req.headers.get("content-length")) > MAX_AUDIO_BYTES) return fail("That recording is too long. Please keep it under a minute.", 413);
  try {
    const audio = await req.arrayBuffer();
    if (audio.byteLength > MAX_AUDIO_BYTES) return fail("That recording is too long. Please keep it under a minute.", 413);
    if (!audio.byteLength) return fail("The recording is empty. Please try again.", 400);
    const usage = await reserveUsage(visitorIp(req), worstVoiceCost(audio.byteLength), "voice");
    if (usage.verdict === "visitor_limit") return fail("You have reached today's limit for voice messages. You can still type.", 429);
    if (usage.verdict === "budget") return fail("Chat has reached its daily budget. You can still view and update the plan.", 429);
    const { text, cost } = await transcribe(audio, type);
    await usage.settle(cost);
    return Response.json({ text });
  } catch (e) {
    console.error(e);
    return fail("The recording could not be turned into text.", 502);
  }
}
