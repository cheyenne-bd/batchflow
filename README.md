# BatchFlow

**Adaptive production intelligence: bakery planning that learns from the bakers' own words.**

In a simulated test, learning from ten days of baker messages cut late orders **from 9 of 15 to 0**.

[**Open the live demo**](https://batchflow-bakeryvenao.vercel.app) | [Product definition](docs/PRODUCT.md)

![Today's plan at 06:10, just after a message that oven 2 is broken: a line marks the current time, the remaining work moves to oven 1, and the late deliveries are listed with the reason](docs/images/production.png)

## The problem

BatchFlow started with a real bakery in Playa Venao, Panama. The knowledge that makes it run, such as which oven is slow, how long the croissants really need and which customer cannot wait, lives mostly in the head baker's memory. The owner taught them part of it, and they worked out the rest together over the years.

That causes two problems:

- **Plans are wrong in the same way every day**, because they use the times in the recipe and not the times in this kitchen.
- **The knowledge can walk out of the door.** If the head baker leaves tomorrow, it goes with them.

## The solution

The baker talks to BatchFlow as they would to a production manager, by typing or speaking, in English, Hebrew or Spanish. There are no forms to fill in, and no button to update the plan. A broken oven changes the rest of today at once, and a new order goes straight into tomorrow.

What lasts takes one more step, because a person decides:

1. A baker says "the croissants needed another 30 minutes of proofing today".
2. BatchFlow notices when it keeps happening and suggests a better estimate, with the evidence.
3. The baker approves, the next plan uses it, and the bakery keeps it.

![A suggestion to change croissant proofing to 140 minutes, with approve and reject buttons, its effect on late orders, and what bakers reported](docs/images/insights.png)

**This is a proof of capability, not the finished system.** It is one part of a larger system that I am building for the bakery. The demo uses synthetic data.

## The results

The simulated bakery hides two slow steps from BatchFlow. It read the bakers' messages from days 1–10, found both, and ignored a one-off delay that was planted as a trap. It then planned days 11–14 with and without what it had learned:

| Days 11–14 | Before learning | After learning |
| --- | --- | --- |
| Late orders, out of 15 | 9 | **0** |
| Average error on the two slow steps | 24.6 min | **4.6 min** |
| Average error in finish time, all batches | 9.4 min | **1.1 min** |

**How far to trust this:** it shows that the loop works, not what a real bakery would gain. The test is small, and the hidden steps were chosen to be learnable.

It also changed the design. The first version treated a day without a report as proof that the plan was right, and missed the croissants. Bakers do not report every problem, so silence no longer counts as evidence.

## Try the live demo

Open the [demo](https://batchflow-bakeryvenao.vercel.app) and select **Take the 2-minute tour**. There is no sign-up, and you get your own copy of the bakery.

You do everything yourself, with the real language model and planner:

1. Send one message, with an order and a broken oven, and watch the plans update.
2. Approve what BatchFlow learned from the bakers.
3. See how the learning was tested.

To explore on your own, type or say what a baker would, such as `The croissants needed another 30 minutes of proofing today`. **Reset demo** restores the sample data.

The demo runs on the bakery's clock. The **Today** plan in the picture above appears while work is under way, from 02:30 until the baking is done, usually around 08:30 in Panama (UTC−5). At other times you see the next day's plan, and a broken oven changes that one.

## How it works

```mermaid
flowchart LR
  M[Message] --> L[Language model: text to structured data]
  L --> C[Orders and events for the day]
  L --> P[Suggested knowledge]
  P -->|Baker approves| K[Bakery knowledge]
  C -->|Faults: at once, orders: next day| E[Planning engine]
  K --> E
  E --> V[Independent validator]
  V --> G[Plan by station]
```

- **The model reads; code decides.** The language model turns messages into data and never sets a time. A deterministic engine schedules bakers, stations and ovens, so the same input always gives the same plan.
- **Plans update themselves, each kind of news at its own time.** A broken oven changes the rest of today at once and keeps the work that is done. An order goes into tomorrow. A lasting change waits for a person. The last change can be undone.
- **People approve what is learned.** Three similar reports in ten production days lead to a suggestion. The language model is not retrained. What improves is a readable list of facts, each with the messages behind it.
- **Every plan is checked twice.** A separate validator tests capacity, skills, order of steps and deliveries. Tests run both over 100 different days, with and without breakdowns, and replan 20 days with something breaking at different hours.
- **It says what it does not know.** Late orders are shown with the reason, estimates are marked as estimates, and a rule that the planner cannot enforce is saved as a note that says so.
- **It is safe to leave public.** Visitors have private copies, usage limits and a shared daily spending cap. Messages are moderated and recordings are not stored.

Built with Next.js, TypeScript, the OpenAI Responses API with Structured Outputs, Supabase, Vitest and Vercel.

<details>
<summary>Where to find things in the code</summary>

| Where | What |
| --- | --- |
| [`lib/engine.ts`](lib/engine.ts) | Planning engine and validator |
| [`lib/learning.ts`](lib/learning.ts) | From reports to suggestions |
| [`lib/summary.ts`](lib/summary.ts) | Weekly summary and recommendations |
| [`lib/agent.ts`](lib/agent.ts), [`lib/voice.ts`](lib/voice.ts) | Understanding messages, and turning speech into text |
| [`lib/synthetic/`](lib/synthetic) | Simulated bakery and replay |
| [`lib/tour.ts`](lib/tour.ts) | Guided tour |
| [`components/`](components), [`app/`](app) | Screens and API |

</details>

## The business opportunity

**More from the same people and ovens.** Realistic plans mean fewer late orders and fewer hours lost to clashes over ovens. If there is demand, the time saved can go into more orders.

**Better spending decisions.** Late orders look like a lack of ovens, so the natural reaction is to buy one. BatchFlow tests that on the past week before anyone pays. In the sample week, 9 of 26 orders were at risk. With one more mixer, worktable, proofing place or oven deck, 8 or 9 still would have been. With the right proofing time for croissants, none. The problem was a wrong time in the plan, not missing equipment.

![The Insights screen: orders at risk on each day, three recommendations, and beside them what BatchFlow has learned and what it changed](docs/images/week.png)

**Knowledge that stays.** It is collected during daily work, so nobody has to write a manual. The owner can read it, and the next baker starts from it. This works only if bakers know what is kept and see it as help, not surveillance.

**Low running cost.** The language model costs about 0.3 US cents for each typed message. At 30 messages a day, that is under $3 a month, plus hosting. The model to test is a monthly subscription for each bakery, priced well below the value measured in a trial.

**Many bakeries, later.** Knowledge is stored as typed facts, not free text, so it could be compared between businesses. A new bakery could start from realistic estimates, and owners could see how they compare. That would need separate storage for each bakery, their consent, and results that never reveal a single business.

## What's next

**A trial at the real bakery comes first.** Two weeks of measuring without BatchFlow, then the same with it: late deliveries, overtime, unsold goods, and a handover test. Can someone other than the head baker run a normal day from what is in the system?

| | In this demo | In the full system |
| --- | --- | --- |
| **Plan** | Today, updated during work, and tomorrow | Several days ahead, and long fermentation |
| **Learn** | Durations, skills, priorities and equipment limits | Also causes, such as humidity, and what the bakery earns and wastes |
| **Remember** | Approved facts with the messages behind them | The head baker's full know-how: recipes, techniques, and what to do when things go wrong |
| **Data** | Synthetic | The bakery's own orders and history |
| **Use** | A public demo without accounts | Accounts and roles, and WhatsApp so that nobody has to open an app |

The right-hand column is not built yet.

## Run it locally

Requires Node.js 22 or later.

```bash
npm install
cp .env.example .env.local
npm run dev
```

The plan and insights work without any settings, with data kept in memory. Chat and voice need the `OPENAI_` settings in `.env.local`.

```bash
npm test                   # engine, learning, summary, storage, voice limits, plan view and tour
npm run replay -- --llm    # repeat the experiment above with the real model
```

<details>
<summary>Deploy your own</summary>

1. Create a Supabase project and run the files in [`supabase/migrations`](supabase/migrations) in order in its SQL editor.
2. Import the repository in Vercel and add the settings from [`.env.example`](.env.example). Use the Supabase secret key, which only the server reads.
3. Set a spending limit in the OpenAI project as a second safeguard.

A new production day begins at 02:30 Panama time. Each copy then gets new sample orders and keeps its knowledge. Copies are deleted after 30 days without changes.

</details>
