const $ = (id) => document.getElementById(id);
const cards = [...document.querySelectorAll('.storyCard')];
const key = 'agent-here.today.seen';
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) return new Set(saved.slice(-150));
  } catch {}
  return new Set();
}
let read = load(),
  tab = 'all';
function render() {
  let visible = 0,
    fresh = 0;
  for (const btn of document.querySelectorAll('[data-tab]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.tab === tab));
  for (const card of cards) {
    const seen = read.has(card.dataset.token);
    card.hidden = (tab !== 'all' && tab !== card.dataset.category) || ($('onlyNew').checked && seen);
    card.querySelector('.unseen').hidden = seen;
    const btn = card.querySelector('button');
    btn.hidden = false;
    btn.textContent = seen ? '읽음 취소' : '읽음 표시';
    if (!card.hidden) {
      visible++;
      if (!seen) fresh++;
    }
  }
  $('count').textContent = '소식 ' + visible + '건 · 새 소식 ' + fresh + '건';
  document.querySelector('.empty').hidden = visible > 0;
}
if (cards.length) {
  $('categories').hidden = false;
  document.querySelector('.counter').hidden = false;
  $('categories').onclick = (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    render();
  };
  $('resetFeed').onclick = () => {
    tab = 'all';
    $('onlyNew').checked = false;
    render();
  };
  $('onlyNew').onchange = render;
  for (const card of cards)
    card.onclick = (e) => {
      if (!e.target.closest('a,button')) return;
      const token = card.dataset.token;
      if (e.target.closest('button') && read.has(token)) read.delete(token);
      else read.add(token);
      try {
        localStorage.setItem(key, JSON.stringify([...read].slice(-150)));
      } catch {}
      render();
    };
  window.addEventListener('storage', (e) => {
    if (e.key === key) {
      read = load();
      render();
    }
  });
  render();
}

window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
