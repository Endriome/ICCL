'use strict';
/* Impossible Cube Challenges List - everything you see in the browser */
const $ = s => document.querySelector(s);
const S = {
  me: null, today: '', first: null, rev: 0, pending: 0, setupCode: false,
  levels: [], staff: [], asOf: null, tmOpen: false, search: '', sort: 'rank', show: 'all', openDialogs: 0, stale: false
};

/* ---------- Small helpers ---------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  return el;
}
const ICONS = {
  play: 'M7 4l13 8-13 8z', close: 'M6 6l12 12M18 6L6 18', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18', plus: 'M12 5v14M5 12h14', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6'
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}
async function api(method, url, body) {
  let res;
  try {
    res = await fetch('/api' + url, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  } catch { throw new Error("Can't reach the site. Check your connection and try again."); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'The site is still waking up. Try again in a moment.');
  return data;
}
const get = url => api('GET', url);
const num = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const points = n => `${num(n)} ${Number(n) === 1 ? 'point' : 'points'}`;
const day = d => new Date(d.length > 10 ? d : d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: d.length > 10 ? undefined : 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
const moment = d => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const isStaff = () => ['mod', 'admin'].includes(S.me?.role);
const isAdmin = () => S.me?.role === 'admin';
const panelName = () => isAdmin() ? 'Admin Panel' : 'Mod Panel';
let toastTimer;
function toast(msg) {
  // A modal dialog covers the page, so the message moves inside the top one.
  const t = $('#toast'); ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3600);
}
function youtubeId(url) {
  const m = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/|v\/))([\w-]{11})(?![\w-])/.exec(url || '');
  return m && m[1];
}
function thumb(id, eager) {
  const img = h('img', { alt: '', loading: eager ? null : 'lazy', src: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg` });
  const fallback = () => { if (!img.dataset.f) { img.dataset.f = 1; img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; } else img.style.visibility = 'hidden'; };
  img.addEventListener('error', fallback);
  img.addEventListener('load', () => { if (img.naturalWidth <= 120) fallback(); });   // YouTube's grey "no thumbnail" picture
  return img;
}
const player = (id, title, autoplay) => h('div', { class: 'video' }, h('iframe', {
  src: `https://www.youtube.com/embed/${id}?rel=0${autoplay ? '&autoplay=1' : ''}`, title, allowfullscreen: true,
  allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen', referrerpolicy: 'strict-origin-when-cross-origin'
}));
const outLink = (url, label, cls = 'btn sm') => h('a', { class: cls, href: url, target: '_blank', rel: 'noopener noreferrer' }, label, icon('out'));

/* ---------- Dialogs ---------- */
function dialog(title, body, { size = '', form = false, onclose } = {}) {
  const d = h('dialog', { class: size, 'aria-label': title },
    h('div', { class: 'd-head' }, h('h2', {}, title), h('button', { class: 'icon', type: 'button', 'aria-label': 'Close', onclick: () => d.close() }, icon('close'))),
    h('div', { class: 'd-body' }, body));
  d.addEventListener('mousedown', e => { if (e.target === d && !form) d.close(); });   // forms stay open so typing isn't lost
  d.addEventListener('close', () => {
    if (d.contains($('#toast'))) document.body.append($('#toast'));
    d.remove(); S.openDialogs--; onclose?.();
    if (!S.openDialogs && S.stale) refresh();
  });
  document.body.append(d); S.openDialogs++; d.showModal();
  return d;
}
function ask(title, message, label, run, extra) {
  const err = h('p', { class: 'err', role: 'alert' });
  const go = h('button', { class: 'btn bad', onclick: async () => {
    go.disabled = true; err.textContent = '';
    try { await run(); d.close(); } catch (e) { err.textContent = e.message; go.disabled = false; }
  } }, label);
  const d = dialog(title, [h('p', {}, message), extra, err, h('div', { class: 'row' }, go, h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'))], { form: true });
}
const playVideo = (r, name) => dialog(`${r.holder} - ${r.percent}% on ${name}`, player(r.youtube, `${r.holder}'s record on ${name}`, true), { size: 'mid' });

/* ---------- Forms ---------- */
let fieldNo = 0;
function field(label, hint, input) {
  const id = 'f' + ++fieldNo, main = input.matches('input,select,textarea') ? input : input.querySelector('input');
  main.id = id;
  if (hint) main.setAttribute('aria-describedby', id + 'h');
  return h('div', { class: 'f' }, h('label', { for: id }, label), hint && h('span', { class: 'hint', id: id + 'h' }, hint), input);
}
const input = (name, value = '', props = {}) => h('input', { name, value: value ?? '', autocomplete: 'off', ...props });
const options = (list, chosen) => list.map(([v, t]) => h('option', { value: v, selected: v === chosen }, t));
const values = form => Object.fromEntries(new FormData(form));
function makeForm(label, content, send) {
  const err = h('p', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn main' }, label);
  return h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true;
    try { await send(values(e.target), e.target); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, content, err, h('div', { class: 'row' }, btn));
}
const recordInputs = (v = {}, optional) => h('div', { class: 'cols' },
  field('WR percentage', optional ? 'A number up to 100, or N/A if nobody has a record.' : 'A number up to 100.', input('wr', v.wr ?? (optional ? 'N/A' : ''))),
  field('WR holder', 'Use their exact account name here so they get points.', input('wr_holder', v.wr_holder)),
  field('WR video link (optional)', 'A video of the record run.', input('wr_video', v.wr_video, { inputmode: 'url' })),
  field('WR date (optional)', optional ? 'Left empty, the date added is used.' : 'Left empty, today is used.', input('wr_date', v.wr_date, { type: 'date', max: S.today })));

function levelForm({ v = {}, label, staff, record = true, send }) {
  const preview = h('div'), side = h('div', { class: 'side' }, h('h3', {}, 'Card preview'), preview);
  const form = makeForm(label, [
    h('fieldset', {}, h('legend', {}, 'Level'),
      h('div', { class: 'cols' },
        field('Level name', 'Exactly as it appears in the game.', input('name', v.name)),
        field('Creator', 'Who built or published it.', input('creator', v.creator))),
      field('Showcase link', 'A YouTube link. Its thumbnail becomes the card background.', input('showcase', v.showcase, { inputmode: 'url' })),
      h('div', { class: 'cols' },
        field('Level ID', 'The number used to search for it in the game.', input('gd_id', v.gd_id, { inputmode: 'numeric' })),
        field('Version created in', 'For example 2.1 or 2.2.', input('version', v.version))),
      h('div', { class: 'cols' },
        field('Required TPS or FPS', 'Type the number, then choose which one it is.', h('div', { class: 'pair' },
          input('rate', v.rate, { inputmode: 'decimal' }), h('select', { name: 'unit', 'aria-label': 'TPS or FPS' }, options([['TPS', 'TPS'], ['FPS', 'FPS']], v.unit || 'TPS')))),
        field('Date added to the list', staff ? 'The Time Machine shows the level from this day on.' : 'Today is filled in. Staff can adjust it.', input('date_added', v.date_added || S.today, { type: 'date', max: S.today }))),
      staff && h('div', { class: 'cols' }, field('Points', 'What beating the level is worth. More points means a higher placement.', input('points', v.points, { inputmode: 'decimal' })))),
    record && h('fieldset', {}, h('legend', {}, 'World record'), recordInputs(v, true))
  ], send);
  const draw = () => {
    const f = values(form), pct = parseFloat(f.wr), known = v.records?.[0];
    const wr = record ? (pct > 0 ? { holder: f.wr_holder || 'Holder', percent: pct } : null) : known;
    preview.replaceChildren(card({ name: f.name || 'Level name', creator: f.creator || 'Creator', gd_id: f.gd_id || '00000000', rate: f.rate || 0, unit: f.unit, points: staff ? Number(f.points) || 0 : null, youtube: youtubeId(f.showcase), records: wr ? [wr] : [], rank: null }, true));
  };
  form.addEventListener('input', draw); draw();
  return h('div', { class: 'split' }, form, side);
}

/* ---------- Main list ---------- */
function wrLabel(l, still) {
  const r = l.records[0];
  if (!r) return h('span', { class: 'wr none' }, 'WR: N/A');
  const t = [h('span', {}, r.holder), h('b', {}, `- ${r.percent}%`)];   // a long name gets cut, never the percentage
  if (still || !r.video) return h('span', { class: 'wr' }, t);
  if (r.youtube) return h('button', { class: 'wr', type: 'button', title: 'Watch the record', onclick: () => playVideo(r, l.name) }, icon('play'), t);
  return h('a', { class: 'wr', href: r.video, target: '_blank', rel: 'noopener noreferrer', title: 'Watch the record' }, icon('play'), t);
}
function card(l, still, eager) {
  const art = h('article', { class: 'card' + (still ? ' still' : l.rank <= 3 ? ' k' + l.rank : '') },
    l.youtube && thumb(l.youtube, eager),
    !still && h('button', { class: 'open', type: 'button', 'aria-label': `Open ${l.name}`, onclick: () => openLevel(l) }),
    h('div', { class: 'tl' }, h('h3', {}, l.name), h('p', { class: 'by' }, l.creator)),
    h('div', { class: 'tr' }, h('span', { class: 'rate num' }, `${num(l.rate)} ${l.unit}`), wrLabel(l, still)),
    h('div', { class: 'bl' }, l.rank && h('span', { class: 'place' }, '#' + l.rank), l.points != null && h('span', { class: 'pts num' }, points(l.points))),
    h('div', { class: 'br num' }, 'ID ' + l.gd_id),
    l.records[0] && h('div', { class: 'prog', style: { width: Math.min(100, l.records[0].percent) + '%' } }));
  // Resting the mouse on a card plays its showcase behind the text, without sound.
  if (!still && l.youtube && matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
    let wait;
    art.addEventListener('mouseenter', () => { wait = setTimeout(() => art.prepend(h('div', { class: 'pv' }, h('iframe', { src: `https://www.youtube.com/embed/${l.youtube}?autoplay=1&mute=1&controls=0&playsinline=1`, title: 'Preview', tabindex: '-1', 'aria-hidden': 'true', allow: 'autoplay', referrerpolicy: 'strict-origin-when-cross-origin' }))), 450); });
    art.addEventListener('mouseleave', () => { clearTimeout(wait); art.querySelector('.pv')?.remove(); });
  }
  return art;
}
addEventListener('mousemove', e => {   // the light that follows the mouse across a card
  const c = e.target.closest?.('.card'); if (!c) return;
  const r = c.getBoundingClientRect(); c.style.setProperty('--mx', e.clientX - r.left + 'px'); c.style.setProperty('--my', e.clientY - r.top + 'px');
}, { passive: true });
const avatar = name => h('span', { class: 'pfp', 'aria-hidden': 'true' }, name[0]);
function openLevel(l) {
  const wr = l.records[0], stage = h('div');
  const tabs = h('div', { class: 'row' });
  const watch = (which, autoplay) => {
    stage.replaceChildren(which === 'wr' ? player(wr.youtube, `World record on ${l.name}`, autoplay) : player(l.youtube, `Showcase of ${l.name}`, autoplay));
    [...tabs.children].forEach(b => b.setAttribute('aria-pressed', b.dataset.w === which));
  };
  tabs.append(h('button', { class: 'btn sm', 'data-w': 'showcase', onclick: () => watch('showcase', true) }, 'Showcase'));
  if (wr?.youtube) tabs.append(h('button', { class: 'btn sm', 'data-w': 'wr', onclick: () => watch('wr', true) }, 'World record'));
  else if (wr?.video) tabs.append(outLink(wr.video, 'World record'));
  watch('showcase');
  const fact = (k, v, full) => h('div', { class: 'tile' + (full ? ' full' : '') }, h('dt', {}, k), h('dd', { class: 'num' }, v));
  const copy = h('button', { class: 'btn sm', onclick: async () => {
    try { await navigator.clipboard.writeText(l.gd_id); toast('Level ID copied'); } catch { toast('Level ID: ' + l.gd_id); }
  } }, 'Copy');
  const body = [
    h('div', { class: 'detail' },
      h('div', { class: 'stack' }, stage, tabs),
      h('div', {},
        h('div', { class: 'wr-box' }, h('span', {}, 'World record'),
          h('strong', {}, wr ? `${wr.holder} - ${wr.percent}%` : 'N/A'),
          h('span', { class: 'muted small' }, wr ? `Set ${day(wr.achieved)}, worth ${points(l.points * wr.percent / 100)}` : 'Nobody holds a record on this level yet.')),
        h('dl', { class: 'tiles' },
          fact('Creator', l.creator, true), fact('Placement', '#' + l.rank), fact('Points', num(l.points)),
          fact('Level ID', h('span', { class: 'row' }, l.gd_id, copy), true), fact('Required ' + l.unit, `${num(l.rate)} ${l.unit}`),
          fact('Created in', l.version), fact('Added to the list', day(l.date_added), true)))),
    h('section', { class: 'stack' }, h('h3', {}, 'Record history'), l.records.length ? recordTable(l) : h('p', { class: 'muted' }, 'No records yet.')),
    !S.asOf && h('div', { class: 'row' },
      h('button', { class: 'btn main', onclick: () => { d.close(); S.prefill = l.name; location.hash = '#/submit/wr'; } }, 'Submit a WR'),
      isStaff() && h('button', { class: 'btn', onclick: () => { d.close(); editLevel(l); } }, 'Edit level'),
      isStaff() && h('button', { class: 'btn', onclick: () => { d.close(); editRecords(l.id); } }, 'Edit records'))
  ];
  if (!S.asOf) history.replaceState(null, '', '#/level/' + l.id);
  const d = dialog(l.name, body, { size: 'wide', onclose: () => { if (location.hash.startsWith('#/level/')) history.replaceState(null, '', '#/'); } });
}
function recordTable(l, actions) {
  return h('div', { class: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Holder'), h('th', { class: 'n' }, 'Percent'), h('th', { class: 'n' }, 'Points'), h('th', {}, 'Date'), h('th', {}, 'Status'), h('th', {}, h('span', { class: 'muted' }, 'Video')), actions && h('th', {}))),
    h('tbody', {}, l.records.map((r, i) => h('tr', {},
      h('td', {}, r.holder), h('td', { class: 'n' }, r.percent + '%'), h('td', { class: 'n' }, num(l.points * r.percent / 100)), h('td', { class: 'num', style: { whiteSpace: 'nowrap' } }, day(r.achieved)),
      h('td', {}, h('span', { class: 'tag ' + (i ? '' : 'gold') }, i ? 'Former WR' : 'Current WR')),
      h('td', {}, r.youtube ? h('button', { class: 'btn sm', onclick: () => playVideo(r, l.name) }, 'Watch') : r.video ? outLink(r.video, 'Watch') : h('span', { class: 'muted' }, 'None')),
      actions && h('td', {}, actions(r)))))));
}

async function loadLevels() {
  const data = await get('/levels' + (S.asOf ? '?date=' + S.asOf : ''));
  S.levels = data.levels;
}
function filtered() {
  const s = S.search.trim().toLowerCase();
  const list = S.levels.filter(l => (!s || [l.name, l.creator, l.gd_id, ...l.records.map(r => r.holder)].some(x => x.toLowerCase().includes(s))) &&
    (S.show === 'all' || (S.show === 'beaten' ? l.records[0]?.percent >= 100 : S.show === 'open' ? !(l.records[0]?.percent >= 100) : l.unit === S.show)));
  const sorts = { rank: (a, b) => a.rank - b.rank, new: (a, b) => b.date_added.localeCompare(a.date_added) || a.rank - b.rank, wr: (a, b) => (b.records[0]?.percent || 0) - (a.records[0]?.percent || 0) || a.rank - b.rank, name: (a, b) => a.name.localeCompare(b.name) };
  return list.sort(sorts[S.sort]);
}
async function listPage() {
  await loadLevels();
  const grid = h('div'), banner = h('div'), stats = h('dl', { class: 'stats' });
  const draw = () => {
    const list = filtered();
    grid.className = list.length ? 'grid' : '';
    grid.replaceChildren(...(list.length ? list.map((l, i) => card(l, false, i < 3)) : [emptyList()]));
    banner.replaceChildren(...(S.asOf ? [h('div', { class: 'past' }, `The list as it was on ${day(S.asOf)}`, h('button', { class: 'btn sm', onclick: () => travel(null) }, 'Back to today'))] : []));
    const stat = (k, v) => h('div', {}, h('dt', {}, k), h('dd', { class: 'num' }, v));
    stats.replaceChildren(stat('Levels', S.levels.length), stat('World records', S.levels.filter(l => l.records.length).length), stat('Beaten', S.levels.filter(l => l.records[0]?.percent >= 100).length), stat('Staff', S.staff.length));
  };
  const emptyList = () => S.levels.length
    ? h('div', { class: 'empty' }, h('h2', {}, 'No levels match'), h('p', {}, 'Try a different search or filter.'))
    : S.asOf ? h('div', { class: 'empty' }, h('h2', {}, 'The list was empty'), h('p', {}, 'No levels had been added by this date.'))
    : h('div', { class: 'empty' }, h('h2', {}, 'No levels yet'), h('p', {}, isStaff() ? 'Add the first level to get the list started.' : 'The first level will show up here once staff add it.'),
      isStaff() ? h('button', { class: 'btn main', onclick: addLevel }, 'Add a level') : h('a', { class: 'btn main', href: '#/submit' }, 'Submit a level'));
  let tripNo = 0;
  const travel = async to => {
    const mine = ++tripNo, before = S.asOf; S.asOf = to && to < S.today ? to : null; sync();
    try { const asked = S.asOf, data = await get('/levels' + (asked ? '?date=' + asked : '')); if (mine === tripNo) { S.levels = data.levels; draw(); } }
    catch (e) { if (mine === tripNo) { S.asOf = before; sync(); toast(e.message); } }
  };
  // Time Machine
  const ms = d => Date.parse(d + 'T00:00:00Z'), start = S.first && S.first < S.today ? S.first : S.today, span = Math.round((ms(S.today) - ms(start)) / 864e5);
  const back = n => { const x = new Date(ms(S.today) - n * 864e5).toISOString().slice(0, 10); return x < start ? start : x; };
  const pick = h('input', { type: 'date', max: S.today, onchange: e => { if (e.target.value > S.today) toast("That date hasn't happened yet"); if (e.target.value) travel(e.target.value); } });
  let slideTimer;
  const slide = h('input', { type: 'range', min: 0, max: span, 'aria-label': 'Slide through the history of the list', disabled: !span, oninput: e => {
    const to = back(span - e.target.value); pick.value = to; clearTimeout(slideTimer); slideTimer = setTimeout(() => travel(to), 160);
  } });
  const sync = () => { const d = S.asOf || S.today; pick.value = d; slide.value = Math.max(0, Math.round((ms(d) - ms(start)) / 864e5)); };
  const tm = h('section', { class: 'tm', 'aria-label': 'Time Machine' },
    h('div', { class: 'tm-top' }, h('label', {}, 'Show the list on this date', pick),
      h('div', { class: 'row' }, [['A week ago', 7], ['A month ago', 30], ['A year ago', 365]].map(([t, n]) => h('button', { class: 'btn sm', disabled: span < n, onclick: () => travel(back(n)) }, t)), h('button', { class: 'btn sm', onclick: () => travel(null) }, 'Today'))),
    slide, h('div', { class: 'ends' }, h('span', {}, day(start)), h('span', {}, day(S.today))));
  tm.hidden = !S.tmOpen; if (tm.hidden) tm.style.display = 'none';
  const tmBtn = h('button', { class: 'btn', 'aria-pressed': String(S.tmOpen), onclick: () => { S.tmOpen = !S.tmOpen; tm.hidden = !S.tmOpen; tm.style.display = S.tmOpen ? '' : 'none'; tmBtn.setAttribute('aria-pressed', S.tmOpen); } }, icon('clock'), 'Time Machine');
  sync(); draw();
  S.softRefresh = async () => { await loadLevels(); draw(); };
  return [
    h('section', { class: 'hero' },
      h('div', { class: 'hero-in' }, h('div', {}, h('h1', {}, 'Impossible Cube Challenges List'), h('p', {}, 'The hardest cube challenges in Geometry Dash, ranked by points, with the best run anyone has managed on each.'), stats),
        h('div', { class: 'scene', 'aria-hidden': 'true' }, h('div', { class: 'cube' }, [1, 2, 3, 4, 5, 6].map(() => h('i')))))),
    h('div', { class: 'tools' },
      h('input', { type: 'search', placeholder: 'Search by level, creator, ID or record holder', 'aria-label': 'Search the list', value: S.search, oninput: e => { S.search = e.target.value; draw(); } }),
      h('select', { 'aria-label': 'Show', onchange: e => { S.show = e.target.value; draw(); } }, options([['all', 'All levels'], ['open', 'Not beaten'], ['beaten', 'Beaten'], ['TPS', 'TPS levels'], ['FPS', 'FPS levels']], S.show)),
      h('select', { 'aria-label': 'Sort by', onchange: e => { S.sort = e.target.value; draw(); } }, options([['rank', 'Placement'], ['new', 'Newest'], ['wr', 'Highest WR'], ['name', 'Name']], S.sort)),
      tmBtn, isStaff() && h('button', { class: 'btn main', onclick: addLevel }, icon('plus'), 'Add level')),
    tm, banner,
    h('div', { class: 'ml' }, grid, h('aside', { class: 'box staff' }, h('h2', {}, 'List Staff'),
      S.staff.length ? S.staff.map(u => h('div', { class: 'person' }, avatar(u.username), h('div', {}, h('strong', {}, u.username), h('small', {}, u.role === 'admin' ? 'List Admin' : 'List Mod')))) : h('p', { class: 'muted' }, 'No staff yet.')))];
}

/* ---------- Leaderboard ---------- */
async function leaderboardPage() {
  const { players } = await get('/leaderboard');
  return [
    head('Leaderboard', 'You earn points for every WR or former WR you hold. Reaching 36% on a level worth 100 points earns 36 points.'),
    players.length > 0 && h('div', { class: 'podium' }, players.slice(0, 3).map((p, i) => h('button', { class: `pod p${i + 1}`, onclick: () => openPlayer(p.username) },
      avatar(p.username), h('strong', {}, `#${p.rank} ${p.username}`), h('span', { class: 'big num' }, num(p.points)), h('small', {}, Number(p.points) === 1 ? 'point' : 'points'), h('small', {}, `${p.wrs} WR${p.wrs === 1 ? '' : 's'}, ${p.former} former, ${p.beaten} beaten`)))),
    players.length ? players.length > 3 && h('div', { class: 'scroll board' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Rank'), h('th', {}, 'Player'), h('th', { class: 'n' }, 'Points'), h('th', { class: 'n' }, 'WRs'), h('th', { class: 'n' }, 'Former WRs'), h('th', { class: 'n' }, 'Beaten'))),
      h('tbody', {}, players.slice(3).map(p => h('tr', { class: p.username === S.me?.username ? 'me' : null },
        h('td', {}, '#' + p.rank), h('td', {}, h('button', { class: 'linkish', onclick: () => openPlayer(p.username) }, p.username)),
        h('td', { class: 'n' }, h('strong', {}, num(p.points))), h('td', { class: 'n' }, p.wrs), h('td', { class: 'n' }, p.former), h('td', { class: 'n' }, p.beaten))))))
      : h('div', { class: 'empty' }, h('h2', {}, 'Nobody has points yet'), h('p', {}, 'The first account to hold a WR takes first place.'), h('a', { class: 'btn main', href: '#/submit/wr' }, 'Submit a WR'))];
}
const entryTable = p => p.entries.length ? h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, h('th', {}, 'Level'), h('th', { class: 'n' }, 'Percent'), h('th', { class: 'n' }, 'Points earned'), h('th', {}, 'Status'))),
  h('tbody', {}, p.entries.map(e => h('tr', {}, h('td', {}, `#${e.rank} ${e.level}`), h('td', { class: 'n' }, e.percent + '%'), h('td', { class: 'n' }, `${num(e.earned)} of ${num(e.worth)}`),
    h('td', {}, h('span', { class: 'tag ' + (e.current ? 'gold' : '') }, e.current ? 'Current WR' : 'Former WR'))))))) : h('p', { class: 'muted' }, 'No records yet.');
