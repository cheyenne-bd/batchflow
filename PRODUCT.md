# BatchFlow: product definition (MVP)

An AI production manager that learns how one bakery works. The baker sends orders and updates in plain text. BatchFlow turns them into a feasible production plan and improves its estimates from feedback.

**Principle:** the system works for the baker, not the other way around. No forms, and no start/finish buttons.

The bakery is modelled on a real one in Playa Venao, but all data is synthetic.

## Screens

1. **Production:** Gantt chart for tomorrow with a row for each baker, the proofing area and each oven, plus deliveries; selecting a batch follows it between stations. Also AI chat, `Update Plan` button, and a notice when new information may affect the current plan.
2. **Insights:** what the system learned, proposals awaiting approval, reported deviations, and the replay result.

## Three separate kinds of state

| State | Holds | Changes when |
| --- | --- | --- |
| Bakery Knowledge | Lasting facts: durations, resources, constraints, priorities | The baker approves a proposal |
| Daily Context | Orders, faults and notes for one day | A message arrives |
| Production Plan | The schedule, with versions | The baker clicks `Update Plan` |

The plan never changes on its own.

## Planning

- **Code schedules; the LLM does not.** The LLM turns text into structured data and explains results. A deterministic TypeScript engine sets every time.
- **Horizon: tomorrow's production day only.** Longer processes, such as overnight fermentation, are out of scope. Dough that needs them is assumed ready, so its tasks start at shaping.
- Supported constraints: duration, capacity, incompatibility, skill, availability, priority. Anything else is saved as a note, and the assistant says that it is not enforced.
- Orders received today are delivered tomorrow, at 08:00 unless the message gives another time. The assistant says when it assumed the time.
- If not everything fits, the engine reports what conflicts and which orders would be late.
- The engine can replan during the day: tasks whose planned end has passed count as done, and tasks under way stay in place, unless something they need has become unavailable. The demo always plans tomorrow, so nothing has started yet and this is covered by tests only.

## Learning

- **No report means the task is assumed to have gone to plan.** This is an assumption, not a measurement: it keeps the plan moving but is not used as evidence for or against a proposal.
- A one-day event ("Oven 2 is broken") goes straight to Daily Context.
- A lasting statement ("croissants always need longer") becomes a proposal for approval.
- Repeated deviations also become a proposal: at least three reports in the last ten runs, all in the same direction. The suggested duration is the median of those reports. One bad day therefore changes nothing.
- Each knowledge item records its source, scope and status (proposed, approved, rejected).
- Statistics are computed in code. The LLM only words them.

## Synthetic data

- **Products:** sourdough, baguettes, challah, burekas, croissants, sandwich bread, bread rolls, bagels.
- **Resources:** one head baker, two bakers, two ovens, one mixer, two worktables, one proofing area.
- **History:** 14 days of orders, plans, incidents and baker messages.

The generator contains facts that BatchFlow is not told:

Both durations vary by up to 5 minutes from day to day.

| Hidden fact | Initial belief | Truth |
| --- | --- | --- |
| Croissant proofing | 120 min | about 145 min |
| Oven 2 preheating | 20 min | about 35 min |
| A baker arrives late once | none | one-off; must **not** become a rule |

BatchFlow sees only the baker messages. True durations are used only for scoring.

## Proof of learning: replay

1. Learn from the messages of days 1-10, with valid proposals approved automatically.
2. Plan days 11-14 twice: with initial knowledge and with learned knowledge.
3. Run both sets of plans against the hidden truth. Compare duration error and late orders.

Replay uses the fixed dataset, never the live demo state. The README reports the result, whatever it is, and states that the data is synthetic.

## Architecture

Next.js and TypeScript, Supabase, OpenAI Responses API with structured outputs, Vitest, Vercel.

One agent with five operations: `process_message`, `update_bakery_knowledge`, `generate_production_plan`, `validate_production_plan`, `generate_insights`.

## Public demo

- One shared bakery for all visitors, with no accounts or private copies.
- A `Reset demo` button restores the initial data. It also resets automatically every night.
- Chat text is shown only in the sender's browser, because strangers share the demo. Resulting orders, knowledge and plans are shared.
- Messages are screened with OpenAI's moderation endpoint, because their results are shared.
- Message limit per IP address, plus a total daily spending cap. When the cap is reached, chat pauses and the rest stays viewable.

## Out of scope

Accounts, onboarding, product and resource screens, inventory, demand forecasting, multiple bakeries, automatic replanning, execution tracking.

**Later (list in README):** voice messages, multi-day processes, WhatsApp, separate demo copies per visitor.

## Done when

1. Three free-text orders become structured demand.
2. `Update Plan` produces a valid Gantt chart from the orders and bakery knowledge.
3. A fault message is understood and its impact explained, and the plan stays unchanged.
4. `Update Plan` produces a valid revised plan.
5. Process feedback becomes a proposal, and approving it affects the next plan.
6. Insights shows what was learned and why.
7. Replay finds both hidden durations, ignores the one-off event, and reduces duration error on days 11-14.
8. Usage limits and reset work on the deployed demo.

## Build order

1. Planning engine and validator, with tests
2. Synthetic data and replay
3. Message processing and learning
4. Production screen
5. Insights, usage limits, deployment, README
