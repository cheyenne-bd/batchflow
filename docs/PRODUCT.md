# BatchFlow: product definition

An AI production manager that learns how one bakery works. The baker sends orders and updates in plain text. BatchFlow turns them into a feasible production plan and improves its estimates from feedback.

**Principle:** the system works for the baker, not the other way around. No forms, and no start/finish buttons.

BatchFlow is the product, and leads the branding. The Bakery Factory is the demo customer, modelled on a real bakery in Playa Venao, Panama. All data is synthetic.

**Status:** a proof of capability, and part of a larger system for a real bakery. It covers one question: can what bakers say become knowledge that improves the plan? This document describes only what is built.

**Value for the business:** more output and fewer late orders from the same people and ovens, and knowledge that stays when a baker leaves. The [business opportunity](../README.md#the-business-opportunity) is in the README.

## Screens

1. **Production:** A status row (plan up to date or not, customer orders, available ovens, pending changes) above a Gantt chart for the next production day with a row for each baker, the proofing area and each oven, plus deliveries; selecting a batch follows it between stations. Also AI chat, typed or spoken, `Update plan` button, and a notice when new information may affect the current plan.
2. **Insights:** the past week at a glance, then recommendations and proposals to approve, side by side with what BatchFlow has learned and what that changes. An approved proposal moves from one side to the other. Below: the replay result, the week in detail (orders at risk, steps that ran over, bottlenecks) and reported times.

## Three separate kinds of state

| State | Holds | Changes when |
| --- | --- | --- |
| Bakery Knowledge | Lasting facts: durations, resources, constraints, priorities | The baker approves a proposal |
| Daily Context | Orders, faults and reports for one day | A message arrives |
| Production Plan | The schedule, with versions | The baker clicks `Update plan` |

The plan never changes on its own. Update plan is available where the change happens: under the chat reply, after an approval in Insights, and above the plan. One update takes in everything that is waiting.

## Planning

- **Code schedules; the LLM does not.** The LLM turns text into structured data and writes a short reply. A deterministic TypeScript engine sets every time, and code words the results, effects and recommendations.
- **Horizon: one production day, the next that has not started.** Work starts at 02:30 Panama time. A message sent before that goes into that day's plan; from then on the plan is fixed and messages go into the next day's plan. If someone asks for a change to a day that has started, the assistant says where it goes instead. Longer processes, such as overnight fermentation, are out of scope. Dough that needs them is assumed ready, so its tasks start at shaping.
- Supported constraints: duration, capacity, incompatibility, skill, availability, priority. Anything else is saved as a note, and the assistant says that it is not enforced.
- Orders are delivered on the day being planned, at 08:00 unless the message gives another time. The assistant says when it assumed the time.
- If not everything fits, the engine reports what conflicts and which orders would be late.
- The engine can replan during the day: tasks whose planned end has passed count as done, and tasks under way stay in place, unless something they need has become unavailable. The app does not use this, because a plan is fixed once its day starts. It is covered by tests only.

## Learning

- **No report means the task is assumed to have gone to plan.** This is an assumption, not a measurement: it keeps the plan moving but is not used as evidence for or against a proposal.
- A one-day event ("Oven 2 is broken") goes straight to Daily Context.
- A lasting statement ("croissants always need longer") becomes a proposal for approval.
- Repeated deviations also become a proposal: at least three reports in the last ten runs, all in the same direction. The suggested duration is the median of those reports. One bad day therefore changes nothing.
- Each knowledge item records its source, scope and status (proposed, approved, rejected).
- "30 minutes longer" is added to the plan the bakers worked from that day, not to the latest estimate, which may have been approved since. For a step that was not in that plan, it is added to what was known then.
- Reports, day events, notes and learned knowledge keep the original message, when it was sent and which production day it is about. Reports also keep the reason, if the baker gave one. A correction does not delete the earlier message.
- **Causes are recorded, not modelled.** "30 more minutes because of the humidity" is stored with its reason, and the baker sees the reason before approving a new duration. The planner does not yet link humidity to proofing time. A statement that holds only under a condition becomes a note, not a rule.
- The chat shows what has become of each suggestion: waiting for approval, approved but not in the plan yet, used in planning, rejected or replaced.
- Statistics and their wording come from code, not the LLM.

## Weekly summary

- Orders at risk: the reported delays are played through the plans that were used. Steps without a report are assumed to have gone to plan.
- Bottlenecks: how long all units of a station, or all bakers, were in use at once, according to the plans.
- Suggestions are approved or rejected where they are recommended, next to their expected effect, any reasons bakers gave, and the original messages. Suggestions that are not among the three recommendations follow directly below.
- Recommendations: approve a suggested duration, add capacity or hold off, or look into a step that keeps running over. Effects on late orders come from planning the same week again with that one change. This uses the same week's reports, so it explains the past and is not a forecast.
- What learning changes: the same week planned with the starting knowledge and with what is approved now, and the average gap between planned and reported times for each. If a lesson saved no orders, the screen shows that.
- No figures for things that nobody records, such as actual delivery times, waste, cost or output per hour.
- The sample days are recreated from the sample data. A visitor's own finished days are stored, up to seven.

## Synthetic data

- **Products:** sourdough, baguettes, challah, burekas, croissants, sandwich bread, bread rolls, bagels.
- **Resources:** one head baker, two bakers, two ovens, one mixer, two worktables, one proofing area.
- **History:** 14 days of orders, plans, incidents and baker messages.

The generator contains facts that BatchFlow is not told. Both durations vary by up to 5 minutes from day to day.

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

One LLM call per message, in `processMessage`, after one speech-to-text call if it was spoken. Everything after it is ordinary code: `applyExtraction`, `generateProductionPlan`, `validateProductionPlan`, `updateBakeryKnowledge` and `summarize`.

## Public demo

- Each visitor gets a private copy of the sample bakery, with no accounts. A random ID in a cookie finds it. The copy is stored at the first change, kept for 30 days after the last change, and at most 1,000 exist at once.
- A `Reset demo` button restores the visitor's own copy. When the next production day begins, at 02:30, orders, events and one-day notes start again. The new sample orders vary in products and quantities with the date, by code and not AI, and are the same for every visitor. Knowledge, reports and lasting notes stay, and the finished day joins the history, assumed to have gone to plan unless a baker reports otherwise.
- The conversation is kept only in the sender's browser. Their copy stores orders, knowledge and plans, plus the messages that reports, events, notes and knowledge came from. It is deleted with the copy.
- Messages are screened with OpenAI's moderation endpoint, because anyone can use the demo.
- Voice messages of up to a minute are turned into text by OpenAI and then handled like typed ones. The baker can send at once or check the text first. The app does not store recordings. They have their own daily limit per IP address, and count towards the same spending cap.
- Message limit per IP address, because a cookie is easy to clear, plus a total daily spending cap shared by all visitors. When the cap is reached, chat pauses and the rest stays viewable.

## Guided tour

Three steps in about two minutes: one message with an order and a broken oven, a lesson, and the test of learning. Only two updates of the plan. It starts only when the visitor asks.

- The visitor does everything with the normal controls. The tour writes example messages but never sends, approves or replans.
- A step ends when the bakery's data shows that the action worked: the order is in the plan, the plan respects the broken oven, the lesson is approved and planned. Numbers in the tour are read from the plan, the summary and the replay result.
- The page never scrolls on its own. If the outlined control is out of view, the tour offers a "Show me" button.
- If the plan shows delays, the tour says so, also when they appear because the learned time is longer.
- If chat fails or reaches its limit, the visitor can try again or skip to the lesson, which does not need the language model.
- If the copy has already changed, the tour offers to restore the sample data and never does it silently. Leaving the tour keeps everything.
- Progress is kept in the browser tab. There is no server or database part.

## Out of scope

Accounts, onboarding, product and resource screens, inventory, demand forecasting, multiple bakeries, automatic replanning, execution tracking.

Recipes and techniques are not stored, and there is no export. What comes next is in the [README](../README.md#whats-next).

## Done when

1. Three free-text orders become structured demand.
2. `Update plan` produces a valid Gantt chart from the orders and bakery knowledge.
3. A fault message is understood and its impact explained, and the plan stays unchanged.
4. `Update plan` produces a valid revised plan.
5. Process feedback becomes a proposal, and approving it affects the next plan.
6. Insights shows what was learned and why.
7. Replay finds both hidden durations, ignores the one-off event, and reduces duration error on days 11-14.
8. Usage limits and reset work on the deployed demo.
