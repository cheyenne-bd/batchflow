import { expect, it } from "vitest";
import { openTurns, type Turn } from "@/lib/agent";

const user = (text: string): Turn => ({ role: "user", text }), bot = (text: string): Turn => ({ role: "assistant", text });
it("keeps only unanswered questions as conversation, so that nothing is carried out twice", () => {
  const order = [user("30 bagels for the school"), bot("Got it.")], asked = [user("The croissants need 30 more minutes"), bot("Which step do you mean?")];
  expect(openTurns([])).toEqual([]);
  expect(openTurns(order)).toEqual([]);
  expect(openTurns([...order, ...asked])).toEqual(asked);
  expect(openTurns([...asked, ...order])).toEqual([]);
  expect(openTurns([...order, user("no reply came")])).toEqual([]);
});
