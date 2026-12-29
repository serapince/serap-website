// The same rules as TripbunchCore in the iPhone app (SquadSync.swift, Voting.swift, Expenses.swift).
// A trip is a set of small records; the newest change to each one wins.

const APPLE_EPOCH = 978307200; // the app counts seconds from 1 January 2001
export const now = () => Date.now() / 1000 - APPLE_EPOCH;
export const newID = () => crypto.randomUUID().toUpperCase();

export const wins = (a, b) => a.modified_at !== b.modified_at ? a.modified_at > b.modified_at : a.device > b.device;
const same = (a, b) => a.modified_at === b.modified_at && a.device === b.device;

export function emptyStore() {
  return { device: newID(), me: null, seq: 0, records: {}, pending: [] };
}

export function put(store, kind, id, value) {
  write(store, `${kind}_${id}`, kind, JSON.stringify(value), false);
}

export function remove(store, kind, id) {
  const known = store.records[`${kind}_${id}`];
  if (known) write(store, known.key, kind, known.payload, true);
}

function write(store, key, kind, payload, is_deleted) {
  const known = store.records[key];
  // A phone with a slow clock must still be able to change what it just saw.
  const modified_at = known ? Math.max(now(), known.modified_at + 0.001) : now();
  store.records[key] = { key, kind, payload, modified_at, device: store.device, is_deleted };
  if (!store.pending.includes(key)) store.pending.push(key);
}

export function merge(store, incoming) {
  for (const record of incoming) {
    const mine = store.records[record.key];
    if (mine && !same(mine, record) && !wins(record, mine)) continue;
    store.records[record.key] = record;
    store.pending = store.pending.filter(key => key !== record.key);
  }
}

export function markSent(store, sent) {
  const done = new Set(sent.filter(r => store.records[r.key] && same(store.records[r.key], r)).map(r => r.key));
  store.pending = store.pending.filter(key => !done.has(key));
}

/** One exchange: download, merge, upload. `call(name, body)` asks the server. */
export async function syncRound(store, invite, call) {
  for (let more = true; more;) {
    const page = await call('pull_trip', { invite, since: store.seq });
    merge(store, page.records);
    store.seq = page.seq;
    more = page.more;
  }
  const outgoing = store.pending.map(key => store.records[key]);
  for (let i = 0; i < outgoing.length; i += 200) {
    const batch = outgoing.slice(i, i + 200);
    const answer = await call('push_trip', { invite, records: batch });
    const sent = new Set(answer.sent);
    markSent(store, batch.filter(r => sent.has(r.key)));
    merge(store, answer.newer);
  }
}

/** The trip as the records describe it, or null until the trip itself has arrived. */
export function readTrip(store) {
  const all = kind => Object.values(store.records).filter(r => r.kind === kind && !r.is_deleted)
    .flatMap(r => { try { return [JSON.parse(r.payload)]; } catch { return []; } });
  const meta = all('trip')[0];
  if (!meta) return null;
  const by = (...keys) => (a, b) => {
    for (const k of keys) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
    return 0;
  };
  return { ...meta, members: all('member').sort(by('joinedAt', 'id')), cards: all('card').sort(by('addedAt', 'id')),
    votes: all('vote'), rankings: all('rank'), expenses: all('expense').sort(by('date', 'id')), payments: all('payment').sort(by('id')) };
}

// Voting

const POINTS = { yes: 1, superLike: 2, dontMind: 0.5, no: 0 };
export const voteWeight = (member, card) => member?.role === 'foodHunter' && card.category === 'food' ? 2 : 1;
// Where to sleep comes first, then what to do, then where to eat (the app's CardCategory.deckOrder).
const DECK_ORDER = { stay: 0, activity: 1, food: 2, date: 3 };
export const deck = (trip, me) => {
  const voted = new Set(trip.votes.filter(v => v.member === me).map(v => v.cardID));
  return trip.cards.map((card, i) => ({ card, i })).filter(({ card }) => !voted.has(card.id))
    .sort((a, b) => (DECK_ORDER[a.card.category] ?? 9) - (DECK_ORDER[b.card.category] ?? 9) || a.i - b.i)
    .map(({ card }) => card);
};

const voterCount = trip => trip.members.filter(m => !m.isGuest).length;

/** Cards most of the squad swiped on with at least one yes, best swipe score first. */
function candidates(trip, category) {
  const voters = voterCount(trip);
  return trip.cards.filter(c => c.category === category).map(card => {
    const cast = trip.votes.filter(v => v.cardID === card.id);
    return { card, cast: cast.length, loves: cast.filter(v => v.vote === 'superLike').length,
      yes: cast.filter(v => v.vote === 'yes' || v.vote === 'superLike').length,
      score: cast.reduce((sum, v) => sum + (POINTS[v.vote] ?? 0) * v.weight, 0) };
  }).filter(r => r.cast * 2 > voters && r.yes > 0)
    .sort((a, b) => b.score - a.score || b.loves - a.loves || a.card.addedAt - b.card.addedAt || (a.card.id < b.card.id ? -1 : 1));
}