const roleTag = r => r === 'admin' ? h('span', { class: 'tag blue' }, 'Admin') : r === 'mod' ? h('span', { class: 'tag good' }, 'Moderator') : h('span', { class: 'tag' }, 'Member');
async function openPlayer(name) {
  try {
    const { player: p } = await get('/players/' + encodeURIComponent(name));
    dialog(p.username, [h('div', { class: 'row' }, roleTag(p.role), h('span', { class: 'muted' }, `${p.rank ? `#${p.rank} with ${points(p.points)}` : 'No points yet'}. Joined ${day(p.joined)}.`)), entryTable(p)], { size: 'mid' });
  } catch (e) { toast(e.message); }
}

/* ---------- Submissions ---------- */
const head = (title, text, action) => h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, title), text && h('p', {}, text)), action);
const subnav = (items, current) => h('div', { class: 'subs' }, items.map(([href, label, n]) => h('a', { href, 'aria-current': href === current ? 'page' : null }, label, n > 0 && h('span', { class: 'count' }, n))));
async function submitPage(tab = 'level') {
  const top = head('Submissions', 'Send in a new level or a world record. Staff check every submission before it goes on the list.');
  if (!S.me) return [top, h('div', { class: 'empty' }, h('h2', {}, 'Log in to submit'), h('p', {}, 'You need an account so your records can count toward the leaderboard.'), h('a', { class: 'btn main', href: '#/account' }, 'Log in or sign up'))];
  const nav = subnav([['#/submit/level', 'Submit Level'], ['#/submit/wr', 'Submit WR'], ['#/submit/mine', 'My Submissions']], '#/submit/' + tab);
  if (tab === 'mine') {
    const { submissions } = await get('/submissions/mine');
    return [top, nav, submissions.length ? h('div', { class: 'stack' }, submissions.map(s => submission(s))) : h('div', { class: 'empty' }, h('h2', {}, 'Nothing submitted yet'), h('p', {}, 'Your submissions and their status will show up here.'))];
  }
  const sent = () => { toast('Submitted. Staff will review it soon.'); location.hash = '#/submit/mine'; };
  if (tab === 'level') return [top, nav, levelForm({ label: 'Submit level', send: async v => { await api('POST', '/submissions/level', v); sent(); } })];
  const { levels } = await get('/levels'), info = h('p', { class: 'muted' });
  const form = makeForm('Submit WR', [
    field('Level name', 'Start typing and pick the level. Its ID works too.', input('level', S.prefill, { list: 'levels' })),
    h('datalist', { id: 'levels' }, levels.map(l => h('option', { value: l.name }, 'ID ' + l.gd_id))),
    field('WR video link', 'The full video of your run.', input('video', '', { inputmode: 'url' })),
    h('div', { class: 'cols' }, field('Percentage reached', 'Type 100 if you beat the level.', input('percent', '', { inputmode: 'decimal' })),
      field('Date achieved', 'The day you got the record.', input('achieved', S.today, { type: 'date', max: S.today }))),
    info], async v => { await api('POST', '/submissions/wr', v); sent(); });
  S.prefill = '';
  const draw = () => {
    const v = values(form), s = v.level.trim().toLowerCase(), l = levels.find(l => l.name.toLowerCase() === s || l.gd_id === s), pct = parseFloat(v.percent), r = l?.records[0];
    info.textContent = !l ? `This will be submitted under your account name, ${S.me.username}.` : `${r ? `The record to beat is ${r.holder} - ${r.percent}%.` : 'This level has no record yet.'}${pct > 0 && pct <= 100 ? ` Your run would earn ${points(l.points * pct / 100)}.` : ` Beating it is worth ${points(l.points)}.`}`;
  };
  form.addEventListener('input', draw); draw();
  return [top, nav, h('div', { class: 'box', style: { maxWidth: '680px' } }, form)];
}
const STATUS = { pending: ['Waiting for review', 'gold'], accepted: ['Accepted', 'good'], declined: ['Declined', 'bad'] };
function submission(s, actions) {
  const d = s.data, level = s.kind === 'level';
  return h('article', { class: 'sub' },
    h('div', { class: 'thumb' }, s.youtube && thumb(s.youtube)),
    h('div', { class: 'stack', style: { gap: '6px' } },
      h('div', { class: 'row' }, h('span', { class: 'tag blue' }, level ? 'Level' : 'World record'), h('span', { class: 'tag ' + STATUS[s.status][1] }, STATUS[s.status][0])),
      h('h3', {}, level ? `${d.name} by ${d.creator}` : `${d.percent}% on ${d.level}`),
      h('p', { class: 'muted small' }, level ? `ID ${d.gd_id}, ${num(d.rate)} ${d.unit}, version ${d.version}, WR ${d.wr ? `${d.wr_holder} - ${d.wr}%` : 'N/A'}` : `Achieved ${day(d.achieved)}`),
      h('p', { class: 'muted small' }, `Submitted ${s.username ? `by ${s.username} ` : ''}${moment(s.created_at)}${s.reviewer ? `. Reviewed by ${s.reviewer}` : ''}`),
      s.note && h('p', {}, 'Reason: ' + s.note)),
    actions && h('div', { class: 'row' }, actions));
}

/* ---------- Rules and links ---------- */
function orderButtons(kind, list, i) {
  const move = async by => {
    const ids = list.map(x => x.id); [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    try { await api('POST', `/${kind}/order`, { ids }); render(); } catch (e) { toast(e.message); }
  };
  return [h('button', { class: 'icon', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(-1) }, icon('up')), h('button', { class: 'icon', 'aria-label': 'Move down', disabled: i === list.length - 1, onclick: () => move(1) }, icon('down'))];
}
const saved = msg => { toast(msg); return render(); };
async function rulesPage() {
  const { rules } = await get('/rules');
  const edit = r => {
    const d = dialog(r ? 'Edit rule' : 'Add rule', makeForm(r ? 'Save rule' : 'Add rule', [
      field('Rule title', 'A short summary of the rule.', input('title', r?.title)),
      field('Rule text', 'The full details. Line breaks are kept.', h('textarea', { name: 'body', value: r?.body || '' }))
    ], async v => { await api(r ? 'PUT' : 'POST', '/rules' + (r ? '/' + r.id : ''), v); d.close(); saved(r ? 'Rule saved' : 'Rule added'); }), { form: true });
  };
  return [head('Rules', 'Read these before you submit a level or a record.', isAdmin() && h('button', { class: 'btn main', onclick: () => edit() }, icon('plus'), 'Add rule')),
    rules.length ? h('ol', { class: 'rules' }, rules.map((r, i) => h('li', {}, h('div', {}, h('h2', {}, r.title), r.body && h('p', { class: 'text' }, r.body)),
      isAdmin() && h('div', { class: 'row' }, orderButtons('rules', rules, i), h('button', { class: 'btn sm', onclick: () => edit(r) }, 'Edit'),
        h('button', { class: 'btn sm bad', onclick: () => ask('Delete rule', `Delete "${r.title}"? This can't be undone.`, 'Delete rule', async () => { await api('DELETE', '/rules/' + r.id); saved('Rule deleted'); }) }, 'Delete')))))
      : h('div', { class: 'empty' }, h('h2', {}, 'No rules yet'), h('p', {}, isAdmin() ? 'Add the first rule so players know what is allowed.' : 'The rules will show up here once they are written.'))];
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error("That file couldn't be opened as an image. Try a JPG or PNG."); });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight)), c = h('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#272b30'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .84);
  } finally { URL.revokeObjectURL(url); }
}
const linkCard = (l, still) => h(still ? 'div' : 'a', { class: 'lcard', ...(still ? {} : { href: l.url, target: '_blank', rel: 'noopener noreferrer' }) },
  l.image && h('img', { src: l.image, alt: '', loading: 'lazy', onerror: e => e.target.remove() }), h('div', {}, h('strong', {}, l.name), h('span', {}, host(l.url))));
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
async function linksPage() {
  const { links } = await get('/links');
  const edit = l => {
    let upload = null;
    const preview = h('div'), file = h('input', { type: 'file', accept: 'image/*' });
    const form = makeForm(l ? 'Save link' : 'Add link', [
      field('Name', 'Shown on the card.', input('name', l?.name)), field('Link', 'Where the card goes when clicked.', input('url', l?.url, { inputmode: 'url' })),
      field('Background image', l ? 'Choose a file to replace the current image.' : 'Upload an image for the card.', file),
      field('Or an image link', 'Use this instead of uploading.', input('image_url', l?.image_url, { inputmode: 'url' })), preview
    ], async v => {
      await api(l ? 'PUT' : 'POST', '/links' + (l ? '/' + l.id : ''), { name: v.name, url: v.url, image_url: v.image_url, image_upload: upload });
      d.close(); saved(l ? 'Link saved' : 'Link added');
    });
    const draw = () => { const v = values(form); preview.replaceChildren(linkCard({ name: v.name || 'Name', url: /:/.test(v.url) ? v.url : 'https://' + v.url, image: upload || v.image_url || (l?.uploaded ? l.image : '') }, true)); };
    file.addEventListener('change', async () => { try { upload = file.files[0] ? await shrink(file.files[0]) : null; } catch (e) { upload = null; file.value = ''; toast(e.message); } draw(); });
    form.addEventListener('input', draw); draw();
    const d = dialog(l ? 'Edit link' : 'Add link', form, { form: true });
  };
  return [head('Other Links', 'More places to visit around the community.', isAdmin() && h('button', { class: 'btn main', onclick: () => edit() }, icon('plus'), 'Add link')),
    links.length ? h('div', { class: 'links' }, links.map((l, i) => h('div', {}, linkCard(l), isAdmin() && h('div', { class: 'ltools' }, orderButtons('links', links, i), h('button', { class: 'btn sm', onclick: () => edit(l) }, 'Edit'),
      h('button', { class: 'btn sm bad', onclick: () => ask('Delete link', `Delete "${l.name}"? This can't be undone.`, 'Delete link', async () => { await api('DELETE', '/links/' + l.id); saved('Link deleted'); }) }, 'Delete')))))
      : h('div', { class: 'empty' }, h('h2', {}, 'No links yet'), h('p', {}, isAdmin() ? 'Add a link with a name and a background image.' : 'Links will show up here once they are added.'))];
}

