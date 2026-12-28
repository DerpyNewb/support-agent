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
async function takeTurn(env, now) {
  const { questions } = await env.DB.prepare(`INSERT INTO usage (day, questions) VALUES (?, 1)
    ON CONFLICT (day) DO UPDATE SET questions = questions + 1 RETURNING questions`).bind(new Date(now).toISOString().slice(0, 10)).first();
  return questions <= Number(env.DAILY_QUESTIONS);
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

    const { success } = await env.LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
    if (!success) return send(429, { error: 'busy' });
    if (path === '/mcp') return mcp(request, { llm: connect(env), db: env.DB, now });
    if (request.method !== 'POST') return send(404, { error: 'Not found' });
    let body;
    try { body = await request.json(); } catch { return send(400, { error: 'Send JSON' }); }
    try {
      if (path === '/hold') return send(200, await placeHold(env.DB, body, now));
      if (path !== '/chat') return send(404, { error: 'Not found' });
      body = readMessages(body);
    } catch (error) {
      return send(400, { error: error.message });
    }
    if (!await takeTurn(env, now)) return send(429, { error: 'daily' });
    try {
      return send(200, await answer({ messages: body, llm: connect(env), db: env.DB, now }));
    } catch (error) {
      console.error(error);
      return send(502, { error: 'model' });
    }
  },
};
