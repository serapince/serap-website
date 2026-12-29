import * as sync from './sync.js';

// The project's address and publishable key. The key is meant to be public: the database only answers
// to the code in an invite link. Never put the secret (service) key here.
const SERVER = 'https://aafgiopttqghknwwldyn.supabase.co';
const KEY = 'sb_publishable_pOkgJ7tAn61Bpuz8FiWfqQ_ILYhuEZ2';

const AVATARS = ['🐢', '🦊', '🍋', '🌊', '🎒', '🐙', '🌸', '🌻'];
const CATEGORIES = { stay: 'Stay', activity: 'Things to do', food: 'Food', date: 'Dates' };
const app = document.getElementById('app');
let invite, store, tab = 'vote', problem = '', syncing = false, lastVote = null, lastView = '';

/** Builds an element. Text always goes in as text, never as HTML: names and cards are written by other people. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return node;
}
const puff = mood => el('img', { className: 'puff', src: `puff-${mood}.png`, alt: '' });
const money = (cents, trip) => `${(Math.abs(cents) / 100).toFixed(2)} ${trip.currency}`;

// Server

class Gone extends Error {}

async function call(name, body) {
  const response = await fetch(`${SERVER}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (response.ok) return response.status === 204 ? null : response.json();
  const problem = await response.json().catch(() => ({}));
  throw problem.message === 'trip_gone' ? new Gone() : new Error(`Server said ${response.status}`);
}

const storageKey = () => `tripbunch-${invite}`;
function save() {
  try { localStorage.setItem(storageKey(), JSON.stringify(store)); } catch { /* private mode: works until the tab closes */ }
}

async function refresh() {
  if (syncing || !invite) return;
  syncing = true;
  try {
    await sync.syncRound(store, invite, call);
    problem = '';
    save();
  } catch (error) {
    if (error instanceof Gone) {
      localStorage.removeItem(storageKey());
      invite = null;
      return showMessage('sleepy', 'This invite is no longer active', 'The person who shared the trip stopped sharing it. Ask them for a new link.');
    }
    problem = store.me ? 'Not up to date. Your changes are saved and will be sent later.' : 'Couldn’t reach the trip. Trying again…';
  } finally {
    syncing = false;
  }
  render(true);
}

/** Saves a change here at once, then sends it. */
function change(body) {
  body(sync.readTrip(store));
  save();
  render();
  refresh();
}

// Screens

function show(...nodes) { app.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); }

function showMessage(mood, title, text) {
  lastView = '';
  show(el('div', { className: 'center' }, puff(mood), el('h1', {}, title), el('p', {}, text)));
}

/** `quietly` is for news from the squad: it waits while someone is filling in a form. */
function render(quietly = false) {
  if (!invite) return;
  const trip = sync.readTrip(store);
  if (!trip) return showMessage(problem ? 'sleepy' : 'happy', problem ? 'One moment' : 'Opening your trip…', problem);
  const me = trip.members.find(m => m.id === store.me);
  // Redraw only when something changed, so a refresh doesn't steal the focus.
  const view = JSON.stringify([tab, problem, store.me, trip]);
  if (view === lastView) return;
  if (quietly && app.querySelector('form')) return;
  lastView = view;
  if (!me) return showJoin(trip);
  const body = { vote: voteTab, costs: costsTab, squad: squadTab }[tab](trip, me);
  show(
    el('header', {}, el('div', {}, el('h1', {}, trip.name), el('p', {}, tripDates(trip))), puff('happy')),
    el('nav', { 'aria-label': 'Sections' }, Object.entries({ vote: 'Vote', costs: 'Costs', squad: 'Squad' }).map(([id, title]) =>
      el('button', { type: 'button', ariaCurrent: tab === id ? 'page' : null, onclick: () => { tab = id; render(); } }, title))),
    problem && el('div', { className: 'notice', role: 'status' }, problem),
    body);
}

