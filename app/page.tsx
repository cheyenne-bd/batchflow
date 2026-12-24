import { Production } from "@/components/production";
import { chatReady } from "@/lib/agent";
import { loadState } from "@/lib/store";
export const dynamic = "force-dynamic";
export default async function Page() { return <Production initial={await loadState()} chatReady={chatReady()} />; }
