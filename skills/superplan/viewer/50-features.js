// Health, screens, flows and the tour, recent work, asking, the menu, keyboard, start-up.
function openModal(...content) {
  const m = $('modal');
  m.hidden = false;
  m.dir = rtl() ? 'rtl' : 'ltr';
  $('modal-body').classList.remove('wide');
  clear($('modal-body')).append(el('button.btn.icon.close', { type: 'button', 'aria-label': t('ui.close'), onclick: closeModal }, '×'), ...content.flat().filter(Boolean));
  $('modal-body').scrollTop = 0;
}
function closeModal() { $('modal').hidden = true; }
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });

// ---- health -------------------------------------------------------------------------------------
function scoreRing(score, grade) {
  const r = 34, c = 2 * Math.PI * r;
  const s = svg('svg', { viewBox: '0 0 84 84', class: 'ring g-' + grade });
  s.append(svg('circle', { cx: 42, cy: 42, r, class: 'track' }), svg('circle', { cx: 42, cy: 42, r, class: 'value', 'stroke-dasharray': `${(score / 100) * c} ${c}`, transform: 'rotate(-90 42 42)' }));
  return el('div.ringwrap', s, el('div.ringtext', el('b', num(score)), el('span', grade)));
}
function showHealth(filter) {
  const h = G.health;
  if (!h) return;
  const active = typeof filter === 'string' ? filter : 'all';
  const list = h.findings.filter((f) => active === 'all' || (active === 'new' ? f.new : f.severity === active || f.category === active));
  const tabs = [['all', t('ui.all'), h.findings.length], ...SEV.map((s) => [s, t('health.severities.' + s), h.counts[s]])].filter(([k, , n]) => k === 'all' || n);
  if (h.baseline?.new) tabs.splice(1, 0, ['new', t('ui.newTab'), h.baseline.new]);
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString(numLocale()) : '');
  const cats = [...new Set(h.findings.map((f) => f.category))];
  const byRule = new Map();
  for (const f of list) (byRule.get(f.rule) || byRule.set(f.rule, []).get(f.rule)).push(f);
  openModal(
    el('div.health-top', scoreRing(h.score, h.grade),
      el('div', el('h2', t('ui.healthTitle')), el('p.lead', h.findings.length ? t('ui.healthLead') : t('ui.healthClean')), el('p.foot', t('ui.healthDisclaimer')),
        h.baseline && el('p.foot', t('ui.sinceBaseline', { date: day(h.baseline.savedAt), new: num(h.baseline.new), fixed: num(h.baseline.fixed), known: num(h.baseline.known) })),
        h.sources?.audit ? el('p.foot', t('ui.auditNote', { n: num(h.sources.audit), confirmed: num(h.sources.confirmed) })) : null,
        h.sources?.advisories ? el('p.foot', t('ui.advisoriesNote', { n: num(h.sources.advisories), date: day(h.sources.advisoriesAt) })) : null)),
    h.findings.length ? el('div.tabs',
      tabs.map(([k, name, n]) => el('button.tab' + (k === active ? '.on' : '') + (SEV.includes(k) ? '.sev-' + k : ''), { type: 'button', onclick: () => showHealth(k) }, name, el('b', num(n)))),
      cats.length > 1 ? cats.map((c) => el('button.tab' + (c === active ? '.on' : ''), { type: 'button', onclick: () => showHealth(c) }, t('health.categories.' + c))) : null) : null,
    [...byRule.values()].map((group) => el('div.rule-group', more(group, 3, (f) => findingCard(f)))),
    h.findings.length > 1 ? el('div.actions', el('button.btn', { type: 'button', onclick: () => copy(fixAll(list), t('ui.fixCopied', { agent: AGENT })) }, t('ui.fixAll', { agent: AGENT, n: num(list.filter((f) => !f.overflow).length) }))) : null);
  for (const b of document.querySelectorAll('#modal .f-file')) b.addEventListener('click', closeModal);
}
function fixAll(list) {
  const lines = [t('ui.fixAllIntro')];
  list.filter((f) => !f.overflow).forEach((f, i) => {
    const params = findingParams(f);
    lines.push(`${i + 1}. [${t('health.severities.' + f.severity)}] ${f.file || ''}${f.line ? ':' + f.line : ''} — ${t(`health.rules.${f.rule}.fix`, params)}`);
  });
  return lines.join('\n');
}

