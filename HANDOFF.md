# Handoff

Last updated: 28 December 2026.

**State:** live since 28 December 2026 at https://support-agent.derpynewb.workers.dev and the demo page talks to it. The published score is from the model on Cloudflare.

**Known fault:** `src/agent.js` doesn't add a stock tool error to the evidence, so a true reply such as "bookings open 60 days ahead" gets stopped. It was left alone because the published score belongs to the code as it is. When fixing it, add a question to `evals/dev.jsonl`, and write new test questions before publishing a new score.

**After changing the agent:** run `node --test`, deploy with `npx wrangler deploy --env=""`, and ask the page one question, one booking with Confirm, and one thing the handbook doesn't cover.

**Good to know**

- Fix problems against `evals/dev.jsonl` only. Once `evals/test.jsonl` has been used to improve the agent, its score means nothing, so write new test questions if that happens.
- After changing anything in `policies/`, run `node scripts/build-index.mjs`. Section numbers can shift, so check the `sources` in both question files.
- The test can run on Cloudflare (a minute) or on Google's free Gemma endpoint, which is often busy. `--resume` keeps finished answers and asks only what crashed. When a run had to wait for the service, the summary leaves out the times.
- Cost per answer is worked out from token counts and Cloudflare's price list in `src/llm.js`. Check that price before quoting it.
- Workers AI and D1 both have free daily limits. `DAILY_QUESTIONS` keeps the agent inside them.
