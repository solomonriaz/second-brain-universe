// Builds the graph from a small made-up vault. Run with: node --test tests/graph.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const load = Module._load;  // Obsidian only exists inside Obsidian
Module._load = (name, ...rest) => (name === 'obsidian' ? {Plugin: class {}, ItemView: class {}, Notice: class {}} : load(name, ...rest));
const {buildGraph, assemble} = require('../main.js');
const markdownit = require('../engine/markdown-it.umd.min.js');

function graph(notes, max = 800) {
  const files = Object.entries(notes).map(([path, text]) => ({path, text, stat: {size: text.length, mtime: Date.UTC(2026, 0, 2)}}));
  const vault = {getMarkdownFiles: () => files, cachedRead: async file => file.text, getName: () => 'Test'};
  return buildGraph({vault}, markdownit, {owner: 'Test', max});
}

test('links of every kind become lines on the map', async () => {
  const {nodes, edges} = await graph({
    'a.md': '[[b]], [[B note|an alias]] and ![[b]]',
    'b.md': '# B note\n[to c](folder/c%20d.md)',
    'folder/c d.md': '| x |\n|---|\n| [[a\\|in a table]] |',
  });
  assert.deepEqual(nodes.map(n => n.title), ['a', 'B note', 'c d']);
  assert.deepEqual(edges, [[0, 1], [0, 2], [1, 2]]);
  assert.match(nodes[2].html, /data-page="0">in a table</);
});

test('code is shown as it was written', async () => {
  const {nodes, edges} = await graph({'a.md': 'Write `[[b]]` or\n```\n[[b]]\n```\n', 'b.md': ''});
  assert.equal(nodes[0].html.match(/\[\[b\]\]/g).length, 2);
  assert.deepEqual(edges, []);
});

test('nothing in a note can run on the page or break the map', async () => {
  const {nodes, edges} = await graph({'a.md': '<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](note:99) [z](note:z) </script>'});
  assert.doesNotMatch(nodes[0].html, /<img|href="javascript|<\/script/);
  assert.deepEqual(edges, []);
  const page = assemble({page: '<head>@@GRAPH@@', accretion: '', lensing: '', sky: ''}, {owner: 'x', nodes: [{html: '</script>'}], edges: [], regions: {}});
  assert.ok(page.endsWith('"\\u003c/script>"}],"edges":[],"regions":{}}'));
});

test('a huge vault keeps its most connected notes, and their links still fit', async () => {
  const {nodes, edges} = await graph({'a.md': 'alone', 'b.md': '[[c]]', 'c.md': '[[d]] [[b]]', 'd.md': ''}, 2);
  assert.equal(nodes.length, 2);
  assert.deepEqual(edges, [[0, 1]]);
  for (const node of nodes) for (const [, page] of node.html.matchAll(/data-page="(\d+)"/g)) assert.ok(page < 2);
});

test('front matter gives the title and the date', async () => {
  const {nodes: [node]} = await graph({'x/a_b.md': '---\ntitle: "My [[title]]"\nupdated: 2025-12-24\n---\ntext'});
  assert.deepEqual([node.title, node.updated, node.region], ['My title', '2025-12-24', 'x']);
});
