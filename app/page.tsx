import { Production } from "@/components/production";
import { chatReady } from "@/lib/agent";
import { loadState } from "@/lib/store";
import { voiceReady } from "@/lib/voice";
export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const next = (await searchParams).day === "next";
  return <Production initial={await loadState()} openedAt={new Date().toISOString()} showNext={next} chatReady={chatReady()} voiceReady={voiceReady()} />;
}