function tripDates(trip) {
  const day = seconds => new Date((seconds + 978307200) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${trip.destination}, ${day(trip.startDate)} to ${day(trip.endDate)}`;
}

function avatarPicker(selected) {
  return el('div', { className: 'chips', role: 'radiogroup', 'aria-label': 'Avatar' }, AVATARS.map(emoji =>
    el('label', { className: 'chip' }, el('input', { type: 'radio', name: 'emoji', value: emoji, checked: emoji === selected }), el('span', {}, emoji))));
}

function showJoin(trip) {
  const guests = trip.members.filter(m => m.isGuest);
  const name = el('input', { name: 'name', autocomplete: 'given-name', maxLength: 40, required: true });
  const who = guests.length > 0 && el('select', { name: 'guest', onchange: () => {
    const guest = guests.find(g => g.id === who.value);
    if (guest) name.value = guest.name;
  } }, el('option', { value: '' }, 'No, I’m new'), guests.map(g => el('option', { value: g.id }, `${g.emoji} ${g.name}`)));
  const form = el('form', { onsubmit: event => {
    event.preventDefault();
    const myName = name.value.trim(), emoji = new FormData(form).get('emoji') ?? AVATARS[0];
    if (!myName) return name.focus();
    document.activeElement?.blur();
    change(current => {
      const guest = who && current.members.find(m => m.id === who.value && m.isGuest);
      store.me = guest ? guest.id : sync.newID();
      sync.put(store, 'member', store.me, guest ? { ...guest, name: myName, emoji, isGuest: false }
        : { id: store.me, name: myName, emoji, joinedAt: sync.now(), isGuest: false });
    });
  } },
    who && el('label', { className: 'field' }, 'Is one of these you?', who),
    el('label', { className: 'field' }, 'Your name', name),
    avatarPicker(AVATARS[1]),
    el('div', { className: 'stack' }, el('button', { className: 'main' }, 'Join the trip')));
  show(puff('excited'), el('h1', {}, `You’re invited to ${trip.name}`),
    el('p', {}, `${trip.members.map(m => m.name).join(', ')} ${trip.members.length === 1 ? 'is' : 'are'} already in. No account needed.`),
    form, openInApp());
}

function openInApp() {
  if (!/iPhone/.test(navigator.userAgent)) return null;
  return el('p', { className: 'foot' }, el('a', { href: `tripbunch://join#${invite}` }, 'Open in the Tripbunch app'));
}

const PLURAL = { stay: 'stays', activity: 'things to do', food: 'food spots', date: 'dates' };
const PICKS_ONE = new Set(['stay', 'date']);
const safeURL = text => /^https:\/\//i.test(text ?? '') ? text : null;
const host = link => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return 'Link'; } };

/** The card's photo, or its category colour when there is none or it doesn't load. */
function cardArt(card, credit = true) {
  const art = el('div', { className: `art ${card.category}` });
  const src = safeURL(card.image?.url);
  if (src) {
    const img = el('img', { src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => img.remove() });
    art.append(img);
    if (credit && card.image.credit) {
      const source = safeURL(card.image.source);
      art.append(source ? el('a', { className: 'credit', href: source, target: '_blank', rel: 'noopener noreferrer' }, `Photo: ${card.image.credit}`)
        : el('span', { className: 'credit' }, `Photo: ${card.image.credit}`));
    }
  }
  return art;
}

function cardView(trip, card, me) {
  const by = card.suggestedBy === 'bunchy' ? null : trip.members.find(m => m.id === card.suggestedBy);
  const who = card.suggestedBy === 'bunchy' ? 'Bunchy' : by?.id === me.id ? 'You' : by?.name ?? 'Someone';
  const swiped = trip.votes.filter(v => v.cardID === card.id).length, voters = trip.members.filter(m => !m.isGuest).length;
  const link = safeURL(card.link) ?? (/^http:\/\//i.test(card.link ?? '') ? card.link : null);
  return el('article', { className: 'card' },
    cardArt(card), el('span', { className: 'tag' }, CATEGORIES[card.category] ?? 'Idea'),
    el('div', { className: 'body' },
      el('div', { className: 'big' }, card.title),
      card.note && el('p', { className: 'note' }, card.note),
      (card.area || card.price || link) && el('div', { className: 'facts' },
        card.area && el('span', {}, `📍 ${card.area}`), card.price && el('span', {}, `💶 ${card.price}`),
        link && el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, `🔗 ${host(link)}`)),
      el('div', { className: 'by' }, el('span', {}, card.suggestedBy === 'bunchy' ? '☁️ Bunchy’s local pick' : `${by?.emoji ?? '☁️'} ${who} suggested`), voters > 1 && el('span', {}, `${swiped} of ${voters} swiped`))));
}

