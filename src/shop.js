import catalog from './catalog.json' with { type: 'json' };

export { catalog };
export const HOLD_MINUTES = 30;
const MAX_ITEMS = 9, MAX_DAYS = 30, MAX_HOLDS = 2, DAYS_AHEAD = 60;
const DAY = 86400000;

// A shop rule that turns a request down. Unlike a garbled call, it is something the customer may be told.
export class Refusal extends Error {}
export const today = now => new Date(now + 8 * 3600000).toISOString().slice(0, 10);

// Asked in December about January, the model writes this year. Unless the customer typed that year, they mean the next one.
export function comingDate(date, said, now) {
  if (typeof date !== 'string' || !(date < today(now)) || said.includes(date.slice(0, 4))) return date;
  const next = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
  return next <= today(now + (DAYS_AHEAD + MAX_DAYS) * DAY) ? next : date;
}

// Everything the model or a visitor sends goes through here before it touches the stock.
export function readRequest({ item, quantity, from, to } = {}, now) {
  const found = catalog.find(one => one.id === item);
  if (!found) throw new Error(`Unknown item. Use one of: ${catalog.map(one => one.id).join(', ')}`);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('quantity must be a whole number of 1 or more');
  if (quantity > MAX_ITEMS) throw new Refusal('a person at the shop sets up bookings of 10 items or more');
  const days = [from, to].map(value => Date.parse(`${value}T00:00:00Z`));
  // Date.parse turns 30 February into 2 March, so the date has to read back the same.
  if (days.some((day, i) => Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== [from, to][i])) throw new Error('from and to must be real dates like 2027-01-31');
  if (from < today(now)) throw new Refusal(`from is in the past; today is ${today(now)}`);
  if (days[1] <= days[0]) throw new Error('to must be after from');
  if (days[0] - Date.parse(today(now)) > DAYS_AHEAD * DAY) throw new Refusal(`bookings open ${DAYS_AHEAD} days ahead`);
  if (days[1] - days[0] > MAX_DAYS * DAY) throw new Refusal(`a person at the shop sets up rentals longer than ${MAX_DAYS} days`);
  return { item: found, quantity, from, to, days: (days[1] - days[0]) / DAY };
}

export function price({ item, quantity, days }) {
  const full = Math.min(days, 3), half = Math.max(days - 3, 0);
  return { rental: quantity * item.per_day * (full + half / 2), deposit: quantity * item.deposit };
}

const TAKEN = 'SELECT COALESCE(SUM(quantity), 0) AS taken FROM holds WHERE item = ? AND expires_at > ? AND from_date < ? AND to_date > ?';
const MINE = 'SELECT COUNT(*) AS mine FROM holds WHERE visitor = ? AND expires_at > ?';

export async function checkStock(db, input, now) {
  const request = readRequest(input, now);
  const { taken } = await db.prepare(TAKEN).bind(request.item.id, now, request.to, request.from).first();
  const free = request.item.total - taken;
  return { item: request.item.id, name: request.item.name, quantity: request.quantity, from: request.from, to: request.to, days: request.days,
    free, enough: free >= request.quantity, price_per_day: request.item.per_day, ...price(request) };
}

// The stock and the visitor's other holds are checked inside the INSERT, so two requests at once cannot both take the last tent.
export async function placeHold(db, input, now, visitor = '') {
  const request = readRequest(input, now);
  const code = crypto.randomUUID().slice(0, 6).toUpperCase();
  const until = now + HOLD_MINUTES * 60000;
  await db.prepare('DELETE FROM holds WHERE expires_at <= ?').bind(now).run();
  const { meta } = await db.prepare(`INSERT INTO holds (code, item, quantity, from_date, to_date, expires_at, visitor)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE (${TAKEN}) + ? <= ? AND (${MINE}) < ?`)
    .bind(code, request.item.id, request.quantity, request.from, request.to, until, visitor,
      request.item.id, now, request.to, request.from, request.quantity, request.item.total, visitor, now, MAX_HOLDS).run();
  if (meta.changes === 1) return { held: true, code, until };
  const { mine } = await db.prepare(MINE).bind(visitor, now).first();
  return { held: false, reason: mine >= MAX_HOLDS ? 'limit' : 'taken' };
}
