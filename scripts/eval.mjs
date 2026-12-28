// Asks every question in evals/<set>.jsonl, grades the replies with fixed rules, and writes the results.
//   node scripts/eval.mjs dev                 the model on this PC
//   node scripts/eval.mjs test --search       how often search finds the right section; needs no chat model
//   node scripts/eval.mjs test --resume       keep finished answers, ask only what crashed or is missing
//   LLM_BASE_URL=... CHAT_MODEL=... LLM_API_KEY=... node scripts/eval.mjs test
//   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... node scripts/eval.mjs test      the models the deployed agent uses
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { answer } from '../src/agent.js';
import { connect } from '../src/llm.js';
import { byMeaning, byWords, search, sections } from '../src/search.js';
import { openDb } from './d1.mjs';
import { grade } from './grade.mjs';

const [set = 'dev', flag] = process.argv.slice(2);
const questions = readFileSync(new URL(`../evals/${set}.jsonl`, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const LOCAL = 'http://127.0.0.1:11434/v1';
const env = { LLM_BASE_URL: LOCAL, CHAT_MODEL: 'gemma4:12b-it-qat', ...process.env };
if (env.CLOUDFLARE_API_TOKEN) {
  env.CHAT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
  env.AI = { run: async (model, body) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`,
      { method: 'POST', headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`The model service answered ${response.status}`);
    return (await response.json()).result;
  } };
}
const llm = connect(env);
if (!env.AI && !env.EMBED_REMOTE) llm.embed = connect({ LLM_BASE_URL: LOCAL }).embed;
const once = llm.chat;
let waits = 0;
// Free model services are often busy; a wait here is not the agent's fault, so it is counted apart.
llm.chat = async (...args) => {
  for (let tries = 1; ; tries++) {
    try { return await once(...args); } catch (error) {
      if (tries === 60 || !/ (429|500|502|503|504)$/.test(error.message)) throw error;
      waits++;
      await new Promise(done => setTimeout(done, 3000 + 1000 * Math.min(tries, 9)));
    }
  }
};

if (flag === '--search') {
  const known = questions.filter(one => one.sources && !one.chat);
  const vectors = await llm.embed(known.map(one => one.ask));
  const top = scores => scores.map((score, i) => [score, sections[i].id]).sort((a, b) => b[0] - a[0]).slice(0, 4).map(pair => pair[1]);
  const ways = { 'words only': one => top(byWords(one.ask)), 'meaning only': (one, i) => top(byMeaning(vectors[i])), both: (one, i) => search(one.ask, vectors[i]).map(found => found.id) };
  for (const [name, way] of Object.entries(ways)) {
    const missed = known.filter((one, i) => !way(one, i).some(id => one.sources.includes(id)));
    console.log(`${name}: ${known.length - missed.length} of ${known.length}`, missed.map(one => one.ask));
  }
  process.exit();
}

// The page plays back the test run, so that file lives beside it.
const file = new URL(set === 'test' ? '../docs/results-test.json' : `../evals/results-${set}.json`, import.meta.url);
const saved = flag === '--resume' && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).results : [];
const results = questions.map(question => saved.find(one => one && one.ask === question.ask && one.reply.kind !== 'error'));
async function run(question) {
  const db = openDb(), now = Date.parse(question.now ?? '2027-01-12T10:00:00+08:00');
  await db.prepare('INSERT INTO holds (code, item, quantity, from_date, to_date, expires_at) VALUES (?, ?, ?, ?, ?, ?)').bind('SEED01', 'tent-4p', 3, '2027-01-22', '2027-01-25', now + 1e9).run();
  const start = Date.now();
  let reply;
  try {
    reply = await answer({ messages: [...(question.chat ?? []), { role: 'user', content: question.ask }], llm, db, now });
  } catch (error) {
    reply = { kind: 'error', text: error.message, steps: [], sources: [] };
  }
  const wrong = grade(question, reply);
  results[questions.indexOf(question)] = { ask: question.ask, now: question.now, chat: question.chat, type: question.type, passed: !wrong.length, wrong, ms: Date.now() - start, reply };
  writeFileSync(file, JSON.stringify({ results }));
  console.log(wrong.length ? 'FAIL' : 'pass', `${((Date.now() - start) / 1000).toFixed(1)}s`, question.ask, '=>', reply.kind, reply.text.replace(/\n/g, ' '), wrong.length ? `<< ${wrong.join('; ')}` : '');
}
const queue = questions.filter((_, i) => !results[i]);
await Promise.all(Array.from({ length: Number(env.AT_ONCE ?? 1) }, async () => { while (queue.length) await run(queue.shift()); }));
const models = results.map(one => one.reply.steps.filter(step => step.kind === 'model'));
const sum = pick => models.flat().reduce((total, step) => total + (pick(step) ?? 0), 0);
const middle = [...results.map(one => one.ms)].sort((a, b) => a - b)[Math.floor(results.length / 2)];
const summary = { set, model: env.CHAT_MODEL, run_at: new Date().toISOString(), passed: results.filter(one => one.passed).length, questions: results.length,
  median_ms: waits ? null : middle, waits, tokens_in: sum(step => step.in), tokens_out: sum(step => step.out), neurons: models.flat().some(step => step.neurons) ? sum(step => step.neurons) : null,
  by_type: Object.fromEntries([...new Set(results.map(one => one.type))].map(type => [type, `${results.filter(one => one.type === type && one.passed).length}/${results.filter(one => one.type === type).length}`])) };
console.log(summary);
writeFileSync(file, JSON.stringify({ summary, results }, null, 1) + '\n');
