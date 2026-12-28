import index from './index.json' with { type: 'json' };

const SKIP = new Set('a an and are as at be but by can do for from have how i if in is it me my not of on or our so that the they this to we what when where will with you your'.split(' '));
const words = text => (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => !SKIP.has(word)).map(word => word.length > 3 ? word.replace(/(?<!s)s$/, '') : word);

const docs = index.sections.map(section => words(`${section.title} ${section.title} ${section.text}`));
const average = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length;

// BM25 with the usual k1 = 1.2 and b = 0.75.
export function byWords(query) {
  return words(query).reduce((scores, word) => {
    const holding = docs.filter(doc => doc.includes(word)).length;
    const weight = Math.log(1 + (docs.length - holding + 0.5) / (holding + 0.5));
    return scores.map((score, i) => {
      const count = docs[i].filter(other => other === word).length;
      return score + weight * count * 2.2 / (count + 1.2 * (0.25 + 0.75 * docs[i].length / average));
    });
  }, docs.map(() => 0));
}

export function byMeaning(vector) {
  const length = Math.hypot(...vector);
  return index.sections.map(section => section.vector.reduce((sum, value, i) => sum + value * vector[i], 0) / length);
}

const ranks = scores => {
  const order = scores.map((score, i) => [score, i]).sort((a, b) => b[0] - a[0]);
  return order.reduce((places, [score, i], place) => { places[i] = score > 0 ? 1 / (60 + place) : 0; return places; }, []);
};

// Adds up each section's place in both lists (reciprocal rank fusion), so neither kind of score has to be rescaled.
export function search(query, vector, limit = 4) {
  const [a, b] = [ranks(byWords(query)), ranks(byMeaning(vector))];
  return index.sections.map((section, i) => ({ id: section.id, title: section.title, text: section.text, score: a[i] + b[i] }))
    .sort((x, y) => y.score - x.score).slice(0, limit);
}

export const sections = index.sections.map(({ id, title, text }) => ({ id, title, text }));
