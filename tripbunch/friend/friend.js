// A friend link: shows whose link it is and opens the app to follow them.
// The page only learns a name and an avatar; picks are shown in the app, to followers.
const SERVER = 'https://aafgiopttqghknwwldyn.supabase.co';
const KEY = 'sb_publishable_pOkgJ7tAn61Bpuz8FiWfqQ_ILYhuEZ2';
const app = document.getElementById('app');

/** Text always goes in as text, never as HTML: names are written by other people. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}
const puff = mood => el('img', { className: 'puff', src: `../puff-${mood}.png`, alt: '' });

function show(mood, title, text, ...extra) {
  app.replaceChildren(el('div', { className: 'center' }, puff(mood), el('h1', {}, title), el('p', {}, text), ...extra));
}

async function start() {
  const code = location.hash.slice(1).toLowerCase();
  if (!/^[0-9a-f]{48}$/.test(code)) {
    return show('sleepy', 'This link looks broken', 'Ask your friend to send their friend link again.');
  }
  show('happy', 'One moment…', '');
  try {
    const response = await fetch(`${SERVER}/rest/v1/rpc/peek_profile`, {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ friend: code }),
    });
    if (!response.ok) {
      return show('sleepy', 'This friend link no longer works', 'Your friend may have made a new one. Ask them to send it again.');
    }
    const friend = await response.json();
    show('excited', `${friend.emoji} ${friend.name}`,
      `${friend.name} uses Tripbunch. Follow them to see the places they recommend when you plan a trip.`,
      el('div', { className: 'stack' },
        el('a', { href: `tripbunch://friend#${code}`, className: 'button main' }, `Follow ${friend.name} in the app`)),
      el('p', { className: 'foot' }, 'Tripbunch is an iPhone app in testing. Ask your friend for an invite if you don’t have it yet.'));
  } catch {
    show('sleepy', 'Couldn’t reach Tripbunch', 'Check your connection and reload the page.');
  }
}

start();
window.addEventListener('hashchange', start);
