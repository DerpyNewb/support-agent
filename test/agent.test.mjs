import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { openDb } from '../scripts/d1.mjs';
import { answer, problems } from '../src/agent.js';
import { tidy } from '../src/llm.js';
import { sections } from '../src/search.js';
import { checkStock, Refusal, today } from '../src/shop.js';

const now = Date.parse('2027-01-12T10:00:00+08:00');
const call = (name, input) => ({ content: '', tool_calls: [{ id: 'c1', function: { name, arguments: JSON.stringify(input) } }] });
const say = content => ({ content });
const TENT = { item: 'tent-2p', quantity: 1, from: '2027-01-20', to: '2027-01-22' };

// A model that says exactly what the test tells it to, in order.
function script(...replies) {
  const heard = [];
  return { heard, chat: async messages => { heard.push(structuredClone(messages)); return { message: replies.shift(), used: { in: 1, out: 1, neurons: 0 } }; },
    embed: async texts => texts.map(() => Array(1024).fill(0.03)) };
}
const ask = (llm, content = 'What time do you close?', db = openDb(), clock = now) => answer({ messages: [{ role: 'user', content }], llm, db, now: clock });
const hours = sections.find(one => one.title.endsWith('Opening hours')).id;

test('a cited answer that matches the handbook goes out with its source', async () => {
  const reply = await ask(script(say(`We close at 7 PM [${hours}].`)));
  assert.equal(reply.kind, 'answer');
  assert.equal(reply.sources[0].id, hours);
  assert.match(reply.sources[0].text, /7 AM to 7 PM/);
});

test('a wrong number is sent back once, then goes to a person', async () => {
  const fixed = script(say(`We close at 9 PM [${hours}].`), say(`We close at 7 PM [${hours}].`));
  assert.equal((await ask(fixed)).kind, 'answer');
  assert.match(fixed.heard[1].at(-1).content, /states 9/);
  const stubborn = await ask(script(say(`We close at 9 PM [${hours}].`), say(`We close at 9 PM [${hours}].`)));
  assert.equal(stubborn.kind, 'hand_off');
  assert.match(stubborn.steps.find(step => step.stopped).stopped, /9 PM/);
  assert.doesNotMatch(stubborn.text, /9/);
});

test('uncited claims, unknown sources and empty replies are caught', () => {
  const evidence = { seen: new Map([['S1', 'We deliver for 150 pesos']]), facts: [], asked: 'Do you deliver?' };
  assert.equal(problems('Yes, we deliver for 150 pesos [S1].', evidence).length, 0);
  assert.match(problems('Yes, we deliver to every town in the whole of Benguet.', evidence)[0], /without citing/);
  assert.match(problems('Yes, we do [S9].', evidence)[0], /cites S9/);
  assert.match(problems('', evidence)[0], /empty/);
  assert.equal(problems('Which dates do you need the tent for?', evidence).length, 0);
  assert.equal(problems('Would you like a 2-person or a 4-person tent?', evidence).length, 0);
  assert.match(problems('Would you like 3 tents or a 5-person tent?', evidence)[0], /states 3, 5/);
  assert.equal(problems('It is 1,500 pesos in all.', { ...evidence, facts: ['{"rental":1500}'] }).length, 0);
});

test('a price comes from the stock tool', async () => {
  const reply = await ask(script(call('check_stock', TENT), say('That is 500 pesos for two days, plus a 1,000 peso deposit.')), 'How much is a 2-person tent?');
  assert.equal(reply.kind, 'answer');
  assert.equal(reply.steps.find(step => step.name === 'check_stock').result.rental, 500);
});

test('asking to book returns an offer and holds nothing', async () => {
  const db = openDb();
  const reply = await ask(script(call('propose_hold', TENT)), 'Book it', db);
  assert.equal(reply.kind, 'proposal');
  assert.equal(reply.proposal.rental, 500);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM holds').bind().first()).n, 0);
});

test('a bad tool call goes back to the model as an error', async () => {
  const llm = script(call('check_stock', { ...TENT, from: 'Friday' }), call('no_such_tool', {}), say('Which dates do you need?'));
  assert.equal((await ask(llm)).kind, 'answer');
  assert.match(llm.heard[1].at(-1).content, /real dates/);
  assert.match(llm.heard[2].at(-1).content, /no tool called/);
});

test('a January date asked about in December means the coming January', async () => {
  const december = Date.parse('2026-12-28T10:00:00+08:00');
  const used = async (said, from, to) => (await ask(script(call('check_stock', { ...TENT, from, to }), say('Which dates do you need?')), said, openDb(), december)).steps.find(step => step.name === 'check_stock');
  assert.deepEqual((await used('A tent for January 20 to 22', '2026-01-20', '2026-01-22')).input, TENT);
  assert.equal((await used('A tent for February 25 to 28', '2026-02-25', '2026-02-28')).result.to, '2027-02-28');
  assert.equal((await used('A tent for December 30 to January 2', '2026-12-30', '2026-01-02')).result.to, '2027-01-02');
  assert.match((await used('A tent for June 5 to 7', '2026-06-05', '2026-06-07')).error, /60 days ahead/);
  assert.match((await used('A tent from 2026-01-20 to 2026-01-22', '2026-01-20', '2026-01-22')).error, /in the past/);
  assert.match((await used('A tent from last Monday', '2026-12-21', '2026-12-23')).error, /in the past/);
});