function voteTab(trip, me) {
  const card = sync.deck(trip, me.id)[0];
  const cast = vote => {
    if (!card) return;
    lastVote = `${me.id}_${card.id}`;
    change(() => sync.put(store, 'vote', lastVote, { member: me.id, cardID: card.id, vote, weight: sync.voteWeight(me, card) }));
  };
  const undo = () => { const id = lastVote; lastVote = null; change(() => sync.remove(store, 'vote', id)); };
  const rounds = Object.keys(CATEGORIES).map(id => sync.finalRound(trip, id)).filter(Boolean);
  const matches = Object.keys(CATEGORIES).filter(id => !rounds.some(r => r.category === id)).map(id => sync.match(trip, id)).filter(Boolean);
  const voteButton = (className, vote, label) => el('button', { className, disabled: !card, onclick: () => cast(vote) }, label);
  return el('section', {},
    // The card area keeps one size, so the buttons under it never move.
    el('div', { className: 'deck' }, card ? swipeable(cardView(trip, card, me), cast)
      : el('div', { className: 'card empty' }, puff('happy'), el('div', { className: 'big' }, 'You’ve voted on everything'), el('p', {}, 'Suggest something and it joins everyone’s deck.'))),
    el('div', { className: 'votes' },
      voteButton('no', 'no', 'No'), voteButton('yes', 'yes', 'Yes'),
      voteButton('', 'dontMind', 'I don’t mind'), voteButton('love', 'superLike', 'Love it')),
    el('button', { className: 'link', disabled: !lastVote, onclick: undo }, 'Undo last vote'),
    rounds.length > 0 && [el('h2', {}, 'Final round'), rounds.map(round => finalRoundView(trip, me, round))],
    matches.length > 0 && [el('h2', {}, 'The squad agrees'), matches.map(m => matchRow(m, `${m.yes} yes`))],
    suggestForm(me));
}

