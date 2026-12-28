import { answer } from './agent.js';
import { connect } from './llm.js';
import { mcp } from './mcp.js';
import { placeHold, today } from './shop.js';

const MAX_MESSAGES = 12, MAX_TEXT = 600;

export function readMessages(body) {
  const messages = body?.messages;
  const fine = Array.isArray(messages) && messages.length >= 1 && messages.length <= MAX_MESSAGES && messages.at(-1).role === 'user' &&
    messages.every(one => ['user', 'assistant'].includes(one?.role) && typeof one.content === 'string' && one.content.trim() && one.content.length <= (one.role === 'user' ? MAX_TEXT : 2000));
  if (!fine) throw new Error(`Send 1 to ${MAX_MESSAGES} messages, the last one from the user, each up to ${MAX_TEXT} characters`);
  return messages.map(({ role, content }) => ({ role, content }));
}

// Counts first and answers second, so a burst of visitors cannot run past the free allowance.
async function takeTurn(env, now, kind, limit) {
  const { used } = await env.DB.prepare(`INSERT INTO usage (day, kind, used) VALUES (?, ?, 1)
    ON CONFLICT (day, kind) DO UPDATE SET used = used + 1 RETURNING used`).bind(new Date(now).toISOString().slice(0, 10), kind).first();
  return used <= Number(limit);
}

// One home or phone gets a whole IPv6 /64, so its first four groups stand for the visitor.
export function network(address) {
  if (!address.includes(':')) return address;
  const [head, tail] = address.split('::').map(part => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.slice(0, 4).join(':');
}

// Three bytes of the hash: enough to count one visitor's holds, too few to work the address back out.
async function shortName(address) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
  return [...new Uint8Array(hash).slice(0, 3)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const now = Date.now(), path = new URL(request.url).pathname;
    const origin = request.headers.get('Origin');
    const allowed = !origin || env.ALLOWED_ORIGINS.split(' ').includes(origin);
    const cors = origin && allowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    const send = (status, body) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
    if (!allowed) return send(403, { error: 'This page may not use this service' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
    if (path === '/health' && request.method === 'GET') return send(200, { ok: true, model: env.CHAT_MODEL, today: today(now) });

    const address = network(request.headers.get('CF-Connecting-IP') ?? 'local');
    const { success } = await env.LIMITER.limit({ key: address });
    if (!success) return send(429, { error: 'busy' });
    if (path === '/mcp') return mcp(request, { llm: connect(env), db: env.DB, now, maySearch: () => takeTurn(env, now, 'mcp', env.DAILY_SEARCHES) });
    if (request.method !== 'POST') return send(404, { error: 'Not found' });
    let body;
    try { body = await request.json(); } catch { return send(400, { error: 'Send JSON' }); }
    try {
      if (path === '/hold') return send(200, await placeHold(env.DB, body, now, await shortName(address)));
      if (path !== '/chat') return send(404, { error: 'Not found' });
      body = readMessages(body);
    } catch (error) {
      return send(400, { error: error.message });
    }
    if (!await takeTurn(env, now, 'chat', env.DAILY_QUESTIONS)) return send(429, { error: 'daily' });
    try {
      return send(200, await answer({ messages: body, llm: connect(env), db: env.DB, now }));
    } catch (error) {
      console.error(error);
      return send(502, { error: 'model' });
    }
  },
};