export const MAX_FINALISTS = 5;

/** When two or more cards were liked by at least half of their voters, the squad ranks them. Null otherwise. */
export function finalRound(trip, category) {
  const finalists = candidates(trip, category).filter(r => r.yes * 2 >= r.cast).slice(0, MAX_FINALISTS);
  if (finalists.length < 2) return null;
  const ids = new Set(finalists.map(r => r.card.id));
  const counted = trip.rankings.filter(r => r.category === category && Array.isArray(r.order) && r.order.some(id => ids.has(id)));
  const points = new Map(), firsts = new Map();
  for (const ranking of counted) {
    const order = ranking.order.filter(id => ids.has(id));
    order.forEach((id, i) => points.set(id, (points.get(id) ?? 0) + finalists.length - i));
    if (order.length) firsts.set(order[0], (firsts.get(order[0]) ?? 0) + 1);
  }
  const places = finalists.map((result, i) => ({ result, i, points: points.get(result.card.id) ?? 0, firsts: firsts.get(result.card.id) ?? 0 }))
    .sort((a, b) => b.points - a.points || b.firsts - a.firsts || a.i - b.i);
  const rankedBy = counted.map(r => r.member);
  return { category, places, rankedBy, decided: rankedBy.length * 2 > voterCount(trip) };
}

export function match(trip, category) {
  const round = finalRound(trip, category);
  if (round) return round.decided ? round.places[0].result : null;
  return candidates(trip, category)[0] ?? null;
}

export const ranking = (trip, member, category) => trip.rankings.find(r => r.member === member && r.category === category);

/** Saves or replaces a member's order (the app's VotingBoard.rank). */
export function rank(store, trip, member, category, order) {
  const known = new Set(trip.cards.filter(c => c.category === category).map(c => c.id));
  const clean = [...new Set(order)].filter(id => known.has(id));
  const id = `${member}_${category}`;
  if (!clean.length) return remove(store, 'rank', id);
  put(store, 'rank', id, { member, category, order: clean, rankedAt: now() });
}

// Costs, in cents

export function parseAmount(text) {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return cents > 0 ? cents : null;
}

export function shares(expense) {
  const people = [...new Set(expense.participants)], total = expense.amount.minorUnits;
  const base = Math.trunc(total / people.length), rest = total - base * people.length;
  return people.map((id, i) => [id, base + (i < rest ? 1 : 0)]);
}

export function balances(trip) {
  const result = new Map(trip.members.map(m => [m.id, 0]));
  const add = (id, cents) => result.set(id, (result.get(id) ?? 0) + cents);
  for (const e of trip.expenses) {
    add(e.paidBy, e.amount.minorUnits);
    for (const [id, cents] of shares(e)) add(id, -cents);
  }
  for (const p of trip.payments) { add(p.from, p.amount.minorUnits); add(p.to, -p.amount.minorUnits); }
  return result;
}

/** Payments that clear every balance: exact pairs first, then the biggest debt to the biggest credit. */
export function settleUp(trip) {
  const rows = [...balances(trip)], order = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  let owed = rows.filter(r => r[1] > 0), owes = rows.filter(r => r[1] < 0).map(([id, c]) => [id, -c]);
  const result = [];
  for (const debtor of [...owes].sort(order)) {
    const creditor = owed.find(c => c[1] === debtor[1]);
    if (!creditor) continue;
    result.push({ from: debtor[0], to: creditor[0], cents: debtor[1] });
    owed = owed.filter(c => c !== creditor);
    owes = owes.filter(d => d !== debtor);
  }
  while (owed.length && owes.length) {
    owed.sort(order); owes.sort(order);
    const cents = Math.min(owed[0][1], owes[0][1]);
    result.push({ from: owes[0][0], to: owed[0][0], cents });
    owed[0][1] -= cents; owes[0][1] -= cents;
    owed = owed.filter(c => c[1]); owes = owes.filter(d => d[1]);
  }
  return result;
}

/** The number in the id counts payments between the same two people, so a debt marked paid on two phones counts once. */
export function markPaid(store, trip, { from, to, cents }) {
  const id = `${from}_${to}_${trip.payments.filter(p => p.from === from && p.to === to).length + 1}`;
  put(store, 'payment', id, { id, from, to, amount: { minorUnits: cents, currency: trip.currency } });
}
