import { Insights } from "@/components/insights";
import { plannedDay, recentDays } from "@/lib/state";
import { loadState } from "@/lib/store";
import { summarize } from "@/lib/summary";
export const dynamic = "force-dynamic";
export default async function Page() {
  const state = await loadState();
  return <Insights state={state} from={plannedDay(state.productionDate)} summary={summarize(state.knowledge, state.runs, recentDays(state))} />;
}