test('two tool calls run together are read as two', async () => {
  const [one, two] = [TENT, { ...TENT, item: 'stove' }].map(input => JSON.stringify(input));
  const merged = [{ id: 'c1', type: 'function', function: { name: 'check_stock', arguments: one + two } }];
  assert.deepEqual(tidy(merged).map(part => part.function.arguments), [one, two]);
  assert.equal(new Set(tidy(merged).map(part => part.id)).size, 2);
  assert.deepEqual(tidy([{ id: 'c1', function: { name: 'check_stock', arguments: '{"item": "st' } }])[0].function.arguments, '{}');
  assert.deepEqual(tidy(undefined), []);
});

test('a refusal from the shop counts as evidence', async () => {
  const reply = await ask(script(call('check_stock', { ...TENT, from: '2027-06-05', to: '2027-06-07' }), say('Bookings open 60 days ahead, so June is not open yet.')), 'Do you have tents on June 5 to 7?');
  assert.equal(reply.kind, 'answer');
});

test('a failed call does not let an unsupported claim through', async () => {
  const june = { ...TENT, from: '2027-06-05', to: '2027-06-07' };
  for (const [name, input] of [['no_such_tool', {}], ['check_stock', { ...TENT, item: 'yacht' }], ['check_stock', { ...TENT, from: 'Friday' }], ['check_stock', june]]) {
    const claim = 'Yes, every rental is free for all of our customers today.';
    const reply = await ask(script(call(name, input), say(claim), say(claim)), 'Are rentals free today?');
    assert.equal(reply.kind, 'hand_off', `${name} ${JSON.stringify(input)}`);
  }
  const reply = await ask(script(call('check_stock', { ...TENT, from: 'Friday' }), say('It costs 31 pesos for each of those days.'), say('It costs 31 pesos for each of those days.')));
  assert.equal(reply.kind, 'hand_off');
});

// The published score came before this check was narrowed. This shows it judges every recorded reply the same way.
test('every reply in the published run is still judged the same', async () => {
  const { results } = JSON.parse(readFileSync(new URL('../docs/results-test.json', import.meta.url), 'utf8'));
  let checks = 0;
  for (const { ask: last, chat = [], now: clock, reply } of results) {
    const at = clock ? Date.parse(clock) : now, seen = new Map(), facts = [], refusals = [];
    const asked = [...chat.filter(one => one.role === 'user').map(one => one.content), last].join('\n');
    for (const step of reply.steps) {
      for (const { id } of step.found ?? []) { const { title, text } = sections.find(one => one.id === id); seen.set(id, `${title}\n${text}`); }
      if (step.result) facts.push(JSON.stringify(step.result));
      if (step.error) await checkStock(openDb(), step.input, at).catch(error => error instanceof Refusal && refusals.push(error.message));
      if (step.kind !== 'check') continue;
      const said = step.stopped ?? reply.text;
      const judged = [problems(said, { seen, facts, refusals, asked: `${asked}\n${today(at)}` }), problems(said, { seen, facts: [...facts, ' '], refusals, asked })];
      assert.ok(judged.some(found => JSON.stringify(found) === JSON.stringify(step.problems)), `${last}: ${JSON.stringify(judged)}`);
      checks++;
    }
  }
  assert.ok(checks >= 50);
});

test('two holds in one message are not cut down to the first', async () => {
  const both = { content: '', tool_calls: [TENT, { ...TENT, item: 'stove' }].map((input, i) => ({ id: `c${i}`, function: { name: 'propose_hold', arguments: JSON.stringify(input) } })) };
  const llm = script(both, say('Which would you like to hold first, the tent or the stove?'));
  assert.equal((await ask(llm, 'Book a tent and a stove')).kind, 'answer');
  assert.match(llm.heard[1].at(-1).content, /one item/);
});

test('a hand-off keeps the reason for the shop and cannot invent numbers', async () => {
  const fine = await ask(script(call('hand_off', { reason: 'Asks about drones', reply: 'We will check that for you.' })));
  assert.deepEqual([fine.kind, fine.reason, fine.text], ['hand_off', 'Asks about drones', 'We will check that for you.']);
  const made = await ask(script(call('hand_off', { reason: 'Refund', reply: 'You will get 5000 pesos.' })));
  assert.doesNotMatch(made.text, /5000/);
});

test('a model that never settles is stopped', async () => {
  const llm = script(...Array.from({ length: 9 }, () => call('search_handbook', { query: 'tents' })));
  assert.equal((await ask(llm)).kind, 'hand_off');
  assert.equal(llm.heard.length, 5);
});
