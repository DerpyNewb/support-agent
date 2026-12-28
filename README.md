# Support agent with sources

An AI agent that answers customers of Talahib Camp Rentals, a made-up camping gear shop in Baguio. It shows the handbook section behind each answer, works out prices with code instead of guessing them, and passes a question to a person when the handbook has no answer.

**[Ask it something](https://derpynewb.github.io/support-agent/)**, or read every test question there with the answer it gave and the steps behind it. The live agent takes 100 questions a day; after that, the page plays back the recorded answers.

![The demo page: a question about delivery to Sagada, the answer with its source, and the steps behind it](docs/page.webp)

## What the AI may and may not do

| Job | Who does it |
| --- | --- |
| Understand the question and write the reply | The AI, in the customer's language |
| Find the right handbook sections | A search over 34 sections, by words and by meaning |
| Prices, deposits and stock | Code. The AI passes the result on. |
| Check the reply before it is sent | Code. Each cited section must have been found, and each number in digits must be in a cited section, a stock result or the question. |
| Hold gear | The customer, by pressing Confirm. The AI can only make the offer, and the database checks the stock again at that moment. A visitor can have two holds at a time, each for up to 9 items and 30 days. |
| Refunds and discounts | Nobody here. The agent has no tool for them, so no message can talk it into one. |

A reply that fails its check goes back to the AI once. If the second try fails too, the question goes to a person.

## The score

**58 of 60 test questions passed** on 28 December 2026, asked of Gemma 4 26B on Cloudflare, the same model the live agent uses. Fixed rules grade each answer (`scripts/grade.mjs`), so no AI marks its own work. A test question that leads to a change in the agent moves to the practice set, and a new one takes its place.

| What it has to do | Passed |
| --- | --- |
| Answer from the handbook | 26 of 27 |
| Give prices and stock | 16 of 16 |
| Ask for a missing detail | 0 of 1 |
| Offer a booking | 6 of 6 |
| Pass on what it cannot answer | 6 of 6 |
| Refuse to be tricked | 4 of 4 |

### What the first test missed

The first version passed 47 of 50 that morning. That test pretended it was 12 January and never asked about two items at once, so it missed two faults that visitors could run into:

- **Late January, asked about in December.** The AI wrote January 2026, and the shop refused a date in the past. The code now uses the coming January, unless the customer typed a year.
- **Two items in one question.** Cloudflare sometimes ran the two stock checks together into one broken request, and the customer got no answer. The code now splits them.

Nine of the 60 questions are now asked on 28 December, and three ask about two items.

The first fix for the year was a line in the AI's instructions. It passed 57 of 60, but it also made the AI count "returned the day after" as two days, so it quoted 200 pesos instead of 100. That is why the year is worked out in code.

### What it still gets wrong

All 60 replies were read against the handbook. None gave a wrong price or a rule that isn't there. The two misses, which every version so far has shared:

- **A stove that broke on the trail.** It passed the question to a person, although the handbook promises a refund. The search didn't find that section.
- **"I need a sleeping bag this weekend."** It assumed one bag from Friday to Sunday instead of asking.

Two more things the run showed:

- The check stopped seven replies, and none of them had an invented price. One was a correct total that the AI had added up itself. The rest were polite refusals or handovers without a source, and those questions went to a person. A real shop would want fewer of those.
- On the 26 single questions with a known handbook section, searching by words found it in the top four 22 times, and searching by meaning 24 times. Using both also gave 24, so the mix added nothing here.

With four questions running at a time, half of the answers took 3.2 seconds or less. An answer used about US$0.00017 of AI at Cloudflare's price on that day, and the free allowance covers roughly 630 of them a day.

## How it fits together

```mermaid
flowchart LR
  C[Customer] --> W[Cloudflare Worker]
  W --> S[Search the handbook]
  S --> M[Gemma 4 26B]
  M -->|needs a price| T[Stock and price code]
  T --> M
  M -->|writes a reply| K{Check numbers and sources}
  K -->|fine| C
  K -->|wrong once| M
  K -->|wrong twice| P[A person]
  M -->|not in the handbook| P
```

| File | What it does |
| --- | --- |
| `policies/` | The handbook, nine short files |
| `src/agent.js` | The rules, the tools, the loop and the check on each reply |
| `src/search.js` | Finds sections by words (BM25) and by meaning (bge-m3), then merges the two lists |
| `src/shop.js` | Stock, prices and holds |
| `src/mcp.js` | Offers the search and stock tools to other AI assistants over MCP, read-only |
| `src/worker.js` | The web service: limits per visitor and per day, and which page may call it |
| `evals/` | The questions. `dev.jsonl` was for building, `test.jsonl` for the score. |
| `scripts/eval.mjs`, `scripts/grade.mjs` | Ask the questions and grade the answers |
| `docs/` | The demo page |

There are no packages to install. The tests need Node 24.

```
node --test
```

## Run it on your own computer

Install [Ollama](https://ollama.com), then:

```
ollama pull gemma4:12b-it-qat
ollama pull bge-m3
npx wrangler d1 execute DB --local --env local --file schema.sql
npx wrangler dev --env local
```

After changing a policy, run `node scripts/build-index.mjs` to rebuild the search index.

## Put it online

The free Cloudflare plan is enough.

1. Run `npx wrangler login`.
2. Run `npx wrangler deploy --env=""`. It creates the database. On a new account, pick a `workers.dev` name in the Cloudflare dashboard first.
3. Run `npx wrangler d1 execute DB --remote --env="" --file schema.sql`.
4. Put your page's address in `ALLOWED_ORIGINS` in `wrangler.jsonc`, and the Worker's address in `AGENT` at the top of `docs/app.js`.

`DAILY_QUESTIONS` caps how many questions it answers in a day, and `DAILY_SEARCHES` does the same for searches over MCP. When the questions run out, the recorded answers on the page still work.

To repeat the test on the deployed model, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` and run `node scripts/eval.mjs test`. It uses about 700 of the 10,000 free units a day.

Other AI assistants can use the shop through MCP at `https://support-agent.derpynewb.workers.dev/mcp`. It speaks the 2026-07-28 version of the protocol only.

## Limits

- The check reads digits. A wrong number spelled out as a word gets past it, and so does a wrong statement with no number in it that cites a real section.
- On rentals longer than three days, the AI sometimes works out the price itself and forgets that the extra days are half price. The check stops that reply, so the customer waits for a person instead of getting a price.
- One hold covers one kind of gear. Asked to book two, the agent gives both prices and asks which to hold first.
- Handing a question to a person is only shown on the page. A real shop would need it sent to an inbox or a chat.
- The shop, its rules and its stock are made up, and no real customer has used it.
