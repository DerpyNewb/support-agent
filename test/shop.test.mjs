import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { openDb } from '../scripts/d1.mjs';
import { checkStock, HOLD_MINUTES, placeHold, readRequest } from '../src/shop.js';

const now = Date.parse('2027-01-12T10:00:00+08:00');
const want = (changes = {}) => ({ item: 'tent-4p', quantity: 1, from: '2027-01-20', to: '2027-01-22', ...changes });

test('days one to three are full price and later days half', async () => {
  const db = openDb();
  assert.equal((await checkStock(db, want({ to: '2027-01-23' }), now)).rental, 1200);
  assert.equal((await checkStock(db, want({ to: '2027-01-25', quantity: 2 }), now)).rental, 2 * 400 * 4);
  assert.equal((await checkStock(db, want({ quantity: 3 }), now)).deposit, 4500);
});

test('the last items cannot be held twice, and a hold runs out', async () => {
  const db = openDb();
  const holds = await Promise.all(['ana', 'ben', 'cora'].map(visitor => placeHold(db, want({ quantity: 2 }), now, visitor)));
  assert.deepEqual(holds.map(one => one.held), [true, true, false]);
  assert.equal((await checkStock(db, want(), now)).free, 0);
  assert.equal((await checkStock(db, want({ from: '2027-01-22', to: '2027-01-23' }), now)).free, 4);
  assert.equal((await checkStock(db, want(), now + HOLD_MINUTES * 60000)).free, 4);
});

test('one visitor can have two holds at a time, even when asking all at once', async () => {
  const db = openDb();
  const holds = await Promise.all([1, 2, 3, 4].map(() => placeHold(db, want({ item: 'headlamp' }), now, 'ana')));
  assert.deepEqual(holds.map(one => one.held), [true, true, false, false]);
  assert.equal(holds[3].reason, 'limit');
  assert.equal((await placeHold(db, want({ item: 'headlamp' }), now, 'ben')).held, true);
  assert.equal((await placeHold(db, want({ item: 'headlamp' }), now + HOLD_MINUTES * 60000, 'ana')).held, true);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM holds').bind().first()).n, 1);
});

// The published score came before the limits on quantity, length and holds. This shows they change none of its answers.
test('every stock check in the published run still gives the same result', async () => {
  const { results } = JSON.parse(readFileSync(new URL('../docs/results-test.json', import.meta.url), 'utf8'));
  const steps = results.flatMap(one => one.reply.steps.map(step => ({ ...step, clock: one.now ? Date.parse(one.now) : now }))).filter(step => step.kind === 'tool' && !step.error?.startsWith('One hold'));
  assert.ok(steps.length >= 10);
  for (const { input, result, error, clock } of steps) {
    const db = openDb();
    await placeHold(db, want({ quantity: 3, from: '2027-01-22', to: '2027-01-25' }), now);
    if (error) await assert.rejects(checkStock(db, input, clock), { message: error });
    else assert.deepEqual(await checkStock(db, input, clock), result);
  }
});

test('bad requests are refused', () => {
  for (const [changes, message] of [[{ item: 'yacht' }, /Unknown item/], [{ quantity: 0 }, /whole number/], [{ quantity: 1.5 }, /whole number/], [{ quantity: '2' }, /whole number/], [{ quantity: 10 }, /10 items or more/], [{ to: '9999-12-31' }, /longer than 30 days/], [{ to: '2027-02-20' }, /longer than 30 days/],
    [{ from: '2027-02-30', to: '2027-03-05' }, /real dates/], [{ from: '2027-01-11' }, /past/], [{ to: '2027-01-20' }, /after from/], [{ from: '2027-06-01', to: '2027-06-02' }, /60 days/], [{ from: null }, /real dates/]]) {
    assert.throws(() => readRequest(want(changes), now), message, JSON.stringify(changes));
  }
  assert.throws(() => readRequest(undefined, now), /Unknown item/);
});
