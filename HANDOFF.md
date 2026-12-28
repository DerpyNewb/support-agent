# Handoff

Last updated: 28 December 2026.

**State:** the agent, its MCP endpoint, the tests and the demo page work on this computer. The Worker has run under `wrangler dev` with a real local database. It has not been deployed, so the page plays back the recorded test answers.

**Known fault:** `src/agent.js` doesn't add a stock tool error to the evidence, so a true reply such as "bookings open 60 days ahead" gets stopped. It was left alone because the published score belongs to the code as it is. When fixing it, add a question to `evals/dev.jsonl`, and write new test questions before publishing a new score.

**Next**

1. `npx wrangler login`, then the steps under "Put it online" in the README.
2. Run the 50 test questions against the deployed model. Cloudflare may run Gemma differently from Google, which hosted it for the recorded run, so the score can change.
3. Set `AGENT` in `docs/app.js` and try the page on the live agent once: a question, a hold with Confirm, and a question it should pass on.

**Good to know**

- Fix problems against `evals/dev.jsonl` only. Once `evals/test.jsonl` has been used to improve the agent, its score means nothing, so write new test questions if that happens.
- After changing anything in `policies/`, run `node scripts/build-index.mjs`. Section numbers can shift, so check the `sources` in both question files.
- The recorded run used Google's free Gemma endpoint, which is often busy. `--resume` keeps finished answers and asks only what crashed. Times from it mean nothing, so the summary leaves them out.
- Cost per answer is worked out from token counts and Cloudflare's price list in `src/llm.js`. Check that price before quoting it.
- Workers AI and D1 both have free daily limits. `DAILY_QUESTIONS` keeps the agent inside them.
