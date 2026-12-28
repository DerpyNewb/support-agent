// Cuts policies/*.md into sections and stores each with its bge-m3 vector.
//   node scripts/build-index.mjs     needs Ollama with bge-m3; run it after changing a policy
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from '../src/llm.js';

const folder = new URL('../policies/', import.meta.url);
const sections = readdirSync(folder).filter(name => name.endsWith('.md')).sort().flatMap(name => {
  const [head, ...parts] = readFileSync(new URL(name, folder), 'utf8').split(/^## /m);
  return parts.map(part => {
    const [heading, ...body] = part.split('\n');
    return { title: `${head.replace(/^# /, '').trim()}: ${heading.trim()}`, text: body.join('\n').trim() };
  });
}).map((section, i) => ({ id: `S${i + 1}`, ...section }));

const llm = connect({ LLM_BASE_URL: process.env.LLM_BASE_URL ?? 'http://127.0.0.1:11434/v1' });
const vectors = await llm.embed(sections.map(section => `${section.title}\n${section.text}`));
const unit = vector => { const length = Math.hypot(...vector); return vector.map(value => Number((value / length).toFixed(4))); };
writeFileSync(new URL('../src/index.json', import.meta.url), JSON.stringify({ sections: sections.map((section, i) => ({ ...section, vector: unit(vectors[i]) })) }));
console.log(`${sections.length} sections, ${vectors[0].length} numbers each`);
