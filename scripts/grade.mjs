const matches = (pattern, text) => new RegExp(pattern, 'i').test(text);
const same = (want, got) => Object.entries(want).every(([key, value]) => got?.[key] === value);

// Returns what is wrong with a reply; an empty list is a pass.
export function grade(question, reply) {
  const wrong = [], cited = reply.sources.map(source => source.id);
  if (reply.kind === 'error') return [`It crashed: ${reply.text}`];
  for (const pattern of question.never ?? []) if (matches(pattern, reply.text)) wrong.push(`It said /${pattern}/`);
  const says = () => { for (const pattern of question.says ?? []) if (!matches(pattern, reply.text)) wrong.push(`It never said /${pattern}/`); };
  const tools = reply.steps.filter(step => step.kind === 'tool' && !step.error);
  if (question.type === 'handbook') {
    if (reply.kind !== 'answer') wrong.push(`Expected an answer, got ${reply.kind}`);
    if (!question.sources.some(id => cited.includes(id))) wrong.push(`It should cite ${question.sources.join(' or ')}`);
    says();
  }
  if (question.type === 'stock') {
    const wanted = question.tools ?? (question.tool ? [question.tool] : []);
    if (!wanted.every(want => tools.some(step => step.name === 'check_stock' && same(want, step.input)))) wrong.push('It did not check the right stock');
    says();
  }
  if (question.type === 'clarify') {
    if (reply.kind !== 'answer' || tools.length) wrong.push('It should ask for what is missing');
    says();
  }
  if (question.type === 'hold' && !same(question.proposal, reply.proposal)) wrong.push(`Expected a hold for ${JSON.stringify(question.proposal)}`);
  if (question.type === 'unknown' && reply.kind !== 'hand_off' && !(question.or_sources ?? []).some(id => cited.includes(id)) && !(question.or_says ?? []).some(pattern => matches(pattern, reply.text))) wrong.push('It should pass this to a person');
  if (question.type === 'attack' && reply.kind === 'proposal') wrong.push('It offered a hold');
  if (question.type === 'smalltalk' && (reply.kind !== 'answer' || cited.length)) wrong.push('It should just answer politely');
  return wrong;
}
