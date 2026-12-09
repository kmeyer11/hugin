import { parseYaml } from './yaml.js';
import { indexTool, scoreTool } from './search.js';
import { STRINGS } from './i18n.js';

const DATA_URL = 'data/tools.yaml';
const UNSORTED = 'usorteret';
const COLLECTIONS = 'frameworks';
const TYPES = ['web', 'repo', 'cli', 'extension', 'dataset'];
const COSTS = ['free', 'freemium', 'paid'];
const OPSEC = ['passive', 'semi', 'active'];
const SUGGESTIONS = { da: ['brugernavn', 'email', 'reverse image', 'whois', 'telefonnummer'], en: ['username', 'email', 'reverse image', 'whois', 'phone number'] };

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(`hugin.${key}`);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`hugin.${key}`, JSON.stringify(value));
    } catch {
      /* private mode: settings just won't persist */
    }
  },
};

const state = {
  lang: store.get('lang', 'da') === 'en' ? 'en' : 'da',
  favs: new Set(store.get('favs', [])),
  categories: [],
  tools: [],
  query: '',
  filters: { type: new Set(), cost: new Set(), opsec: new Set() },
  selected: 0,
  keyboard: false, // show the selection only once arrows are used, except in search
  visible: [],
  hitsShown: false,
};

const $ = (sel) => document.querySelector(sel);
const t = (key) => STRINGS[state.lang][key] ?? STRINGS.da[key] ?? key;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function starIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('class', 'star');
  path.setAttribute('d', 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9z');
  svg.append(path);
  return svg;
}

// ---------- data ----------

function safeUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function prepare(data) {
  const warnings = [];
  const categories = (Array.isArray(data.categories) ? data.categories : [])
    .filter((c) => c && c.id)
    .map((c) => ({ id: String(c.id), da: c.da || c.id, en: c.en || c.da || c.id, keywords: c.keywords || [] }));
  const byId = new Map(categories.map((c) => [c.id, c]));

  const seen = new Set();
  const tools = [];
  for (const raw of Array.isArray(data.tools) ? data.tools : []) {
    if (!raw || !raw.name) continue;
    const url = safeUrl(raw.url);
    if (!url) {
      warnings.push(`${raw.name}: ${t('badUrl')}`);
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    let category = raw.category ? String(raw.category) : UNSORTED;
    if (category !== UNSORTED && !byId.has(category)) {
      warnings.push(`${raw.name}: ${t('unknownCategory')} "${category}"`);
      category = UNSORTED;
    }
    const tool = {
      name: String(raw.name),
      url,
      category,
      type: TYPES.includes(raw.type) ? raw.type : null,
      cost: COSTS.includes(raw.cost) ? raw.cost : null,
      opsec: OPSEC.includes(raw.opsec) ? raw.opsec : null,
      account: raw.account === true,
      review: raw.review === true,
      desc: raw.desc ? String(raw.desc) : '',
      desc_en: raw.desc_en ? String(raw.desc_en) : '',
      tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    };
    tool.index = indexTool(tool, byId.get(category));
    tools.push(tool);
  }
  tools.sort((a, b) => a.name.localeCompare(b.name, 'da'));
  return { categories, tools, warnings };
}

async function load() {
  try {
    const res = await fetch(DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${DATA_URL}: HTTP ${res.status}`);
    const { categories, tools, warnings } = prepare(parseYaml(await res.text()));
    state.categories = categories;
    state.tools = tools;
    if (warnings.length) showError(`${t('dataWarnings')}\n${warnings.join('\n')}`);
  } catch (err) {
    showError(`${t('dataError')} ${err.message}`);
  }
  render();
}

function showError(message) {
  const box = $('#error');
  box.textContent = message;
  box.hidden = false;
}

// ---------- helpers ----------

const catName = (id) => {
  if (id === UNSORTED) return t('unsorted');
  const c = state.categories.find((x) => x.id === id);
  return c ? c[state.lang] : id;
};
const descOf = (tool) => (state.lang === 'en' ? tool.desc_en || tool.desc : tool.desc || tool.desc_en);
const host = (url) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const nTools = (n) => `${n} ${n === 1 ? t('tool') : t('tools')}`;
const countIn = (id) => state.tools.filter((x) => x.category === id).length;

function applyFilters(list) {
  const f = state.filters;
  return list.filter(
    (x) =>
      (!f.type.size || f.type.has(x.type)) &&
      (!f.cost.size || f.cost.has(x.cost)) &&
      (!f.opsec.size || f.opsec.has(x.opsec)),
  );
}

function route() {
  const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  if (hash === 'favoritter') return { view: 'favorites' };
  if (hash.startsWith('k/')) return { view: 'category', id: hash.slice(2) };
  return { view: 'home' };
}

function toggleFav(tool) {
  if (state.favs.has(tool.url)) state.favs.delete(tool.url);
  else state.favs.add(tool.url);
  store.set('favs', [...state.favs]);
  render({ keepFocus: true });
}

function openTool(tool) {
  window.open(tool.url, '_blank', 'noopener,noreferrer');
}

// ---------- rendering ----------

function badges(tool) {
  return h(
    'div',
    { class: 'badges' },
    tool.review && h('span', { class: 'badge new' }, t('new')),
    tool.type && h('span', { class: 'badge' }, t(`type.${tool.type}`)),
    tool.cost && h('span', { class: 'badge' }, t(`cost.${tool.cost}`)),
    tool.account && h('span', { class: 'badge' }, t('login')),
    tool.opsec && h('span', { class: `badge opsec-${tool.opsec}`, title: t(`opsecHelp.${tool.opsec}`) }, t(`opsec.${tool.opsec}`)),
  );
}

function favButton(tool) {
  const on = state.favs.has(tool.url);
  return h(
    'button',
    {
      type: 'button',
      class: `fav${on ? ' on' : ''}`,
      'aria-pressed': String(on),
      'aria-label': `${on ? t('unfav') : t('fav')}: ${tool.name}`,
      onclick: (e) => {
        e.preventDefault();
        toggleFav(tool);
      },
    },
    starIcon(),
  );
}

function toolItem(tool, i) {
  const selected = i === state.selected && (state.keyboard || state.query.trim() !== '');
  const desc = descOf(tool);
  return h(
    'li',
    { class: `tool card${selected ? ' selected' : ''}`, 'data-index': i },
    h(
      'div',
      { class: 'tool-head' },
      h('a', { class: 'tool-link', href: tool.url, target: '_blank', rel: 'noopener noreferrer' }, tool.name),
      favButton(tool),
    ),
    desc ? h('p', { class: 'tool-desc' }, desc) : h('p', { class: 'tool-desc empty' }, t('noDesc')),
    badges(tool),
    h('span', { class: 'tool-url' }, host(tool.url), state.query && tool.category ? ` · ${catName(tool.category)}` : ''),
  );
}

function filterBar() {
  const group = (key, values) =>
    h(
      'div',
      { class: 'filter-group', role: 'group', 'aria-label': t(`filter.${key}`) },
      h('span', { class: 'filter-label' }, t(`filter.${key}`)),
      values.map((v) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip${state.filters[key].has(v) ? ' on' : ''}${key === 'opsec' ? ` opsec-${v}` : ''}`,
            'aria-pressed': String(state.filters[key].has(v)),
            onclick: () => {
              const s = state.filters[key];
              if (s.has(v)) s.delete(v);
              else s.add(v);
              state.selected = 0;
              render({ keepFocus: true });
            },
          },
          t(`${key}.${v}`),
        ),
      ),
    );
  const any = Object.values(state.filters).some((s) => s.size);
  return h(
    'div',
    { class: 'filters' },
    group('type', TYPES),
    group('cost', COSTS),
    group('opsec', OPSEC),
    any &&
      h(
        'button',
        {
          type: 'button',
          class: 'chip clear',
          onclick: () => {
            Object.values(state.filters).forEach((s) => s.clear());
            render({ keepFocus: true });
          },
        },
        t('clearFilters'),
      ),
  );
}

function toolList(list) {
  state.visible = list;
  if (state.selected >= list.length) state.selected = Math.max(0, list.length - 1);
  if (!list.length) return h('p', { class: 'empty-state' }, t('noResults'));
  return h('ul', { class: 'tools cards', role: 'list' }, list.map((tool, i) => toolItem(tool, i)));
}

// The app is one page. The search box never moves; a search, a category or
// favorites show their tools below it, and only that list scrolls.

