// Second Brain Universe: the vault as a black-hole star map, inside Obsidian.
// Every note is a star, every link a line, and the top-level folders are the clusters.
// The renderer lives in engine/ (prototype.html, accretion.js, lensing.js, sky.js). This file
// reads the vault, renders each note with markdown-it, and shows one self-contained page in an
// iframe. The page is rebuilt when notes change, and when the engine files change on disk.
// Nothing leaves the computer.
const { Plugin, ItemView, Notice, normalizePath } = require('obsidian');
const posix = require('path').posix;

const VIEW_TYPE = 'second-brain-universe';
const MAX_NOTES = 800;
const ENGINE_FILES = ['prototype.html', 'accretion.js', 'lensing.js', 'sky.js', 'markdown-it.umd.min.js'];

// Runs inside the map page before its own script: Obsidian handles note links, web links
// open in the browser, and errors reach the plugin's debug.log.
const BRIDGE = `<script>(() => {
  const post = message => parent.postMessage(Object.assign({sbu: true}, message), '*');
  addEventListener('click', event => {
    const link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    if (href.startsWith('obsidian://')) {
      event.preventDefault(); event.stopPropagation();
      try { post({type: 'open', file: new URL(href).searchParams.get('file')}); } catch {}
    } else if (/^(https?:|mailto:)/i.test(href)) {
      event.preventDefault(); event.stopPropagation();
      post({type: 'external', url: href});
    }
  }, true);
  addEventListener('error', event => post({type: 'log', level: 'error', text: event.message + ' (line ' + event.lineno + ')'}));
  const consoleError = console.error.bind(console);
  console.error = (...parts) => { post({type: 'log', level: 'error', text: parts.map(p => p && p.stack ? p.stack : String(p)).join(' ')}); consoleError(...parts); };
})();</script>`;

class MapView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.frame = null;
    this.dirty = true;
    this.timer = null;
    this.building = false;
    this.again = false;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Second Brain'; }
  getIcon() { return 'orbit'; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('sbu-map');
    this.frame = this.contentEl.createEl('iframe', {cls: 'sbu-frame', attr: {title: 'Second Brain map', allow: 'fullscreen'}});
    this.registerDomEvent(window, 'message', event => this.onMessage(event));
    this.plugin.views.add(this);
    await this.rebuild();
  }

  async onClose() {
    this.plugin.views.delete(this);
    clearTimeout(this.timer);
    this.frame?.remove();
    this.frame = null;
  }

  shown() {
    const el = this.contentEl;
    return !!this.frame && el.isConnected && el.offsetParent !== null && el.clientWidth > 0;
  }

  // Notes changed: rebuild soon if the map is on screen, otherwise the next time it is shown.
  markDirty() { this.dirty = true; this.schedule(1500); }
  schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.dirty && this.shown()) this.rebuild(); }, delay);
  }

  async rebuild() {
    if (!this.frame) return;
    if (this.building) { this.again = true; return; }
    this.building = true;
    this.dirty = false;
    try {
      const html = await this.plugin.buildPage();
      if (this.frame) this.frame.srcdoc = html;
    } catch (error) {
      console.error('Second Brain: could not build the map', error);
      this.plugin.log('error', 'build: ' + (error?.stack || error));
      if (this.frame) this.frame.srcdoc = errorPage(error);
    } finally {
      this.building = false;
      if (this.again) { this.again = false; this.rebuild(); }
    }
  }

  onMessage(event) {
    if (!this.frame || event.source !== this.frame.contentWindow) return;
    const message = event.data;
    if (!message || message.sbu !== true) return;
    if (message.type === 'open') this.plugin.openNote(message.file);
    else if (message.type === 'external' && /^(https?:|mailto:)/i.test(String(message.url))) window.open(message.url);
    else if (message.type === 'log') this.plugin.log(message.level, String(message.text).slice(0, 4000));
  }
}

