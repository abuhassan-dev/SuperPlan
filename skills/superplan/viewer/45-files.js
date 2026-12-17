// The file browser: every file in a folder tree on one side, the notes on the chosen file on the other.
const FB = { sel: null, q: '', only: false, open: null };

const fileNotesOf = (i) => findingsByFile.get(i) || [];
/** What marks a file as worth a look: a finding, a note the agent left, recent work, or a stale description. */
const fileHasNotes = (i) => fileNotesOf(i).length > 0 || notesByRef.has(G.files[i].p) || recentByFile.has(i) || !!G.files[i].review;

/** Folders and files as a tree: { dirs: Map(name -> node), files: [idx], path }. */
function fileTree(idxs) {
  const root = { dirs: new Map(), files: [], path: '' };
  for (const i of idxs) {
    const parts = G.files[i].p.split('/');
    let at = root;
    for (const name of parts.slice(0, -1)) {
      if (!at.dirs.has(name)) at.dirs.set(name, { dirs: new Map(), files: [], path: at.path ? at.path + '/' + name : name });
      at = at.dirs.get(name);
    }
    at.files.push(i);
  }
  return root;
}
const treeFiles = (n) => [...n.files, ...[...n.dirs.values()].flatMap(treeFiles)];

function showFiles(sel) {
  if (typeof sel === 'number') FB.sel = sel;
  if (!FB.open) {
    // Small projects open fully; large ones start folded at the top level.
    FB.open = new Set();
    if (G.files.length <= 80) for (const f of G.files) { const p = f.p.split('/'); for (let k = 1; k < p.length; k++) FB.open.add(p.slice(0, k).join('/')); }
  }
  if (FB.sel != null) { const p = G.files[FB.sel].p.split('/'); for (let k = 1; k < p.length; k++) FB.open.add(p.slice(0, k).join('/')); }

  const tree = el('div.fb-tree', { role: 'tree' });
  const detail = el('div.fb-detail');
  const filter = el('input.fb-filter', { type: 'search', dir: 'auto', placeholder: t('ui.filesFilter'), value: FB.q, 'aria-label': t('ui.filesFilter') });
  const only = el('button.tab' + (FB.only ? '.on' : ''), { type: 'button', 'aria-pressed': String(FB.only) }, t('ui.filesOnlyNoted'), el('b', num(G.files.filter((_, i) => fileHasNotes(i)).length)));

  const mark = (idxs) => {
    const list = idxs.flatMap(fileNotesOf).filter((f) => !f.overflow);
    const w = worst(list);
    if (w) return el('span.fb-mark.sev-' + w, num(list.length));
    return idxs.some(fileHasNotes) ? el('span.fb-mark.noted', '•') : null;
  };
  const paintTree = () => {
    const q = FB.q.trim().toLowerCase();
    const shown = G.files.map((_, i) => i).filter((i) => (!FB.only || fileHasNotes(i)) && (!q || G.files[i].p.toLowerCase().includes(q) || String(tx(G.files[i].n) || '').toLowerCase().includes(q)));
    clear(tree);
    if (!shown.length) { tree.append(el('p.lead', t('ui.noResults'))); return; }
    const draw = (node, depth) => {
      const out = [];
      for (const [name, dir] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        const open = !!q || FB.only || FB.open.has(dir.path);
        out.push(el('button.fb-row.fb-dir' + (open ? '.open' : ''), { type: 'button', role: 'treeitem', 'aria-expanded': String(open), style: `--d:${depth}`, onclick: () => { FB.open.has(dir.path) ? FB.open.delete(dir.path) : FB.open.add(dir.path); paintTree(); } },
          el('span.fb-caret', '›'), code(name, 'fb-name'), mark(treeFiles(dir))));
        if (open) out.push(...draw(dir, depth + 1));
      }
      for (const i of node.files.sort((a, b) => fileName(G.files[a]).localeCompare(fileName(G.files[b])))) {
        out.push(el('button.fb-row.fb-file' + (i === FB.sel ? '.on' : ''), { type: 'button', role: 'treeitem', 'aria-selected': String(i === FB.sel), style: `--d:${depth}`, title: G.files[i].p, onclick: () => { FB.sel = i; paintTree(); paintDetail(); } },
          el('span.fb-caret'), code(fileName(G.files[i]), 'fb-name'), mark([i])));
      }
      return out;
    };
    tree.append(...draw(fileTree(shown), 0));
  };
  const paintDetail = () => {
    clear(detail);
    detail.scrollTop = 0;
    if (FB.sel == null) { detail.append(el('p.lead.fb-empty', t('ui.filesPick'))); return; }
    const i = FB.sel, f = G.files[i], fl = fileNotesOf(i), rec = recentByFile.get(i), node = nodeById.get(f.node);
    const real = fl.filter((x) => !x.overflow);
    detail.append(...[
      el('div.eyebrow', node ? tx(node.label) : (f.lang || f.cat)),
      el('h2', { dir: 'auto' }, tx(f.n) || fileName(f)),
      el('p.lead', { dir: 'auto' }, tx(f.d) || t('ui.noDescription')),
      el('div.pathline', code(f.p), el('button.btn.small.ghost', { type: 'button', onclick: () => copy(f.p) }, t('ui.copy')), el('a.btn.small.ghost', { href: editorUrl(f.p) }, t('ui.openInEditor'))),
      statLine([[t('ui.stat.lines'), f.lines], [t('ui.usedBy'), IN[i].length], [t('ui.uses'), OUT[i].length], [t('ui.stat.endpoints'), f.rt?.length], [t('ui.stat.screens'), f.sc?.length]]),
      el('div.actions',
        el('button.btn.primary', { type: 'button', onclick: () => { closeModal(); reveal(i); } }, t('ui.showOnMap')),
        real.length > 1 ? el('button.btn', { type: 'button', onclick: () => copy(fixAll(real), t('ui.fixCopied', { agent: AGENT })) }, t('ui.fixAll', { agent: AGENT, n: num(real.length) })) : null),
      el('h3', t('ui.fileNotes'), real.length ? el('span.fb-count', num(real.length)) : null),
      rec && el('div.note.fresh', el('b', t(rec.change === 'new' ? 'ui.new' : 'ui.changed')), ' ', el('span', { dir: 'auto' }, tx(rec.note))),
      (notesByRef.get(f.p) || []).map((x) => el('div.note', { dir: 'auto' }, tx(x.note))),
      f.review && el('div.note', { dir: 'auto' }, t('ui.needsReview')),
      [...fl].sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity) || (a.line || 0) - (b.line || 0)).map((x) => findingCard(x, { withFile: false })),
      fileHasNotes(i) ? null : el('div.fb-clean', t('ui.fileClean')),
    ].flat().filter(Boolean));
  };

  filter.addEventListener('input', () => { FB.q = filter.value; paintTree(); });
  only.addEventListener('click', () => { FB.only = !FB.only; only.classList.toggle('on', FB.only); only.setAttribute('aria-pressed', String(FB.only)); paintTree(); });
  openModal(el('h2', t('ui.files')), el('p.lead', t('ui.filesLead')), el('div.fb-bar', filter, only), el('div.fb', tree, detail));
  $('modal-body').classList.add('wide');
  paintTree();
  paintDetail();
  tree.querySelector('.fb-file.on')?.scrollIntoView({ block: 'nearest' });
}
