/** npm run replay          scores learning with the generator's labels
 *  npm run replay -- --llm reads the raw messages with the real model instead (needs OPENAI_API_KEY) */
import { writeFileSync } from "node:fs";
import { processMessage } from "../lib/agent";
import { createSeedState } from "../lib/state";
import { STARTING_KNOWLEDGE } from "../lib/synthetic/history";
import { runReplay } from "../lib/synthetic/replay";

const llm = process.argv.includes("--llm");
// The model sees only the starting knowledge: no learned facts and no later messages.
const state = { ...createSeedState("2026-01-05"), knowledge: STARTING_KNOWLEDGE, orders: [], runs: [] };
const result = await runReplay(llm ? async ({ text }) => {
  const { extraction } = await processMessage(state, [], text, new Date("2026-01-04T15:00:00-05:00"));
  return {
    dayRules: extraction.dayRules.map((d) => d.rule),
    lastingRules: extraction.lastingRules.map((l) => l.rule),
    reports: extraction.reports.map((r) => ({
      target: r.target, step: r.step,
      extraMinutes: r.extraMinutes ?? (r.actualMinutes ?? 0) - (r.step === "preheat" ? 20 : 120),
    })),
  };
} : undefined);
writeFileSync(new URL("../lib/synthetic/replay-result.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
console.log(result);
