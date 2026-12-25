# BatchFlow

**Adaptive production intelligence: bakery planning that learns from the bakers' own words.**

[**Open the live demo**](https://batchflow-bakeryvenao.vercel.app) | [Product definition](docs/PRODUCT.md)

A baker writes "the croissants needed another 30 minutes today". BatchFlow understands it, notices when it keeps happening, suggests a better estimate, and uses it in the next plan once the baker approves.

![The production plan, with one batch of croissants followed from the baker to proofing to the oven](docs/images/production.png)

## The idea

Planning software usually asks a business to describe itself in forms and settings before it is useful, and then goes out of date. In a small bakery, that knowledge is in people's heads: which oven is slow, who does not make croissants, which customer cannot wait.

BatchFlow turns this around. The baker talks to it as they would to a production manager, and it builds up a model of how this particular bakery works.

```mermaid
flowchart LR
  A[Plan the day] --> B[Bakers work]
  B --> C[They report what was different, in plain text]
  C --> D[BatchFlow finds a repeated pattern]
  D --> E{Baker approves?}
  E -->|Yes| F[Bakery knowledge is updated]
  E -->|No| A
  F --> A
```

BatchFlow is the product. The demo shows it at one customer, The Bakery Factory, modelled on a real bakery in Playa Venao, Panama. **All data is synthetic.**

## Try it in two minutes

1. Open the [demo](https://batchflow-bakeryvenao.vercel.app) and send: `The beach restaurant needs 40 sourdough and 40 croissants by 7:00`. Hebrew and Spanish work too, and so does **speaking**: select the microphone.
2. Select **Update plan**. The plan changes only when you ask, so nobody works from a schedule that moves under them.
3. Send `Oven 2 is broken`. BatchFlow says how many tasks this affects. Update the plan again.
4. Select any batch to follow it from baker to proofing to oven.
5. Open **Insights**, approve the croissant suggestion, and update the plan. Proofing is now longer.

You get your own copy of the bakery, without signing up, so nobody else can change what you see. Come back another day and the orders are new, but what you taught it is still there. **Reset demo** restores the sample data.

## What it learns

![A suggestion to change croissant proofing to 140 minutes, with approve and reject buttons, its effect on late orders, and what bakers reported](docs/images/insights.png)

| The baker says | BatchFlow does |
| --- | --- |
| "Oven 2 is broken" | Applies it to the next production day only |
| "The croissants needed 30 more minutes" | Records one report. After three in ten production days, all in the same direction, it suggests a new duration |
| "30 more minutes, it was very humid" | Also keeps the reason and shows it before you approve anything |
| "Maria never makes challah" | Suggests a lasting rule |
| "Sourdough needs longer when it rains" | Saves a note, and says that the planner cannot enforce it |

Every suggestion shows its evidence, including the original messages, and nothing becomes lasting knowledge without approval. The language model is not retrained. What improves is a readable model of the bakery that a person can check and correct.

## What a manager sees

The Insights screen opens with the past week: which orders were at risk, what caused it, where capacity ran out, and three recommendations. A suggested duration can be approved right there. Recommendations about late orders are tested by planning the same week again with one change at a time. In the sample week, 9 of 26 orders were at risk. One more mixer, worktable or oven deck would have left 8 or 9. Planning the right proofing time for croissants would have left none.

![The week at a glance: orders at risk on each day, the main cause, and three recommendations with their effect](docs/images/week.png)

Bakers do not record start or delivery times, so the screen says that these are estimates and shows no figures that nobody measured.

## Does learning improve the plan?

The simulated bakery hides two slow steps from BatchFlow: croissants proof for about 145 minutes instead of 120, and oven 2 heats up in about 35 minutes instead of 20. It also has a trap: one baker is late once, which must not become a rule.

BatchFlow read the messages of days 1–10, found both slow steps (145 and 35 minutes) and ignored the trap. It then planned days 11–14 with and without what it had learned:

| Days 11–14 | Before learning | After learning |
| --- | --- | --- |
| Late orders, out of 15 | 9 | **0** |
| Average error on the two slow steps | 24.6 min | **4.6 min** |
| Average error in finish time, all batches | 9.4 min | **1.1 min** |

The demo suggests 140 minutes for croissants rather than 145, because it uses the latest ten days of sample messages.

**How far to trust this.** It shows that the loop works, not what a real bakery would gain. The test is small, the messages are simple, and the hidden steps were chosen to be learnable. The plan has only 15 minutes of slack, so small errors easily make orders late.

The replay also changed the design. The first learning rule treated a day without a report as proof that the plan was right. Bakers do not report every problem, so it missed the croissants. Silence no longer counts as evidence.

## How it is built

```mermaid
flowchart LR
  M[Message] --> L[Language model: text to structured data]
  L --> C[Orders and events for the day]
  L --> P[Suggested knowledge]
  P -->|Baker approves| K[Bakery knowledge]
  C --> E[Planning engine]
  K --> E
  E --> V[Independent validator]
  V --> G[Plan by station]
```

- **Made for hands covered in flour.** A baker can speak instead of type: one tap to start, one to send. The recording becomes text and then follows the same path as a typed message, so everything it changes is shown and nothing is stored but the words.
- **The model reads; code decides.** The model never sets a time. A deterministic engine schedules bakers, stations, proofing space and ovens, so the same input always gives the same plan.
- **One simple rule for time.** Anything sent before work starts at 02:30 goes into that day's plan. After that the plan is fixed, and messages go into the next day's plan. Bakers never have to report what they started or finished.
- **Every plan is checked twice.** A separate validator tests capacity, skills, order of steps and deliveries before a plan is saved. Tests run both over 100 different days, with and without breakdowns.
- **Problems are shown.** If something cannot be ready on time, the plan says which order, by how much and why.
- **It is safe to leave public.** Each visitor works on a private copy, found by a random ID in a cookie. There are limits per visitor and a daily spending cap, reserved before each call to the model. Messages are moderated, and IP addresses are stored only as a hash that changes daily.

Next.js, TypeScript, OpenAI Responses API with Structured Outputs, Supabase, Vitest, Vercel.

| Where | What |
| --- | --- |
| [`lib/engine.ts`](lib/engine.ts) | Planning engine and validator |
| [`lib/learning.ts`](lib/learning.ts) | From reports to suggestions |
| [`lib/summary.ts`](lib/summary.ts) | Weekly summary and recommendations |
| [`lib/agent.ts`](lib/agent.ts), [`lib/voice.ts`](lib/voice.ts) | Understanding messages, and turning speech into text |
| [`lib/synthetic/`](lib/synthetic) | Simulated bakery and replay |
| [`components/`](components), [`app/`](app) | Screens and API |

## Where this could go

**Learning across bakeries.** Today BatchFlow knows one bakery. The larger opportunity is to connect many and find what they have in common. Knowledge is stored as a small set of typed facts, such as durations, capacities, skills and priorities, rather than free text, so it could be compared between businesses. That could make it possible to:

- give a new bakery realistic starting estimates from similar ones, instead of generic defaults
- tell apart what is true of croissants everywhere and what is true of one kitchen
- spot bottlenecks that many bakeries share, and what the ones without them do differently
- show an owner how their bakery compares, and whether a new oven or a change of process is likely to help

This is not built. It would need separate storage for each bakery, common names for products and equipment, the owners' consent, and results that never reveal a single business.

**Other next steps**

- A trial with a real bakery's messages, which matters more than any new feature
- Replanning during the day, for example when an oven breaks at 05:00. The engine can already keep started work in place and replan the rest, and this is tested, but the app does not use it yet: it needs a reliable way to know what has really been done
- Orders for any day, and processes that start the day before, such as overnight fermentation
- Learning causes, not only durations: how humidity, temperature or a new flour changes proofing. Reports already keep the original message, its date and the reason given, so this could start from existing data
- WhatsApp, so that nobody has to open an app

The same loop of planning, reporting and learning could suit other small producers, such as commercial kitchens.

## Run it locally

Requires Node.js 22 or later.

```bash
npm install
cp .env.example .env.local
npm run dev
```

The plan and insights work without any settings, with data kept in memory. Chat and voice need the `OPENAI_` settings in `.env.local`.

```bash
npm test                   # engine, learning, summary, storage, voice limits and plan view
npm run replay -- --llm    # repeat the experiment above with the real model
```

<details>
<summary>Deploy your own</summary>

1. Create a Supabase project and run the files in [`supabase/migrations`](supabase/migrations) in order in its SQL editor.
2. Import the repository in Vercel and add the settings from [`.env.example`](.env.example). Use the Supabase secret key, which only the server reads.
3. Set a spending limit in the OpenAI project as a second safeguard.

A new production day begins at 02:30 Panama time. Each copy then gets new sample orders and keeps its knowledge. Copies are deleted after 30 days without changes.

</details>