/* ---------- Staff panel ---------- */
function addLevel() {
  const d = dialog('Add level', levelForm({ staff: true, label: 'Add to list', send: async v => { await api('POST', '/levels', v); d.close(); await boot(); saved(`${v.name} added to the list`); } }), { size: 'wide', form: true });
}
function editLevel(l) {
  const d = dialog('Edit ' + l.name, [levelForm({ staff: true, record: false, v: l, label: 'Save changes', send: async v => { await api('PUT', '/levels/' + l.id, v); d.close(); await boot(); saved('Level saved'); } }),
    h('hr'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { d.close(); editRecords(l.id); } }, 'Edit records'), h('button', { class: 'btn bad', onclick: () => removeLevel(l, () => d.close()) }, 'Remove level'))], { size: 'wide', form: true });
}
function removeLevel(l, after) {
  const erase = h('input', { type: 'checkbox', id: 'erase' });
  ask('Remove ' + l.name, 'The level leaves the list and its points no longer count. The Time Machine still shows it on earlier dates.', 'Remove level', async () => {
    await api('DELETE', '/levels/' + l.id, { erase: erase.checked }); after?.(); await boot(); saved(`${l.name} removed`);
  }, h('div', { class: 'check' }, erase, h('label', { for: 'erase' }, "Also erase it from the Time Machine, along with its records. This can't be undone.")));
}
async function editRecords(id) {
  const body = h('div', { class: 'stack' });
  const load = async () => {
    const l = (await get('/levels')).levels.find(x => x.id === id);
    if (!l) throw new Error('That level is no longer on the list.');
    const one = r => {
      const d = dialog(r ? 'Edit record' : 'Add record', makeForm(r ? 'Save record' : 'Add record', recordInputs(r ? { wr: r.percent, wr_holder: r.holder, wr_video: r.video, wr_date: r.achieved } : { wr_date: S.today }), async v => {
        await api(r ? 'PUT' : 'POST', r ? '/records/' + r.id : `/levels/${id}/records`, v); d.close(); await load(); toast('Record saved'); S.stale = true;
      }), { form: true });
    };
    body.replaceChildren(h('p', { class: 'muted' }, 'The highest percentage is the current WR. The rest count as former WRs and still earn their holders points.'),
      l.records.length ? recordTable(l, r => h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => one(r) }, 'Edit'),
        h('button', { class: 'btn sm bad', onclick: () => ask('Remove record', `Remove ${r.holder} - ${r.percent}%? This can't be undone.`, 'Remove record', async () => { await api('DELETE', '/records/' + r.id); await load(); S.stale = true; }) }, 'Remove'))) : h('p', {}, 'No records yet.'),
      h('div', { class: 'row' }, h('button', { class: 'btn main', onclick: () => one() }, 'Add record')));
    return l;
  };
  try { const l = await load(); dialog('Records on ' + l.name, body, { size: 'mid' }); } catch (e) { toast(e.message); }
}
function review(s) {
  const d = s.data;
  const decline = h('button', { class: 'btn bad', onclick: () => {
    const note = h('textarea', { style: { minHeight: '90px' } });
    ask('Decline submission', `${s.username} will see this in My Submissions.`, 'Decline', async () => { await api('POST', `/staff/submissions/${s.id}/decline`, { note: note.value }); box.close(); await boot(); saved('Submission declined'); }, field('Reason (optional)', 'Tell them what to fix.', note));
  } }, 'Decline');
  const accept = async v => { await api('POST', `/staff/submissions/${s.id}/accept`, v); box.close(); await boot(); saved(s.kind === 'level' ? `${v.name} added to the list` : `Record accepted for ${s.username}`); };
  const box = s.kind === 'level'
    ? dialog('Review ' + d.name, [h('p', { class: 'muted' }, `Submitted by ${s.username}. Fix anything that looks wrong, set the points, then accept it.`),
      s.youtube && h('div', { style: { maxWidth: '640px' } }, player(s.youtube, 'Showcase')), levelForm({ staff: true, label: 'Accept to list', v: { ...d, wr: d.wr || 'N/A' }, send: accept }), h('hr'), h('div', { class: 'row' }, decline)], { size: 'wide', form: true })
    : dialog(`${s.username} on ${d.level}`, [s.youtube ? player(s.youtube, 'Record video') : h('div', { class: 'row' }, outLink(d.video, 'Open the record video')),
      makeForm('Accept WR', h('div', { class: 'cols' }, field('Percentage', 'Check this against the video.', input('percent', d.percent, { inputmode: 'decimal' })), field('Date achieved', 'The day of the run.', input('achieved', d.achieved, { type: 'date', max: S.today }))), accept),
      h('hr'), h('div', { class: 'row' }, decline)], { size: 'mid', form: true });
}
async function panelPage(tab = 'submissions') {
  if (!isStaff()) return [head('Staff only', 'This page is for moderators and the admin.'), h('a', { class: 'btn', href: '#/account' }, 'Log in')];
  const nav = subnav([['#/panel/submissions', 'Submissions', S.pending], ['#/panel/levels', 'Levels'], isAdmin() && ['#/panel/accounts', 'Accounts'], ['#/panel/activity', 'Activity']].filter(Boolean), '#/panel/' + (tab === 'reviewed' ? 'submissions' : tab));
  const top = head(panelName(), isAdmin() ? 'Rules and other links are edited on their own pages.' : null, h('button', { class: 'btn main', onclick: addLevel }, icon('plus'), 'Add level'));
  if (tab === 'levels') {
    const { levels } = await get('/levels');
    return [top, nav, levels.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Place'), h('th', {}, 'Level'), h('th', { class: 'n' }, 'Points'), h('th', {}, 'WR'), h('th', {}, ''))),
      h('tbody', {}, levels.map(l => h('tr', {}, h('td', { class: 'num' }, '#' + l.rank), h('td', {}, h('strong', {}, l.name), h('br'), h('span', { class: 'muted small' }, `${l.creator}, ID ${l.gd_id}`)), h('td', { class: 'n' }, num(l.points)), h('td', {}, l.records[0] ? `${l.records[0].holder} - ${l.records[0].percent}%` : 'N/A'),
        h('td', {}, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => editLevel(l) }, 'Edit'), h('button', { class: 'btn sm', onclick: () => editRecords(l.id) }, 'Records'), h('button', { class: 'btn sm bad', onclick: () => removeLevel(l) }, 'Remove'))))))))
      : h('div', { class: 'empty' }, h('h2', {}, 'No levels yet'), h('p', {}, 'Add the first level to get the list started.'))];
  }
  if (tab === 'activity') {
    const { log } = await get('/staff/log');
    return [top, nav, log.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Who'), h('th', {}, 'What'))), h('tbody', {}, log.map(x => h('tr', {}, h('td', { class: 'num', style: { whiteSpace: 'nowrap' } }, moment(x.created_at)), h('td', {}, x.actor), h('td', {}, x.action)))))) : h('p', { class: 'muted' }, 'Staff actions will be listed here.')];
  }
  if (tab === 'accounts' && isAdmin()) {
    const body = h('div', { class: 'stack' }); let no = 0;
    const load = async s => { const mine = ++no, { users } = await get('/admin/users?q=' + encodeURIComponent(s)); if (mine === no) body.replaceChildren(users.length ? table(users) : h('p', { class: 'muted' }, 'No accounts match.')); };
    const find = h('input', { type: 'search', placeholder: 'Search accounts', 'aria-label': 'Search accounts', oninput: () => load(find.value).catch(e => toast(e.message)) });
    const change = async (u, path, data, msg) => { await api('POST', `/admin/users/${u.id}/${path}`, data); toast(msg); await load(find.value); };
    const ban = u => { const reason = input('reason'); ask('Ban ' + u.username, 'They will be logged out, lose any staff role and disappear from the leaderboard.', 'Ban account', () => change(u, 'ban', { banned: true, reason: reason.value }, `${u.username} banned`), field('Reason (optional)', 'They see this when they try to log in.', reason)); };
    const table = users => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Account'), h('th', {}, 'Role'), h('th', {}, 'Joined'), h('th', {}, ''))), h('tbody', {}, users.map(u => h('tr', {},
      h('td', {}, h('button', { class: 'linkish', disabled: u.banned, onclick: () => openPlayer(u.username) }, u.username), u.ban_reason && h('div', { class: 'muted small' }, 'Banned for: ' + u.ban_reason)),
      h('td', {}, u.banned ? h('span', { class: 'tag bad' }, 'Banned') : roleTag(u.role)), h('td', { class: 'num', style: { whiteSpace: 'nowrap' } }, day(u.created_at)),
      h('td', {}, u.role !== 'admin' && h('div', { class: 'row' },
        !u.banned && h('button', { class: 'btn sm', onclick: () => change(u, 'role', { role: u.role === 'mod' ? 'member' : 'mod' }, u.role === 'mod' ? `${u.username} is no longer a moderator` : `${u.username} is now a moderator`).catch(e => toast(e.message)) }, u.role === 'mod' ? 'Remove moderator' : 'Make moderator'),
        u.banned ? h('button', { class: 'btn sm', onclick: () => change(u, 'ban', { banned: false }, `${u.username} unbanned`).catch(e => toast(e.message)) }, 'Unban') : h('button', { class: 'btn sm bad', onclick: () => ban(u) }, 'Ban'))))))));
    await load('');
    return [top, nav, h('div', { style: { maxWidth: '420px', marginBottom: '16px' } }, find), body];
  }
  const done = tab === 'reviewed', { submissions } = await get('/staff/submissions' + (done ? '?view=reviewed' : ''));
  return [top, nav, h('div', { class: 'row', style: { marginBottom: '16px' } }, h('a', { class: 'btn sm', href: '#/panel/submissions', 'aria-current': done ? null : 'true' }, 'Waiting'), h('a', { class: 'btn sm', href: '#/panel/reviewed', 'aria-current': done ? 'true' : null }, 'Reviewed')),
    submissions.length ? h('div', { class: 'stack' }, submissions.map(s => submission(s, !done && h('button', { class: 'btn main', onclick: () => review(s) }, 'Review'))))
      : h('div', { class: 'empty' }, h('h2', {}, done ? 'Nothing reviewed yet' : 'All caught up'), h('p', {}, done ? 'Accepted and declined submissions are kept here.' : 'New levels and records will wait here for review.'))];
}