function matchRow(result, detail, medal = '') {
  return el('div', { className: 'row' }, el('div', { className: 'thumb' }, cardArt(result.card, false)),
    el('div', { style: 'flex:1' }, `${medal}${result.card.title}`, el('small', {}, detail)),
    safeURL(result.card.link) && el('a', { href: result.card.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open'));
}

/** Several liked cards: rank them by tapping in order. Most of the squad ranking decides it. */
function finalRoundView(trip, me, round) {
  const mine = sync.ranking(trip, me.id, round.category);
  const voters = trip.members.filter(m => !m.isGuest).length;
  const redo = mine && round.places.some(p => !mine.order.includes(p.result.card.id));
  const picksOne = PICKS_ONE.has(round.category);
  const ranker = foldedForm(redo ? 'A new one made it. Rank again' : mine ? 'Change my order' : 'Rank them', close => {
    const ids = round.places.map(p => p.result.card.id);
    let order = (mine?.order ?? []).filter(id => ids.includes(id));
    const list = el('div', { className: 'rank' });
    const draw = () => list.replaceChildren(...round.places.map(({ result }) => {
      const at = order.indexOf(result.card.id);
      return el('button', { type: 'button', className: at >= 0 ? 'on' : '', ariaPressed: String(at >= 0), onclick: () => {
        if (at >= 0) order.splice(at, 1);
        else {
          order.push(result.card.id);
          const left = ids.filter(id => !order.includes(id));
          if (left.length === 1) order.push(left[0]);
        }
        draw();
      } }, el('b', {}, at >= 0 ? String(at + 1) : ''), el('div', { className: 'thumb' }, cardArt(result.card, false)), el('span', {}, result.card.title));
    }));
    draw();
    return el('form', { onsubmit: event => {
      event.preventDefault();
      if (!order.length) return;
      close();
      change(current => sync.rank(store, current, me.id, round.category, order));
    } }, el('p', {}, picksOne ? 'Tap your favourite first.' : 'Tap them in the order you’d do them.'), list,
      el('div', { className: 'stack' }, el('button', { className: 'main' }, 'Save my order'), el('button', { type: 'button', className: 'link', onclick: close }, 'Cancel')));
  });
  if (round.decided) {
    const top = round.places.slice(0, picksOne ? 1 : 3);
    return el('div', {}, top.map((p, i) => matchRow(p.result, `${p.points} points from ${round.rankedBy.length} rankings`, picksOne ? '🏆 ' : ['🥇 ', '🥈 ', '🥉 '][i])),
      (!mine || redo) && ranker);
  }
  return el('div', { className: 'final' },
    el('b', {}, `The squad liked ${round.places.length} ${PLURAL[round.category]}. ${picksOne ? 'Which one should it be?' : 'Which first, if there’s no time for all?'}`),
    el('p', {}, `${round.rankedBy.length} of ${voters} ranked. It’s picked once most of you have.`), ranker);
}

/** Drag right for yes, left for no. The buttons do the same. */
function swipeable(card, cast) {
  let start = null;
  card.addEventListener('pointerdown', event => {
    if (event.target.closest('a')) return;
    start = event.clientX; card.classList.add('drag'); card.setPointerCapture(event.pointerId);
  });
  card.addEventListener('pointermove', event => {
    if (start !== null) card.style.transform = `translateX(${event.clientX - start}px) rotate(${(event.clientX - start) / 25}deg)`;
  });
  const end = event => {
    if (start === null) return;
    const moved = event.type === 'pointerup' ? event.clientX - start : 0;
    start = null; card.classList.remove('drag'); card.style.transform = '';
    if (Math.abs(moved) > 90) cast(moved > 0 ? 'yes' : 'no');
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
  return card;
}

/** A form behind a button. */
function foldedForm(label, build) {
  const slot = el('div', { className: 'stack' });
  const close = () => { document.activeElement?.blur(); slot.replaceChildren(button); };
  const button = el('button', { type: 'button', onclick: () => {
    const form = build(close);
    slot.replaceChildren(form);
    form.querySelector('input')?.focus();
  } }, label);
  slot.append(button);
  return slot;
}

function suggestForm(me) {
  return foldedForm('Suggest something', close => {
    const title = el('input', { maxLength: 80, required: true });
    const category = el('select', {}, Object.entries(CATEGORIES).map(([id, name]) => el('option', { value: id }, name)));
    category.value = 'activity';
    const area = el('input', { maxLength: 60, placeholder: 'Like Alfama, or 20 min by train' });
    const price = el('input', { maxLength: 40, placeholder: 'Like €90 a night, or Free' });
    return el('form', { onsubmit: event => {
      event.preventDefault();
      const text = title.value.trim();
      if (!text) return;
      close();
      const id = sync.newID();
      const card = { id, title: text, note: '', category: category.value, suggestedBy: me.id, addedAt: sync.now() };
      if (area.value.trim()) card.area = area.value.trim();
      if (price.value.trim()) card.price = price.value.trim();
      change(() => sync.put(store, 'card', id, card));
    } }, el('label', { className: 'field' }, 'What’s the idea?', title), el('label', { className: 'field' }, 'Kind', category),
      el('label', { className: 'field' }, 'Where (optional)', area), el('label', { className: 'field' }, 'Price (optional)', price),
      el('div', { className: 'stack' }, el('button', { className: 'main' }, 'Add to the deck'), el('button', { type: 'button', className: 'link', onclick: close }, 'Cancel')));
  });
}

function costsTab(trip, me) {
  const name = id => id === me.id ? 'You' : trip.members.find(m => m.id === id)?.name ?? 'Someone';
  const mine = sync.balances(trip).get(me.id) ?? 0;
  const plan = sync.settleUp(trip);
  return el('section', {},
    el('div', { className: 'big' }, mine === 0 ? 'You’re all square' : mine > 0 ? `You’re owed ${money(mine, trip)}` : `You owe ${money(mine, trip)}`),
    el('p', {}, 'Tripbunch keeps track. It never moves money.'),
    costForm(trip, me),
    trip.expenses.length > 0 && [el('h2', {}, 'Costs'), [...trip.expenses].reverse().map(e => el('div', { className: 'row' },
      el('div', {}, e.title, el('small', {}, `${name(e.paidBy)} paid, ${e.participants.length === 1 ? `for ${name(e.participants[0])}` : `split ${e.participants.length} ways`}`)),
      el('b', {}, money(e.amount.minorUnits, trip)),
      e.paidBy === me.id && el('button', { className: 'link danger', ariaLabel: `Delete ${e.title}`, onclick: event => {
        if (event.target.dataset.sure) change(() => sync.remove(store, 'expense', e.id));
        else { event.target.dataset.sure = 1; event.target.textContent = 'Sure?'; }
      } }, 'Delete')))],
    plan.length > 0 && [el('h2', {}, 'To settle up'), plan.map(p => el('div', { className: 'row' },
      el('div', {}, `${name(p.from)} → ${p.to === me.id ? 'you' : name(p.to)}`), el('b', {}, money(p.cents, trip)),
      (p.from === me.id || p.to === me.id) && el('button', { className: 'link', onclick: () => change(current => sync.markPaid(store, current, p)) }, 'Mark paid')))]);
}

function costForm(trip, me) {
  return foldedForm('Add a cost', close => {
    const title = el('input', { maxLength: 80, required: true });
    const amount = el('input', { inputMode: 'decimal', required: true, oninput: () => amount.setCustomValidity('') });
    const payer = el('select', {}, trip.members.map(m => el('option', { value: m.id }, m.id === me.id ? 'You' : m.name)));
    payer.value = me.id;
    const people = trip.members.map(m => el('input', { type: 'checkbox', value: m.id, checked: true }));
    return el('form', { onsubmit: event => {
      event.preventDefault();
      const cents = sync.parseAmount(amount.value), participants = people.filter(p => p.checked).map(p => p.value);
      if (!cents) { amount.setCustomValidity('Enter an amount such as 12.50'); return amount.reportValidity(); }
      if (!title.value.trim() || !participants.length) return;
      const id = sync.newID(), cost = { id, title: title.value.trim(), amount: { minorUnits: cents, currency: trip.currency }, paidBy: payer.value, participants, date: sync.now() };
      close();
      change(() => sync.put(store, 'expense', id, cost));
    } }, el('label', { className: 'field' }, 'What was it?', title), el('label', { className: 'field' }, `Amount (${trip.currency})`, amount),
      el('label', { className: 'field' }, 'Who paid?', payer),
      el('fieldset', { style: 'border:0;padding:0;margin-top:16px' }, el('legend', { style: 'font-weight:600;padding:0' }, 'Split between'),
        el('div', { className: 'chips' }, people.map((box, i) => el('label', { className: 'chip' }, box, el('span', {}, `${trip.members[i].emoji} ${trip.members[i].name}`))))),
      el('div', { className: 'stack' }, el('button', { className: 'main' }, 'Add cost'), el('button', { type: 'button', className: 'link', onclick: close }, 'Cancel')));
  });
}

function squadTab(trip, me) {
  return el('section', { style: 'display:flex;flex-direction:column;flex:1' }, trip.members.map(m => el('div', { className: 'row' },
    el('div', {}, `${m.emoji} ${m.name}${m.id === me.id ? ' (you)' : ''}`),
    el('small', { style: 'color:var(--muted)' }, m.id === trip.hostID ? 'Host' : m.isGuest ? 'Guest' : ''))),
    el('p', { className: 'foot' }, 'This browser remembers you. Open the same link here to come back.'));
}

// Start

function start() {
  const code = location.hash.slice(1).toLowerCase();
  if (!/^[0-9a-f]{48}$/.test(code)) {
    return showMessage('happy', 'Tripbunch', 'Open the invite link a friend sent you to join their trip.');
  }
  if (!SERVER) return showMessage('sleepy', 'Almost ready', 'Joining from the browser opens soon.');
  invite = code; lastView = ''; tab = 'vote'; lastVote = null;
  try { store = JSON.parse(localStorage.getItem(storageKey())); } catch { store = null; }
  store ??= sync.emptyStore();
  render();
  refresh();
}

window.addEventListener('hashchange', start);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 8000);
start();
