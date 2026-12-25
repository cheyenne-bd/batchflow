import OpenAI, { toFile } from "openai";

/** About a minute of speech is at most 1 MB in the formats browsers record. */
export const MAX_AUDIO_BYTES = 1_500_000;
export const AUDIO_TYPES: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg" };
const price = () => Number(process.env.OPENAI_TRANSCRIBE_PRICE_PER_MINUTE);
export const voiceReady = () => Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_TRANSCRIBE_MODEL) && price() > 0;

/** The length of a recording is only known afterwards, so reserve for the longest one that fits: 6 kbit/s speech, 25 minutes at most. */
export const worstVoiceCost = (bytes: number) => Math.min(bytes / 750 / 60, 25) * price();

const VOCABULARY = "Bakery terms: sourdough, baguettes, challah, burekas, croissants, sandwich bread, bread rolls, bagels, proofing, Carlos, Maria, Luis, Oven 1, Oven 2.";

/** Turns a recording into text in the language that was spoken. The recording is not stored. */
export async function transcribe(audio: ArrayBuffer, type: string): Promise<{ text: string; cost: number }> {
  const client = new OpenAI({ maxRetries: 0, timeout: 30_000 });
  const out = await client.audio.transcriptions.create({
    model: process.env.OPENAI_TRANSCRIBE_MODEL!, prompt: VOCABULARY, response_format: "json",
    file: await toFile(audio, `voice.${AUDIO_TYPES[type]}`, { type }),
  });
  const cost = out.usage?.type === "duration" ? (out.usage.seconds / 60) * price() : worstVoiceCost(audio.byteLength);
  return { text: out.text.trim().slice(0, 1000), cost };
}