// ---- screens ------------------------------------------------------------------------------------
function allScreens() {
  const out = [];
  G.files.forEach((f, i) => { for (const s of f.sc || []) out.push({ i, s }); });
  return out.sort((a, b) => a.s.r.localeCompare(b.s.r));
}
function showScreens() {
  const list = allScreens();
  openModal(el('h2', t('ui.screens')), el('p.lead', list.length ? t('ui.screensLead') : t('ui.screensNone')),
    el('div.grid', list.map(({ i, s }) => el('button.tile', { type: 'button', onclick: () => { closeModal(); showScreen(i, s); } },
      el('span.r-title', { dir: 'auto' }, s.n || tx(G.files[i].n) || s.r), el('span.r-sub', code(s.r)), el('span.r-sub', { dir: 'auto' }, tx(G.files[i].d))))));
}
/** Everything behind one screen: the files it relies on, the endpoints it calls, the outside services. */
function showScreen(i, s) {
  const files = new Set(reach([i], 5).keys());
  const paths = new Set([...files].map((k) => G.files[k].p));
  const nodes = new Set();
  for (const x of G.xedges) {
    const ext = (id) => nodeById.get(id)?.kind === 'external';
    if (ext(x.to) && (paths.has(x.from) || [...files].some((k) => chain(G.files[k].node).includes(x.from)))) nodes.add(x.to);
    if (ext(x.from) && (paths.has(x.to) || [...files].some((k) => chain(G.files[k].node).includes(x.to)))) nodes.add(x.from);
  }
  if (S.board && !S.board.startsWith('t:') || !S.board) history.push({ board: S.board, sel: S.sel, trace: S.trace });
  S.trace = { title: t('ui.behind', { name: s.n || s.r }), note: t('ui.behindNote', { count: files.size - 1, n: num(files.size - 1) }), files, nodes };
  go('t:screen', { push: false, select: 'f:' + i });
}

// ---- flows and the tour -------------------------------------------------------------------------
let PLAY = null;
function showFlows() {
  const flows = G.flows || [];
  openModal(el('h2', t('ui.flows')), el('p.lead', flows.length ? t('ui.flowsLead') : t('ui.flowsNone', { agent: AGENT })),
    el('div.grid', G.tour?.length ? el('button.tile', { type: 'button', onclick: () => { closeModal(); startTour(); } }, el('span.r-title', t('ui.startTour')), el('span.r-sub', t('ui.nSteps', { count: G.tour.length, n: num(G.tour.length) }))) : null,
      flows.map((f) => el('button.tile', { type: 'button', onclick: () => { closeModal(); startFlow(f); } }, el('span.r-title', { dir: 'auto' }, tx(f.title)), el('span.r-sub', { dir: 'auto' }, tx(f.description)), el('span.r-sub', t('ui.nSteps', { count: f.steps.length, n: num(f.steps.length) }))))));
}
function startFlow(f) { play({ title: tx(f.title), steps: f.steps.map((s) => ({ ref: s.ref, note: s.note })) }); }
function startTour() { play({ title: t('ui.tour'), steps: G.tour.map((s) => ({ ref: s.ref, title: s.title, note: s.note })) }); store.set('toured.' + G.project.name, '1'); }
function play(p) { PLAY = { ...p, at: 0 }; step(0); }
function step(delta) {
  if (!PLAY) return;
  PLAY.at = Math.max(0, Math.min(PLAY.steps.length - 1, PLAY.at + delta));
  const s = PLAY.steps[PLAY.at];
  reveal(s.ref);
  const bar = clear($('player'));
  bar.hidden = false;
  bar.dir = rtl() ? 'rtl' : 'ltr';
  const last = PLAY.at === PLAY.steps.length - 1;
  bar.append(...[
    el('div.p-head', el('span.p-title', { dir: 'auto' }, PLAY.title), el('span.p-count', `${num(PLAY.at + 1)} / ${num(PLAY.steps.length)}`), el('button.btn.icon.small', { type: 'button', 'aria-label': t('ui.close'), onclick: stopPlay }, '×')),
    el('div.p-dots', PLAY.steps.map((_, k) => el('i' + (k === PLAY.at ? '.on' : k < PLAY.at ? '.done' : '')))),
    tx(s.title) ? el('div.p-step', { dir: 'auto' }, tx(s.title)) : null,
    el('div.p-note', { dir: 'auto' }, tx(s.note)),
    el('div.actions', el('button.btn', { type: 'button', disabled: PLAY.at === 0, onclick: () => step(-1) }, t('ui.prev')), el('button.btn.primary', { type: 'button', onclick: () => (last ? stopPlay() : step(1)) }, last ? t('ui.done') : t('ui.next')))].filter(Boolean));
  $('panel').hidden = true;
  setTimeout(() => S.sel && centerOn(S.sel), 30);
}
function stopPlay() { PLAY = null; $('player').hidden = true; }

