// The shop's two read-only tools over MCP 2026-07-28 Streamable HTTP, so another assistant can use them.
// Holds are left out: they need a person to press Confirm.
import { TOOLS } from './agent.js';
import { search } from './search.js';
import { checkStock } from './shop.js';

const VERSION = '2026-07-28';
const PUBLIC = ['search_handbook', 'check_stock'];
const META = { _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'talahib-camp-rentals', version: '1.0.0' } } };
const CACHE = { ttlMs: 3600000, cacheScope: 'public' };

export async function mcp(request, { llm, db, now, maySearch }) {
  const reply = (status, body) => Response.json({ jsonrpc: '2.0', ...body }, { status });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  let body;
  try { body = await request.json(); } catch { return reply(400, { error: { code: -32700, message: 'Parse error' } }); }
  if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string') return reply(400, { error: { code: -32600, message: 'Invalid request' } });
  const { id, method, params = {} } = body;
  if (id === undefined) return new Response(null, { status: 202 });
  const fail = (status, code, message, data) => reply(status, { id, error: { code, message, ...(data && { data }) } });

  const asked = params._meta?.['io.modelcontextprotocol/protocolVersion'];
  if (method === 'initialize') return fail(400, -32022, `Unsupported protocol version. This server speaks ${VERSION}.`, { supported: [VERSION], requested: params.protocolVersion });
  const headers = { 'MCP-Protocol-Version': asked, 'Mcp-Method': method, ...(method === 'tools/call' && { 'Mcp-Name': params.name }) };
  for (const [name, expected] of Object.entries(headers)) {
    if (!expected || request.headers.get(name) !== expected) return fail(400, -32020, `Header mismatch: ${name} must be present and match the body`);
  }
  if (asked !== VERSION) return fail(400, -32022, 'Unsupported protocol version', { supported: [VERSION], requested: asked });

  if (method === 'server/discover') return reply(200, { id, result: { resultType: 'complete', supportedVersions: [VERSION], capabilities: { tools: {} }, ...META, ...CACHE,
    instructions: 'Rules, stock and prices of a made-up camping gear rental shop in Baguio City.' } });
  if (method === 'tools/list') return reply(200, { id, result: { resultType: 'complete', ...CACHE,
    tools: PUBLIC.map(name => ({ name, description: TOOLS[name].description, inputSchema: TOOLS[name].parameters, annotations: { readOnlyHint: true } })) } });
  if (method !== 'tools/call') return fail(404, -32601, 'Method not found');
  if (!PUBLIC.includes(params.name)) return fail(400, -32602, `Unknown tool: ${params.name}`);

  const result = (text, isError = false) => reply(200, { id, result: { resultType: 'complete', content: [{ type: 'text', text }], isError } });
  const input = params.arguments ?? {};
  if (params.name === 'check_stock') {
    try { return result(JSON.stringify(await checkStock(db, input, now))); } catch (error) { return result(error.message, true); }
  }
  if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 500) return result('query must be text of at most 500 characters', true);
  if (!await maySearch()) return result('The shop has used up its searches for today. Try again tomorrow.', true);
  return result(search(input.query, (await llm.embed([input.query]))[0]).map(one => `${one.title}\n${one.text}`).join('\n\n'));
}
