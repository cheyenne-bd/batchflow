import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/transcribe/route";
import { MAX_AUDIO_BYTES, worstVoiceCost } from "@/lib/voice";

const on = () => { vi.stubEnv("OPENAI_API_KEY", "x"); vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "m"); vi.stubEnv("OPENAI_TRANSCRIBE_PRICE_PER_MINUTE", "0.006"); };
const send = (body: Uint8Array<ArrayBuffer>, type: string) => POST(new Request("http://x/api/transcribe", { method: "POST", headers: { "content-type": type }, body }));
afterEach(() => vi.unstubAllEnvs());

it("stays off without a model and a price", async () => {
  vi.stubEnv("OPENAI_TRANSCRIBE_PRICE_PER_MINUTE", "");
  expect((await send(new Uint8Array(10), "audio/webm")).status).toBe(503);
});
it("refuses other files, empty recordings and long ones before paying for them", async () => {
  on();
  expect((await send(new Uint8Array(10), "text/html")).status).toBe(415);
  expect((await send(new Uint8Array(0), "audio/webm;codecs=opus")).status).toBe(400);
  expect((await send(new Uint8Array(MAX_AUDIO_BYTES + 1), "audio/mp4")).status).toBe(413);
});
it("stops at the daily budget, reserving more than a normal recording costs", async () => {
  on();
  expect(worstVoiceCost(240_000)).toBeGreaterThan(0.006); // a minute at 32 kbit/s
  vi.stubEnv("DAILY_BUDGET_USD", "0.001");
  expect((await send(new Uint8Array(240_000), "audio/webm")).status).toBe(429);
});
