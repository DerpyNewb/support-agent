# Handoff

Last updated: 28 December 2026.

**State:** live since 28 December 2026 at https://support-agent.derpynewb.workers.dev and the demo page talks to it. The published score is from the model on Cloudflare.

**Fixed on 28 December, in the afternoon:** late January asked about in December was read as January 2026 (`comingDate` in `src/shop.js`); two tool calls that Cloudflare had run together ended the chat with an error (`tidy` in `src/llm.js`); a refusal from the shop, such as "bookings open 60 days ahead", didn't count as evidence (now it does, but only for a reply that repeats it; other tool errors never count); and two holds in one message were cut down to the first.

**Known fault:** on rentals longer than three days the model sometimes multiplies the daily price itself and forgets the half-price days. The check stops the reply and a person gets the question. "How much is a sleeping bag from Feb 24 to Feb 28?", asked on 28 December, did it every time.

**Don't put dates in the instructions.** A line with the booking period fixed the year, but made the model read "returned the day after" one day too late, 10 times out of 10.

**After changing the agent:** run `node --test`, deploy with `npx wrangler deploy --env=""`, and ask the page one question, one booking with Confirm, and one thing the handbook doesn't cover.

**Good to know**

- Fix problems against `evals/dev.jsonl` only. Once `evals/test.jsonl` has been used to improve the agent, its score means nothing, so write new test questions if that happens.
- After changing anything in `policies/`, run `node scripts/build-index.mjs`. Section numbers can shift, so check the `sources` in both question files.
- The test can run on Cloudflare (a minute) or on Google's free Gemma endpoint, which is often busy. `--resume` keeps finished answers and asks only what crashed. When a run had to wait for the service, the summary leaves out the times.
- Cost per answer is worked out from token counts and Cloudflare's price list in `src/llm.js`. Check that price before quoting it.
- Workers AI and D1 both have free daily limits. `DAILY_QUESTIONS` keeps the agent inside them.