// ---- recent work --------------------------------------------------------------------------------
function showRecent() {
  const tasks = G.recent?.tasks || [];
  openModal(el('h2', t('ui.recent')), el('p.lead', tasks.length ? t('ui.recentLead', { agent: AGENT }) : t('ui.recentNone')),
    tasks.map((task) => el('div.task',
      el('h3', { dir: 'auto' }, tx(task.title)),
      task.request && el('p.quote', { dir: 'auto' }, t('ui.youAsked'), ' ', tx(task.request)),
      el('p', { dir: 'auto' }, tx(task.summary)),
      task.items.map((it) => row({ onclick: () => { closeModal(); reveal(it.file || it.ref); } },
        el('span.badge.fresh', t(it.change === 'new' ? 'ui.new' : 'ui.changed')),
        el('span.r-title', it.file ? code(it.ref) : el('span', { dir: 'auto' }, tx(nodeById.get(it.ref)?.label) || it.ref)),
        el('span.r-sub', { dir: 'auto' }, tx(it.note)))))));
}

// ---- ask ----------------------------------------------------------------------------------------
let SERVER = null;      // { agent, name } when the map is served by serve.mjs and can pass questions on
function askPrompt(question) {
  const sel = S.sel && M.items.get(S.sel);
  const about = sel ? (sel.type === 'file' ? G.files[sel.file].p : sel.type === 'node' ? `${tx(nodeById.get(sel.node).label)} (${sel.node})` : sel.dir) : '';
  return t('ask.prompt', { question, about: about ? t('ask.about', { about }) : '', language: LOCALES[S.lang]?.meta?.englishName || 'English' });
}
function askAbout(name) { $('ask-in').value = t('ask.explain', { name }); $('ask-in').focus(); }
function mdLite(text) {
  const out = [];
  let list = null;
  const inline = (s) => s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((p) => (p.startsWith('`') ? code(p.slice(1, -1)) : p.startsWith('**') ? el('b', p.slice(2, -2)) : p));
  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();
    const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) { if (!list) out.push((list = el('ul', { dir: 'auto' }))); list.append(el('li', { dir: 'auto' }, inline(li[1]))); continue; }
    list = null;
    if (!line.trim()) continue;
    const hd = /^#{1,4}\s+(.*)$/.exec(line);
    out.push(hd ? el('h3', { dir: 'auto' }, hd[1]) : el('p', { dir: 'auto' }, inline(line)));
  }
  return out;
}
$('ask').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('ask-in').value.trim();
  if (!q) return;
  if (!SERVER?.ask) return copy(askPrompt(q), t('ask.copied', { agent: AGENT }));
  openModal(el('div.eyebrow', t('ask.asking', { agent: SERVER.name })), el('h2', { dir: 'auto' }, q), el('div.spinner'));
  try {
    const res = await fetch('api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: askPrompt(q) }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    const cards = (data.cards || []).filter((r) => fileIdx.has(r) || nodeById.has(r));
    openModal(el('div.eyebrow', t('ask.answerFrom', { agent: SERVER.name })), el('h2', { dir: 'auto' }, q), el('div.answer', mdLite(data.answer)),
      cards.length ? section(t('ask.cards'), cards.map((r) => (fileIdx.has(r) ? fileRow(fileIdx.get(r)) : nodeRow(r)))) : null);
    for (const b of document.querySelectorAll('#modal .row')) b.addEventListener('click', closeModal);
  } catch (err) {
    openModal(el('h2', t('ask.failed')), el('p.lead', { dir: 'auto' }, String(err.message || err)), el('div.actions', el('button.btn.primary', { type: 'button', onclick: () => copy(askPrompt(q), t('ask.copied', { agent: AGENT })) }, t('ask.copyInstead', { agent: AGENT }))));
  }
});

