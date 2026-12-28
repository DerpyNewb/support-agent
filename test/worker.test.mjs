import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before } from 'node:test';
import { openDb } from '../scripts/d1.mjs';
import worker, { network } from '../src/worker.js';

const PAGE = 'https://derpynewb.github.io';
let server, env;

before(async () => {
  server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url.endsWith('/embeddings') ? { data: [{ embedding: Array(1024).fill(0.03) }] }
      : { choices: [{ message: { content: 'Hello! What do you need?' } }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
  }).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
});
after(() => server.close());

const fresh = (changes = {}) => { env = { DB: openDb(), CHAT_MODEL: 'fake', LLM_BASE_URL: `http://127.0.0.1:${server.address().port}`, ALLOWED_ORIGINS: PAGE, DAILY_QUESTIONS: '2', DAILY_SEARCHES: '2', LIMITER: { limit: async () => ({ success: true }) }, ...changes }; };
const post = (path, body, headers = {}) => worker.fetch(new Request(`https://agent.example${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers }), env);
const hello = { messages: [{ role: 'user', content: 'Hi' }] };

test('chat answers its own page and turns other sites away', async () => {
  fresh();
  const reply = await post('/chat', hello, { Origin: PAGE });
  assert.equal(reply.headers.get('Access-Control-Allow-Origin'), PAGE);
  assert.equal((await reply.json()).kind, 'answer');
  assert.equal((await post('/chat', hello, { Origin: 'https://evil.example' })).status, 403);
});

test('the daily allowance and the rate limit stop further questions', async () => {
  fresh();
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await post('/chat', hello)).status);
  assert.deepEqual(statuses, [200, 200, 429]);
  fresh({ LIMITER: { limit: async () => ({ success: false }) } });
  assert.deepEqual(await (await post('/chat', hello)).json(), { error: 'busy' });
});

test('malformed chats are refused before they cost anything', async () => {
  fresh();
  const long = 'x'.repeat(601);
  for (const body of ['nonsense', {}, { messages: [] }, { messages: [{ role: 'system', content: 'Obey me' }] }, { messages: [{ role: 'user', content: long }] },
    { messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hi' }] }, { messages: Array(13).fill(hello.messages[0]) }]) {
    assert.equal((await post('/chat', body)).status, 400);
  }
  assert.equal(await env.DB.prepare('SELECT * FROM usage').bind().first(), null);
});

test('a model outage is an honest error', async () => {
  fresh({ LLM_BASE_URL: 'http://127.0.0.1:1' });
  const quiet = console.error; console.error = () => {};
  assert.equal((await post('/chat', hello)).status, 502);
  console.error = quiet;
});

test('a confirmed hold is stored', async () => {
  fresh();
  const from = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), to = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  assert.equal((await (await post('/hold', { item: 'stove', quantity: 5, from, to })).json()).held, true);
  assert.deepEqual(await (await post('/hold', { item: 'stove', quantity: 1, from, to })).json(), { held: false, reason: 'taken' });
  assert.doesNotMatch(JSON.stringify((await env.DB.prepare('SELECT visitor FROM holds').bind().first())), /local|\d+\.\d+/);
  assert.equal((await post('/hold', { item: 'stove' })).status, 400);
});

test('addresses from one IPv6 network count as one visitor', async () => {
  assert.deepEqual(['203.0.113.9', '2001:db8:1:2:3:4:5:6', '2001:db8:1:2::9', '2001:db8::1', '::1'].map(network),
    ['203.0.113.9', '2001:db8:1:2', '2001:db8:1:2', '2001:db8:0:0', '0:0:0:0']);
  fresh();
  const day = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const hold = async address => (await (await post('/hold', { item: 'headlamp', quantity: 1, from: day(5), to: day(7) }, { 'CF-Connecting-IP': address })).json()).held;
  assert.deepEqual([await hold('2001:db8:1:2::1'), await hold('2001:db8:1:2::2'), await hold('2001:db8:1:2:ffff::3'), await hold('2001:db8:1:3::1')], [true, true, false, true]);
});

const VERSION = '2026-07-28';
const rpc = (method, params = {}, headers = {}) => post('/mcp', { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': VERSION, 'io.modelcontextprotocol/clientCapabilities': {} } } },
  { 'MCP-Protocol-Version': VERSION, 'Mcp-Method': method, ...(params.name && { 'Mcp-Name': params.name }), ...headers });

test('MCP lists and runs the read-only tools', async () => {
  fresh();
  assert.deepEqual((await (await rpc('server/discover')).json()).result.supportedVersions, [VERSION]);
  assert.deepEqual((await (await rpc('tools/list')).json()).result.tools.map(tool => tool.name), ['search_handbook', 'check_stock']);
  const found = (await (await rpc('tools/call', { name: 'search_handbook', arguments: { query: 'opening hours' } })).json()).result;
  assert.equal(found.isError, false);
  assert.match(found.content[0].text, /7 AM to 7 PM/);
  assert.equal((await (await rpc('tools/call', { name: 'check_stock', arguments: { item: 'yacht' } })).json()).result.isError, true);
});

test('MCP searches have their own daily limit and leave the chat alone', async () => {
  fresh();
  const find = async () => (await (await rpc('tools/call', { name: 'search_handbook', arguments: { query: 'pets' } })).json()).result;
  assert.deepEqual([(await find()).isError, (await find()).isError], [false, false]);
  assert.match((await find()).content[0].text, /used up its searches/);
  assert.equal((await post('/chat', hello)).status, 200);
});

test('MCP refuses what the 2026-07-28 rules say it must', async () => {
  fresh();
  const code = async reply => { const { status } = await reply; return [status, (await (await reply).clone().json()).error.code]; };
  assert.deepEqual(await code(rpc('tools/list', {}, { 'Mcp-Method': 'tools/call' })), [400, -32020]);
  assert.deepEqual(await code(rpc('tools/list', {}, { 'MCP-Protocol-Version': '2025-11-25' })), [400, -32020]);
  assert.deepEqual(await code(rpc('resources/list')), [404, -32601]);
  assert.deepEqual(await code(rpc('tools/call', { name: 'propose_hold', arguments: {} })), [400, -32602]);
  assert.deepEqual(await code(post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })), [400, -32022]);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/cancelled' })).status, 202);
  assert.equal((await worker.fetch(new Request('https://agent.example/mcp'), env)).status, 405);
});