module.exports = class SecondBrainUniverse extends Plugin {
  async onload() {
    this.views = new Set();
    this.engine = null;
    this.engineGeneration = 0;
    this.engineDir = normalizePath(`${this.manifest.dir}/engine`);
    document.body.classList.add('second-brain-enabled');
    this.register(() => document.body.classList.remove('second-brain-enabled'));
    this.registerView(VIEW_TYPE, leaf => new MapView(leaf, this));
    this.addRibbonIcon('orbit', 'Open Second Brain', () => this.openMap());
    this.addCommand({id: 'open-universe', name: 'Open Second Brain', callback: () => this.openMap()});
    this.addCommand({id: 'rebuild-map', name: 'Rebuild the map', callback: () => this.views.forEach(view => view.rebuild())});

    const notesChanged = file => {
      if (file && 'extension' in file && !/^(md|markdown)$/i.test(file.extension)) return;
      this.views.forEach(view => view.markDirty());
    };
    for (const name of ['create', 'modify', 'delete', 'rename']) this.registerEvent(this.app.vault.on(name, notesChanged));
    const maybeShown = () => this.views.forEach(view => { if (view.dirty) view.schedule(150); });
    this.registerEvent(this.app.workspace.on('active-leaf-change', maybeShown));
    this.registerEvent(this.app.workspace.on('layout-change', maybeShown));

    this.watchEngine();
    this.app.workspace.onLayoutReady(() => this.openMap());
  }

  onunload() { this.app.workspace.detachLeavesOfType(VIEW_TYPE); }

  async openMap() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({type: VIEW_TYPE, active: true});
    }
    this.app.workspace.revealLeaf(leaf);
  }

  async openNote(stem) {
    if (typeof stem !== 'string' || !stem) return;
    const vault = this.app.vault;
    const file = vault.getAbstractFileByPath(stem + '.md') || vault.getAbstractFileByPath(stem + '.markdown')
      || this.app.metadataCache.getFirstLinkpathDest(stem, '');
    if (!file) { new Notice('Second Brain: note not found: ' + stem); return; }
    await this.app.workspace.getLeaf('tab').openFile(file);
  }

  // New engine files (install.sh copies them here) redraw the open map. The plugin checks their
  // modified times every 2 s: fs.watch events did not reach it inside Obsidian (2026-11-21).
  watchEngine() {
    let last = null;
    const check = async () => {
      try {
        const stats = await Promise.all(ENGINE_FILES.map(name => this.app.vault.adapter.stat(`${this.engineDir}/${name}`)));
        const key = stats.map(stat => (stat ? `${stat.mtime}:${stat.size}` : '-')).join(',');
        if (last !== null && key !== last) {
          this.engineGeneration++;
          this.engine = null;
          this.views.forEach(view => view.rebuild());
        }
        last = key;
      } catch { /* checked again in 2 s */ }
    };
    check();
    this.registerInterval(window.setInterval(check, 2000));
  }

  async loadEngine() {
    if (this.engine) return this.engine;
    const generation = this.engineGeneration;
    const read = name => this.app.vault.adapter.read(`${this.engineDir}/${name}`);
    const [page, accretion, lensing, sky, markdownSource] = await Promise.all(ENGINE_FILES.map(read));
    const module = {exports: {}};
    new Function('module', 'exports', 'define', markdownSource)(module, module.exports, undefined);
    const engine = {page, accretion, lensing, sky, markdownit: module.exports};
    // keep it only if the files did not change while they were being read
    if (generation === this.engineGeneration) this.engine = engine;
    return engine;
  }

  async buildPage() {
    const engine = await this.loadEngine();
    const graph = await buildGraph(this.app, engine.markdownit, {owner: this.app.vault.getName(), max: MAX_NOTES});
    return assemble(engine, graph);
  }

  async log(level, text) {
    const line = `${new Date().toISOString()} ${level} ${text}\n`;
    const path = `${this.manifest.dir}/debug.log`;
    try {
      const adapter = this.app.vault.adapter;
      const old = (await adapter.exists(path)) ? await adapter.read(path) : '';
      await adapter.write(path, (old.length > 60000 ? old.slice(-30000) : old) + line);
    } catch { /* logging must never break the map */ }
  }
};

