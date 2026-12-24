/**
 * Facts about the simulated bakery that BatchFlow is never told.
 * Only the data generator and the replay scoring may import this file.
 */
import type { Step, Target } from "../domain";

const TRUTH: Partial<Record<string, number>> = { "croissants:proof": 145, "oven_2:preheat": 35 };

/** Real durations vary by up to 5 minutes from day to day. */
function dailyNoise(key: string): number {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (((h ^ (h >>> 13)) >>> 0) % 3 - 1) * 5;
}
export function trueDuration(target: Target, step: Step, believed: number, date: string): number {
  const truth = TRUTH[`${target}:${step}`];
  return truth === undefined ? believed : truth + dailyNoise(`${date}:${target}:${step}`);
}
export const ONE_OFF_DAY = 6; // Maria arrives late once
