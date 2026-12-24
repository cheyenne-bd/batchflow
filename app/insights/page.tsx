import { Insights } from "@/components/insights";
import { loadState } from "@/lib/store";
import { summarize } from "@/lib/summary";
import { recentDays } from "@/lib/synthetic/history";
export const dynamic = "force-dynamic";
export default async function Page() {
  const state = await loadState();
  return <Insights state={state} summary={summarize(state.knowledge, state.runs, recentDays(state.productionDate))} />;
}
