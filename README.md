# BatchFlow

**Live demo:** https://batchflow-bakeryvenao.vercel.app

An AI production planner for a small bakery. The baker writes orders, problems and feedback in plain text. BatchFlow builds a feasible plan for tomorrow and gets better at estimating as it learns how this bakery works.

**All data is synthetic.** The bakery is modelled on a real one in Playa Venao, Panama, but no number here was measured there.

## How it works

- **The language model reads; code plans.** OpenAI turns a message into structured data. A deterministic TypeScript engine sets every time, and a separate validator checks each plan before it is saved.
- **Three kinds of state stay apart.** Lasting knowledge changes only when the baker approves it. Orders and problems for the day are saved as they arrive. The plan changes only when someone selects **Update plan**.
- **Learning is explainable.** Three reports in the last ten production days, all in the same direction, produce a suggestion with its evidence. A single bad day does not.

See [PRODUCT.md](PRODUCT.md) for the full definition.

## Does learning improve the plan?

The simulated bakery has two slow steps that BatchFlow is not told about, plus one baker who is late once, which must not become a rule. BatchFlow learns from the messages of days 1–10. It then plans days 11–14 with and without what it learned, and both sets of plans are run against the hidden durations.

| Days 11–14 | Starting knowledge | After learning |
| --- | --- | --- |
| Late orders, out of 15 | 9 | 0 |
| Average error on the two slow steps | 24.6 min | 4.6 min |
| Average error in finish time, all batches | 9.4 min | 1.1 min |

What this does and does not show:

- It is a small test on data made for this project. It shows that the mechanism works, not how much a real bakery would gain.
- The slow steps were chosen to be learnable and the plan has little slack (15 minutes), so the effect on late orders is large.
- An earlier rule, which counted silent days as evidence that the plan was right, missed the croissant delay. The replay exposed this and the rule was changed.
- The language model (`gpt-5.4-mini`) read the original messages in this run. The messages are simple and come from a few templates, so real ones will be harder. Without `--llm`, the replay uses the generator's own labels instead and gives the same result.

## Run it locally

Requires Node.js 22 or later.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Without any settings, the plan and insights work and data is kept in memory. Chat needs the four `OPENAI_` settings in `.env.local`.

```bash
npm test                   # engine, learning and state tests
npm run replay -- --llm    # recompute the results above with the real model
```

## Deploy

1. Create a Supabase project and run `supabase/migrations/0001_init.sql` in its SQL editor.
2. Import this repository in Vercel and add the settings from `.env.example`. Use the Supabase *secret* key. Only the server uses it.
3. Set a spending limit in the OpenAI project too, as a second safeguard.

## Public demo

Everyone shares one bakery, and it resets every night (Panama time) or with **Reset demo**. Chat text stays in the visitor's browser tab and is sent to OpenAI for processing. The orders, knowledge and notes that result are visible to everyone. Messages are limited per visitor and by a daily budget. IP addresses are stored only as a keyed hash that changes daily.

## Later

Voice messages, processes that take more than a day (overnight fermentation is assumed done), WhatsApp, and a separate demo copy per visitor.