// ---- the page: the engine's prototype with the graph, renderer and bridge filled in ----
function assemble(engine, graph) {
  const owner = String(graph.owner ?? 'Second Brain')
    .replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
  const data = JSON.stringify({nodes: graph.nodes, edges: graph.edges, regions: graph.regions}).replace(/</g, '\\u003c');
  return engine.page
    .replace('<head>', () => '<head>' + BRIDGE)
    .replace('@@GRAPH@@', () => data)
    .replace('@@LENSING@@', () => `${engine.accretion}\n${engine.lensing}`)
    .replace('@@SKY@@', () => engine.sky)
    .replace('@@OWNER@@', () => owner);
}

function errorPage(error) {
  const text = String(error?.stack || error).replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'})[c]);
  return `<body style="background:#030303;color:#ddd;font:14px -apple-system,sans-serif;padding:40px"><h2>Could not build the map</h2><pre style="white-space:pre-wrap">${text}</pre></body>`;
}

// ---- the graph: the same rules as scripts/import-markdown.mjs, reading through Obsidian ----
async function buildGraph(app, markdownit, {owner, max}) {
  const files = app.vault.getMarkdownFiles()
    .filter(file => !file.path.split('/').some(part => part.startsWith('.') || part === 'node_modules' || part === 'dist'))
    .filter(file => file.stat.size <= 1_000_000)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (!files.length) throw new Error('No notes found in this vault.');

  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  const field = (front, name) => (front.match(new RegExp(`^${name}:\\s*(.+)$`, 'mi')) || [])[1]?.trim().replace(/^["']|["']$/g, '');
  const notes = [];
  for (const file of files) {
    const rel = file.path;
    let text = (await app.vault.cachedRead(file)).replace(/^﻿/, '');
    const fm = text.match(frontMatter);
    const front = fm ? fm[1] : '';
    if (fm) text = text.slice(fm[0].length);
    const heading = text.match(/^# +(.+?)\s*#*\s*$/m);
    if (heading) text = text.slice(0, heading.index) + text.slice(heading.index + heading[0].length);
    const stem = rel.replace(/\.(md|markdown)$/i, '');
    const base = stem.split('/').pop();
    const title = (field(front, 'title') || heading?.[1] || base.replace(/[-_]+/g, ' ')).replace(/\[\[|\]\]/g, '').trim();
    const dated = ['updated', 'modified', 'date'].map(k => field(front, k)).find(v => /^\d{4}-\d{2}-\d{2}/.test(v || ''));
    notes.push({rel, stem, base, title, body: text, folder: rel.includes('/') ? rel.split('/')[0] : 'Notes',
      modified: file.stat.mtime, updated: (dated || new Date(file.stat.mtime).toISOString()).slice(0, 10)});
  }

  // lookup tables (first note wins on duplicates)
  const keyed = new Map();
  const addKey = (k, i) => { k = k.toLowerCase(); if (!keyed.has(k)) keyed.set(k, i); };
  notes.forEach((n, i) => { addKey(n.stem, i); addKey(n.base, i); addKey(n.title, i); });
  const lookup = name => keyed.get(name.trim().toLowerCase().replace(/\.(md|markdown)$/, ''));

  // markdown rendering (raw HTML in notes is escaped, never passed through)
  const md = markdownit({html: false, linkify: false});
  md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i].content);
  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (token.tag === 'h2' || token.tag === 'h3') {
      const inline = tokens[idx + 1];
      const text = (inline?.children || []).filter(c => c.type === 'text' || c.type === 'code_inline').map(c => c.content).join('').trim() || 'Section';
      token.attrSet('id', `idea-${env.ideas.length}`);
      env.ideas.push(text.slice(0, 140));
    }
    return self.renderToken(tokens, idx, options);
  };
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href') || '';
    token.attrs = [];
    let target;
    if (href.startsWith('note:')) target = Number(href.slice(5));
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('#')) {
      try {
        const path = decodeURIComponent(href.split('#')[0]);
        if (path) target = lookup(posix.normalize(posix.join(posix.dirname(env.rel), path)));
      } catch { /* bad escape: leave as plain link */ }
    }
    if (notes[target]) {
      token.attrSet('href', '#');
      token.attrSet('data-page', String(target));
      if (target !== env.index) env.edges.add([Math.min(env.index, target), Math.max(env.index, target)].join(','));
    } else if (/^(https?:|mailto:)/i.test(href)) {
      token.attrSet('href', href); token.attrSet('target', '_blank'); token.attrSet('rel', 'noopener');
    } else token.attrSet('href', '#');
    return self.renderToken(tokens, idx, options);
  };

  const outsideCode = (text, fn) => {
    let fenced = false;
    return text.split('\n').map(line => {
      if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return line; }
      return fenced ? line : line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : fn(part))).join('');
    }).join('\n');
  };
  const wikiLinks = text => outsideCode(text, line => line
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/\[\[([^\]|#]+?)(?:#[^\]|]*)?\\?(?:\|([^\]]*))?\]\]/g, (m, target, alias) => {
      const label = (alias || target).replace(/[[\]]/g, '').trim();
      const found = lookup(target);
      return found === undefined ? label : `[${label}](note:${found})`;
    }));

  const edgeSet = new Set();
  let rendered = notes.map((note, index) => {
    const env = {rel: note.rel, index, edges: edgeSet, ideas: []};
    const html = md.render(wikiLinks(note.body), env);
    return {note, html, ideas: env.ideas};
  });

  // keep the most connected notes if the vault is huge
  let edges = [...edgeSet].map(e => e.split(',').map(Number));
  if (rendered.length > max) {
    const degree = new Array(rendered.length).fill(0);
    edges.forEach(([a, b]) => { degree[a]++; degree[b]++; });
    const keep = rendered.map((_, i) => i)
      .sort((a, b) => degree[b] - degree[a] || rendered[b].note.modified - rendered[a].note.modified)
      .slice(0, max).sort((a, b) => a - b);
    const remap = new Map(keep.map((old, i) => [old, i]));
    rendered = keep.map(i => rendered[i]);
    edges = edges.filter(([a, b]) => remap.has(a) && remap.has(b)).map(([a, b]) => [remap.get(a), remap.get(b)]);
    rendered.forEach(r => { r.html = r.html.replace(/data-page="(\d+)"/g, (m, n) => remap.has(Number(n)) ? `data-page="${remap.get(Number(n))}"` : 'data-page=""'); });
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  // clusters: top-level folders, at most six
  const slots = [
    {center: [-0.86, -0.04, -0.23], spread: [0.21, 0.22, 0.20], density: 850},
    {center: [0.76, 0.47, 0.02], spread: [0.20, 0.20, 0.16], density: 740},
    {center: [0.06, 0.18, 0.12], spread: [0.26, 0.23, 0.24], density: 1350},
    {center: [-0.44, -0.63, 0.04], spread: [0.25, 0.25, 0.18], density: 1030},
    {center: [0.72, -0.39, -0.20], spread: [0.26, 0.22, 0.21], density: 920},
    {center: [-0.50, 0.63, -0.17], spread: [0.18, 0.16, 0.15], density: 460},
  ];
  const counts = new Map();
  rendered.forEach(r => counts.set(r.note.folder, (counts.get(r.note.folder) || 0) + 1));
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
  const keepFolders = ranked.length > 6 ? ranked.slice(0, 5) : ranked;
  const regionOf = folder => keepFolders.includes(folder) ? folder : 'Other';
  const regionNames = ranked.length > 6 ? [...keepFolders, 'Other'] : keepFolders;
  const regions = Object.fromEntries(regionNames.map((name, i) => [name, structuredClone(slots[i])]));

  let seed = 19;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const degree = new Array(rendered.length).fill(0);
  edges.forEach(([a, b]) => { degree[a]++; degree[b]++; });
  const vaultName = app.vault.getName();
  const nodes = rendered.map(({note, html, ideas}, i) => {
    const region = regionOf(note.folder);
    const r = regions[region];
    return {
      title: note.title, category: 'Note', region, path: note.rel,
      url: `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(note.stem)}`,
      status: 'unknown',
      updated: note.updated, modified: Math.round(note.modified), html, ideas, degree: degree[i],
      position: r.center.map((c, k) => +(c + (rand() * 2.2 - 1.1) * r.spread[k]).toFixed(4)),
    };
  });
  return {owner, nodes, edges, regions};
}

module.exports.buildGraph = buildGraph;
module.exports.assemble = assemble;