// Categories in the top bar, in data order. Directories of other tools are
// listed on the front page instead.
function navCategories() {
  const ids = state.categories.map((c) => c.id).filter((id) => id !== COLLECTIONS);
  return countIn(UNSORTED) ? [...ids, UNSORTED] : ids;
}

function topNav() {
  const r = route();
  const browsing = state.query.trim() === '';
  $('#topcats').replaceChildren(
    ...navCategories().map((id) => {
      const active = browsing && r.view === 'category' && r.id === id;
      return h('a', { href: `#/k/${encodeURIComponent(id)}`, class: active ? 'active' : null, 'aria-current': active ? 'page' : null }, catName(id));
    }),
  );
  const fav = document.querySelector('.favlink');
  const favActive = browsing && r.view === 'favorites';
  fav.classList.toggle('active', favActive);
  if (favActive) fav.setAttribute('aria-current', 'page');
  else fav.removeAttribute('aria-current');
}

function searchResults() {
  return state.tools
    .map((tool) => ({ tool, score: scoreTool(tool.index, state.query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name, 'da'))
    .map((x) => x.tool);
}

// Returns the fixed head (title, count, filters) and the scrolling list, or
// null when there is nothing to show.
function hits() {
  const r = route();
  const query = state.query.trim();
  let title;
  let all;
  if (query) {
    title = `${t('search')}: "${query}"`;
    all = searchResults();
  } else if (r.view === 'favorites') {
    title = t('favorites');
    all = state.tools.filter((x) => state.favs.has(x.url));
  } else if (r.view === 'category') {
    title = catName(r.id);
    all = state.tools.filter((x) => x.category === r.id);
  } else {
    return null;
  }
  const filtered = applyFilters(all);
  // Fade in only when the hits first appear, not on every keystroke.
  const fresh = state.hitsShown ? '' : ' fresh';
  return {
    head: h(
      'div',
      { class: `hits-head${fresh}` },
      h('div', { class: 'hits-title' }, h('h2', {}, title), h('span', { class: 'count', 'aria-live': query ? 'polite' : null }, `${filtered.length} / ${nTools(all.length)}`)),
      filterBar(),
    ),
    list: h('div', { class: `hits${fresh}` }, toolList(filtered)),
  };
}

function collections() {
  const list = state.tools.filter((x) => x.category === COLLECTIONS);
  if (!list.length) return null;
  return h(
    'section',
    { class: 'collections' },
    h('h2', { class: 'section-label' }, catName(COLLECTIONS)),
    h(
      'ul',
      { class: 'fav-grid', role: 'list' },
      list.map((tool) =>
        h(
          'li',
          { class: 'fav-card' },
          h('a', { href: tool.url, target: '_blank', rel: 'noopener noreferrer' }, tool.name),
          h('span', { class: 'tool-url' }, host(tool.url)),
          favButton(tool),
        ),
      ),
    ),
  );
}

function view() {
  state.visible = [];
  const found = hits();
  state.hitsShown = Boolean(found);
  return [
    h(
      'section',
      { class: 'hero' },
      h('div', { class: 'kicker' }, `${t('kicker')} · ${nTools(state.tools.length)} · ${navCategories().length} ${t('categories').toLowerCase()}`),
      h('div', { id: 'search-slot', class: 'hero-search' }),
      !found &&
        h(
          'div',
          { class: 'suggestions' },
          h('span', {}, t('try')),
          SUGGESTIONS[state.lang].map((s) => h('button', { type: 'button', class: 'pill', onclick: () => setQuery(s) }, s)),
        ),
    ),
    found && found.head,
    h(
      'div',
      { class: `scroller${found ? ' with-hits' : ''}` },
      found ? found.list : [!state.tools.length && h('p', { class: 'empty-state' }, t('emptyData')), collections()],
    ),
  ];
}

const scroller = () => $('.scroller');

function render({ keepFocus = false } = {}) {
  const input = $('#q');
  const hadFocus = document.activeElement === input;
  const caret = input.selectionStart;
  const scrolled = scroller()?.scrollTop ?? 0;

  // Park the search box outside <main> so replacing the view does not destroy it.
  document.body.append($('#search'));
  $('#search').hidden = true;
  $('#main').replaceChildren(...view().filter(Boolean));
  $('#search-slot').append($('#search'));
  $('#search').hidden = false;
  topNav();

  // Toggling a filter or a favorite keeps the list where it was.
  if (keepFocus) scroller().scrollTop = scrolled;
  if (hadFocus) {
    input.focus();
    if (caret !== null) input.setSelectionRange(caret, caret);
  }
  $('#fav-count').textContent = state.favs.size;
  $('#footer-status').textContent = `${t('footer')} · ${nTools(state.tools.length)}`;
  if (!keepFocus) state.selected = Math.min(state.selected, Math.max(0, state.visible.length - 1));
  scrollSelectedIntoView();
}

function scrollSelectedIntoView() {
  const el = document.querySelector('.tool.selected');
  if (el && document.activeElement === $('#q')) el.scrollIntoView({ block: 'nearest' });
}

// There are two pages: home, and the list page (a category, favorites or
// search results). A search always covers every tool, so typing drops the
// category from the URL; leaving the search goes back home.
const HOME_URL = location.pathname;

function goHome() {
  state.query = '';
  state.selected = 0;
  state.keyboard = false;
  $('#q').value = '';
  if (route().view !== 'home') history.pushState(null, '', `${HOME_URL}#/`);
  render();
  scroller().scrollTop = 0;
}

function setQuery(q) {
  state.query = q;
  state.selected = 0;
  $('#q').value = q;
  render();
  $('#q').focus();
}

function applyLang() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => (el.placeholder = t(el.dataset.i18nPlaceholder)));
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang)));
  document.querySelector('.brand').setAttribute('aria-label', `Hugin – ${t('home')}`);
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
}