// ---- menu: language, theme, view, export --------------------------------------------------------
function applyTheme() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
function applyLanguage() {
  const meta = LOCALES[S.lang]?.meta || {};
  document.documentElement.lang = S.lang;
  document.documentElement.dir = meta.dir === 'rtl' ? 'rtl' : 'ltr';
  document.documentElement.style.setProperty('--font-ui', meta.fonts || '');
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  $('ask-in').placeholder = t(SERVER?.ask ? 'ask.placeholderLive' : 'ask.placeholder', { agent: SERVER?.name || AGENT });
  $('ask-go').textContent = t(SERVER?.ask ? 'ask.go' : 'ask.copy');
  $('b-menu').setAttribute('aria-label', t('ui.menu'));
  const h = G.health;
  const serious = h ? h.counts.high + h.counts.medium : 0;
  $('health-badge').textContent = h ? (serious ? num(serious) : '✓') : '';
  $('health-badge').className = h ? (h.counts.high ? 'sev-high' : h.counts.medium ? 'sev-medium' : 'ok') : '';
  $('b-recent').hidden = !G.recent?.tasks?.length;
  $('b-screens').hidden = !G.stats.screens;
}
function setLanguage(code) {
  S.lang = code; store.set('lang', code); SEARCH = null;
  applyLanguage(); render(); fit(false);
  if (S.sel) showPanel(S.sel); else showOverview();
}
function refreshText() { SEARCH = null; applyLanguage(); render(); fit(false); if (S.sel) showPanel(S.sel); else showOverview(); }

