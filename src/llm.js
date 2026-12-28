// Neurons per million tokens, from developers.cloudflare.com/workers-ai/platform/pricing (28 Dec 2026). 1,000 neurons cost US$0.011.
const GEMMA = { in: 9091, out: 27273 };
// The test run may reach the same open model through another host; its tokens are still priced at Cloudflare's rate.
const NEURONS = { '@cf/google/gemma-4-26b-a4b-it': GEMMA, 'gemma-4-26b-a4b-it': GEMMA };
const EMBED = '@cf/baai/bge-m3';

export function connect(env) {
  const model = env.CHAT_MODEL;
  const post = async (path, body) => {
    const response = await fetch(env.LLM_BASE_URL + path, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(env.LLM_API_KEY && { Authorization: `Bearer ${env.LLM_API_KEY}` }) } });
    if (!response.ok) throw new Error(`The model service answered ${response.status}`);
    return response.json();
  };
  const run = env.AI ? body => env.AI.run(model, { ...body, chat_template_kwargs: { enable_thinking: false } })
    : body => post('/chat/completions', { ...body, model, reasoning_effort: 'none' });

  return {
    model,
    async chat(messages, tools) {
      const data = await run({ messages, tools, temperature: 0, max_completion_tokens: 500 });
      const message = data.choices[0].message;
      const used = { in: data.usage?.prompt_tokens ?? 0, out: data.usage?.completion_tokens ?? 0 };
      const rate = NEURONS[model];
      return { message, used: { ...used, neurons: rate ? (used.in * rate.in + used.out * rate.out) / 1e6 : null } };
    },
    async embed(texts) {
      if (env.AI) return (await env.AI.run(EMBED, { text: texts })).data;
      return (await post('/embeddings', { model: env.EMBED_MODEL ?? 'bge-m3', input: texts })).data.map(one => one.embedding);
    },
  };
}
