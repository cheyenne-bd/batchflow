import { Insights } from "@/components/insights";
import { loadState } from "@/lib/store";
export const dynamic = "force-dynamic";
export default async function Page() { return <Insights initial={await loadState()} />; }