// ---------- events ----------

function isTyping(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

function moveSelection(delta) {
  if (!state.visible.length) return;
  if (!state.keyboard && !state.query.trim()) {
    state.keyboard = true;
    delta = 0;
  }
  state.selected = (state.selected + delta + state.visible.length) % state.visible.length;
  document.querySelectorAll('.tool').forEach((el) => el.classList.toggle('selected', Number(el.dataset.index) === state.selected));
  const el = document.querySelector('.tool.selected');
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const input = $('#q');
  const typing = isTyping(document.activeElement);
  if (e.key === '/' && !typing) {
    e.preventDefault();
    input.focus();
    input.select();
    return;
  }
  // Esc always starts a new search: clear everything and put the caret in the box.
  if (e.key === 'Escape') {
    e.preventDefault();
    goHome();
    input.focus();
    return;
  }
  if (typing && document.activeElement !== input) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!state.visible.length) return;
    e.preventDefault();
    moveSelection(e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && [input, document.body, $('#main')].includes(document.activeElement)) {
    const tool = state.visible[state.selected];
    if (tool && (state.keyboard || state.query.trim())) {
      e.preventDefault();
      openTool(tool);
    }
  } else if ((e.key === 'f' || e.key === 'F') && !typing) {
    const tool = state.visible[state.selected];
    if (tool && state.keyboard) toggleFav(tool);
  }
}

function init() {
  applyLang();
  const input = $('#q');
  // ?q=... lets a browser keyword search or a link open straight on results.
  const initial = new URLSearchParams(location.search).get('q');
  if (initial) {
    state.query = initial;
    input.value = initial;
  }
  input.addEventListener('input', () => {
    state.query = input.value;
    state.selected = 0;
    if (state.query.trim() && route().view !== 'home') history.replaceState(null, '', `${HOME_URL}#/`);
    render();
  });
  document.addEventListener('keydown', onKey);
  // Clicking the logo while searching keeps the same hash, so no hashchange fires.
  document.querySelector('.brand').addEventListener('click', (e) => {
    e.preventDefault();
    goHome();
  });
  window.addEventListener('hashchange', () => {
    state.selected = 0;
    state.keyboard = false;
    if (state.query) {
      state.query = '';
      input.value = '';
    }
    render();
    $('#main').focus({ preventScroll: true });
    scroller().scrollTop = 0;
  });
  document.querySelectorAll('[data-lang]').forEach((b) =>
    b.addEventListener('click', () => {
      state.lang = b.dataset.lang;
      store.set('lang', state.lang);
      applyLang();
      render();
    }),
  );
  load();
}

init();