// ---- language settings --------------------------------------------------------------------------
function showLanguage() {
  const want = S.lang;
  const cover = want === G.lang || MAP_LANGS.includes(want) ? (G.coverage?.[want] ?? 100) : 0;
  const pick = (text, sub, on, onclick) => el('button.choice' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': on ? 'true' : 'false', onclick: () => { onclick(); showLanguage(); } }, el('b', { dir: 'auto' }, text), sub ? el('span', { dir: 'auto' }, sub) : null);
  const sysNames = { latn: '123', arab: '١٢٣', arabext: '۱۲۳', deva: '१२३', beng: '১২৩', thai: '๑๒๓' };
  const systems = LOCALES[S.lang]?.meta?.numerals || [];
  const prompt = t('lang.translatePrompt', { language: langNameHere(want), code: want });
  const defPrompt = t('lang.defaultPrompt', { language: langNameHere(want), code: want });
  const saved = SERVER?.settings?.language || null;
  const setDefault = async (code) => {
    try {
      const r = await fetch('api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: code }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || r.statusText);
      SERVER.settings = data.settings;
      toast(t('lang.saved'));
    } catch (err) { toast(t('lang.saveFailed') + ' ' + (err.message || '')); }
    showLanguage();
  };
  openModal(
    el('h2', t('lang.title')),
    el('p.lead', t('lang.lead')),

    el('h3', t('lang.interface')),
    el('div.choices', Object.entries(LOCALES).map(([c, l]) => pick(l.meta.name, l.meta.englishName !== l.meta.name ? l.meta.englishName : null, c === S.lang, () => setLanguage(c)))),

    el('h3', t('lang.mapText')),
    el('p.foot', t('lang.mapTextHint', { language: langNameHere(G.lang) })),
    el('div.choices',
      pick(t('lang.follow'), null, !S.clang || !MAP_LANGS.includes(S.clang), () => { S.clang = ''; store.set('clang', ''); refreshText(); }),
      MAP_LANGS.map((c) => pick(langName(c), c !== G.lang && G.coverage?.[c] != null && G.coverage[c] < 100 ? t('lang.partly', { percent: num(G.coverage[c]) }) : (c === G.lang ? t('lang.original') : null), S.clang === c, () => { S.clang = c; store.set('clang', c); refreshText(); }))),
    cover < 100 ? el('div.notice',
      el('p', cover ? t('lang.partlyNotice', { language: langNameHere(want), percent: num(cover) }) : t('lang.missingNotice', { language: langNameHere(want), original: langNameHere(G.lang) })),
      el('p.foot', t('lang.askAgent', { agent: AGENT })),
      el('div.prompt', { dir: 'auto' }, prompt),
      el('button.btn.primary', { type: 'button', onclick: () => copy(prompt, t('ui.fixCopied', { agent: AGENT })) }, t('lang.copyRequest', { agent: AGENT }))) : null,

    systems.length > 1 ? [
      el('h3', t('lang.numerals')),
      el('div.choices', systems.map((sys, i) => pick(sysNames[sys] || sys, null, S.numerals ? S.numerals === sys : i === 0, () => { S.numerals = sys; store.set('numerals', sys); refreshText(); }))),
    ] : null,

    el('h3', t('lang.newMaps')),
    SERVER?.settings ? [
      el('p.foot', t('lang.newMapsHint')),
      el('div.choices',
        pick(t('lang.asIWrite'), null, !saved, () => setDefault(null)),
        Object.entries(LOCALES).map(([c, l]) => pick(l.meta.name, null, saved === c, () => setDefault(c))),
        saved && !LOCALES[saved] ? pick(langName(saved), null, true, () => {}) : null),
    ] : [
      el('p.foot', t('lang.newMapsAsk', { agent: AGENT })),
      el('div.prompt', { dir: 'auto' }, defPrompt),
      el('button.btn', { type: 'button', onclick: () => copy(defPrompt, t('ui.fixCopied', { agent: AGENT })) }, t('lang.copyRequest', { agent: AGENT })),
    ],
  );
}

function mermaid() {
  const id = new Map([...M.items.keys()].map((k, i) => [k, 'n' + i]));
  const q = (s) => '"' + String(s).replace(/"/g, '#quot;').replace(/\n/g, ' ') + '"';
  const lines = [`flowchart ${rtl() ? 'RL' : 'LR'}`];
  for (const [k, it] of M.items) lines.push(`  ${id.get(k)}[${q(label(it))}]`);
  for (const e of EDGES) lines.push(`  ${id.get(e.from)} ${e.kinds.has('http') ? '-.->' : '-->'} ${id.get(e.to)}`);
  return lines.join('\n');
}
function toggleMenu() {
  const m = $('menu');
  if (!m.hidden) { m.hidden = true; return; }
  clear(m);
  m.dir = rtl() ? 'rtl' : 'ltr';
  const item = (text, onclick, on) => el('button.m-item' + (on ? '.on' : ''), { type: 'button', onclick: () => { m.hidden = true; onclick(); } }, text);
  m.append(...[
    el('div.m-label', t('ui.language')),
    Object.entries(LOCALES).map(([c, l]) => item(l.meta.name, () => setLanguage(c), c === S.lang)),
    item(t('lang.open'), showLanguage),
    el('div.m-label', t('ui.theme')),
    ['auto', 'light', 'dark'].map((th) => item(t('ui.themes.' + th), () => { S.theme = th; store.set('theme', th); applyTheme(); }, th === S.theme)),
    el('div.m-label', t('ui.view')),
    item(t('ui.plainView'), () => { S.dev = false; store.set('dev', '0'); SEARCH = null; render(); S.sel ? showPanel(S.sel) : showOverview(); }, !S.dev),
    item(t('ui.devView'), () => { S.dev = true; store.set('dev', '1'); SEARCH = null; render(); S.sel ? showPanel(S.sel) : showOverview(); }, S.dev),
    el('div.m-label', t('ui.export')),
    item(t('ui.copyMermaid'), () => copy(mermaid())),
    item(t('ui.downloadJson'), () => { const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(G, null, 2)], { type: 'application/json' })), download: 'superplan-graph.json' }); a.click(); }),
    item(t('ui.print'), () => window.print()),
    item(t('ui.shortcuts'), () => openModal(el('h2', t('ui.shortcuts')), el('div.keys', [['/', 'ui.search'], ['Esc', 'ui.back'], ['F', 'ui.fit'], ['H', 'ui.health'], ['S', 'ui.screens'], ['B', 'ui.files'], ['+ −', 'ui.zoom'], ['Enter', 'ui.lookInside']].map(([k, key]) => el('div', el('kbd', k), el('span', t(key)))))))].flat(), credit('credit'));
  m.hidden = false;
}
document.addEventListener('click', (e) => { if (!$('menu').hidden && !e.target.closest('#menu') && !e.target.closest('#b-menu')) $('menu').hidden = true; });