/* ---------- Account ---------- */
async function accountPage(mode = 'login') {
  if (S.me) {
    const { player: p } = await get('/players/' + encodeURIComponent(S.me.username));
    return [head(p.username, `${p.rank ? `#${p.rank} on the leaderboard with ${points(p.points)}` : 'No points yet'}. Joined ${day(p.joined)}.`,
      h('div', { class: 'row' }, roleTag(p.role), h('button', { class: 'btn', onclick: async () => { try { await api('POST', '/logout'); await boot(); location.hash = '#/'; toast('Logged out'); } catch (e) { toast(e.message); } } }, 'Log out'))),
      h('div', { class: 'split' }, h('div', { class: 'stack' }, h('h2', {}, 'Your records'), entryTable(p)),
        h('div', { class: 'box stack' }, h('h2', {}, 'Change password'), makeForm('Change password', [
          field('Current password', null, input('current', '', { type: 'password', autocomplete: 'current-password' })), field('New password', 'At least 8 characters. Other devices get logged out.', input('next', '', { type: 'password', autocomplete: 'new-password' }))
        ], async (v, f) => { await api('POST', '/password', v); f.reset(); toast('Password changed'); })))];
  }
  const signup = mode === 'signup';
  const name = input('username', '', { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const code = field('Setup code', 'The ADMIN_SETUP_CODE value from Render.', input('code')); code.style.display = 'none';
  if (signup && S.setupCode) name.addEventListener('input', () => { code.style.display = name.value.trim().toLowerCase() === 'hcv' ? '' : 'none'; });
  return [h('div', { class: 'narrow stack' }, h('h1', { style: { fontSize: '34px' } }, signup ? 'Sign up' : 'Log in'), subnav([['#/account/login', 'Log in'], ['#/account/signup', 'Sign up']], '#/account/' + (signup ? 'signup' : 'login')),
    h('div', { class: 'box' }, makeForm(signup ? 'Create account' : 'Log in', [
      field('Username', signup ? '3 to 20 letters, numbers, dots, dashes or underscores. It can\'t be changed later.' : null, name),
      field('Password', signup ? 'At least 8 characters. Keep it safe, because it can\'t be recovered.' : null, input('password', '', { type: 'password', autocomplete: signup ? 'new-password' : 'current-password' })), signup && code
    ], async v => { const { me } = await api('POST', signup ? '/register' : '/login', v); await boot(); toast(`Welcome, ${me.username}`); location.hash = '#/'; })))];
}

/* ---------- Routing and keeping every device in step ---------- */
const PAGES = { '': listPage, level: listPage, leaderboard: leaderboardPage, submit: submitPage, rules: rulesPage, links: linksPage, panel: panelPage, account: accountPage };
let renderNo = 0, lastRoute = null;
async function render() {
  const mine = ++renderNo, [page = '', arg] = location.hash.replace(/^#\/?/, '').split('/'), fn = PAGES[page] || listPage;
  drawTop(page);
  S.softRefresh = null; S.stale = false;
  if (fn === listPage && page === 'level') S.asOf = null;
  let content;
  try { content = await fn(fn === listPage ? undefined : arg || undefined); }
  catch (e) { content = [h('div', { class: 'empty' }, h('h2', {}, "This page didn't load"), h('p', {}, e.message), h('button', { class: 'btn main', onclick: start }, 'Try again'))]; }
  if (mine !== renderNo) return;
  const route = fn === listPage ? '' : page + '/' + (arg || '');
  $('#main').replaceChildren(...content.flat(9).filter(Boolean));
  document.title = (fn === listPage ? '' : { leaderboard: 'Leaderboard', submit: 'Submissions', rules: 'Rules', links: 'Other Links', panel: panelName(), account: 'Account' }[page] + ' | ') + 'Impossible Cube Challenges List';
  if (route !== lastRoute) { const m = $('#main'); m.classList.remove('fx'); void m.offsetWidth; m.classList.add('fx'); setTimeout(() => m.classList.remove('fx'), 600); }
  if (lastRoute !== null && route !== lastRoute) { scrollTo(0, 0); $('#main').focus({ preventScroll: true }); }
  lastRoute = route;
  if (page === 'level' && !S.openDialogs) { const l = S.levels.find(l => l.id === Number(arg)); if (l) openLevel(l); else history.replaceState(null, '', '#/'); }
}
function drawTop(page) {
  const items = [['', 'Main List'], ['leaderboard', 'Leaderboard'], ['submit', 'Submissions'], ['rules', 'Rules'], ['links', 'Other Links']];
  if (isStaff()) items.push(['panel', panelName()]);
  $('#nav').replaceChildren(...items.map(([p, t]) => h('a', { href: '#/' + p, 'aria-current': p === (page === 'level' ? '' : page) ? 'page' : null }, t, p === 'panel' && S.pending > 0 && h('span', { class: 'count', 'aria-label': `${S.pending} waiting` }, S.pending))));
  const on = $('#nav [aria-current]'); if (on) $('#nav').scrollLeft = on.offsetLeft - $('#nav').offsetLeft - 40;
  $('#who').replaceChildren(S.me ? h('a', { class: 'chip', href: '#/account' }, avatar(S.me.username), S.me.username, isStaff() && h('em', {}, isAdmin() ? 'ADMIN' : 'MOD')) : h('a', { class: 'btn main', href: '#/account' }, 'Log in'));
}
async function boot() {
  const b = await get('/boot');
  Object.assign(S, { me: b.me, today: b.today, first: b.first, setupCode: b.setupCode, staff: b.staff, pending: b.pending, rev: b.rev });
}
async function refresh() {
  try {
    await boot();
    if (S.openDialogs) { S.stale = true; return; }
    const page = location.hash.replace(/^#\/?/, '').split('/');
    drawTop(page[0] || '');
    if (S.softRefresh && ['', 'level'].includes(page[0] || '')) { S.stale = false; return await S.softRefresh(); }
    const typing = $('#main').contains(document.activeElement) && document.activeElement.matches('input,textarea,select');
    if (!typing && page[0] !== 'account' && !(page[0] === 'submit' && page[1] !== 'mine')) await render();
  } catch { /* offline for a moment: the next check tries again */ }
}
async function check() {
  if (document.hidden || !S.rev) return;
  try { if ((await get('/rev')).rev !== S.rev) await refresh(); } catch { /* same */ }
}
async function start() {
  try { await boot(); } catch (e) {
    $('#main').replaceChildren(h('div', { class: 'empty' }, h('h2', {}, "The site isn't ready"), h('p', {}, e.message), h('button', { class: 'btn main', onclick: start }, 'Try again')));
    return;
  }
  await render();
}
addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); render(); });
document.addEventListener('visibilitychange', check);
setInterval(check, 12000);
start();