// ---- wiring -------------------------------------------------------------------------------------
const creditLink = credit(); creditLink.id = 'credit'; document.body.append(creditLink);
$('b-menu').onclick = toggleMenu;
$('b-search').onclick = openPalette;
$('b-health').onclick = () => showHealth();
$('b-screens').onclick = showScreens;
$('b-files').onclick = () => showFiles();
$('b-flows').onclick = showFlows;
$('b-recent').onclick = showRecent;
$('brand').onclick = () => { stopPlay(); go(''); };

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === 'Escape') {
    if (!$('palette').hidden) return closePalette();
    if (!$('modal').hidden) return closeModal();
    if (!$('menu').hidden) { $('menu').hidden = true; return; }
    if (typing) return e.target.blur();
    if (PLAY) return stopPlay();
    if (S.impact) { S.impact = null; render(); return; }
    if (S.sel) return select(null);
    return back();
  }
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); return openPalette(); }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || !$('modal').hidden || !$('palette').hidden) return;
  const k = e.key.toLowerCase();
  if (k === 'f') fit(true);
  else if (k === 'h') showHealth();
  else if (k === 's') showScreens();
  else if (k === 'b') showFiles();
  else if (k === '+' || k === '=') $('z-in').click();
  else if (k === '-') $('z-out').click();
  else if (e.key === 'Backspace') back();
  else if (PLAY && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) step((e.key === 'ArrowRight') === !rtl() ? 1 : -1);
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

(async function start() {
  applyTheme();
  applyLanguage();
  render();
  showOverview();
  if (window.innerWidth < 900) $('panel').hidden = true;
  fit(false);
  if (location.protocol.startsWith('http')) {
    try {
      const info = await (await fetch('api/info')).json();
      if (info.ask || info.settings) { SERVER = info; applyLanguage(); }
      // The server tells an open map when it has been rebuilt, so it reloads in place.
      const es = new EventSource('api/events');
      es.addEventListener('rebuilt', () => location.reload());
    } catch {}
  }
  if (G.tour?.length && !store.get('toured.' + G.project.name)) setTimeout(() => toast(t('ui.tourHint')), 900);
})();
