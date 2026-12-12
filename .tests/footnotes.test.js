const assert = require('node:assert/strict');
const test = require('node:test');
const marked = require('../src/js/marked.min');
const preview = require('../src/js/modules/preview-mermaid');
const footnotes = require('../src/js/modules/footnotes');
require('../src/js/qiita_marker').install(marked);
preview.installMarkedHtmlBreakFix(marked);

const renderer = new marked.Renderer();
renderer.listitem = preview.renderTaskListItem;
renderer.list = preview.renderTaskListContainer;
marked.setOptions({ renderer, breaks: true });
const render = source => footnotes.render(source, marked);

test('Number by first appearance, including adjacent and repeated references', () => {
    const html = render('first[^b][^a] repeat[^b] unknown[^z]\n\n[^a]: **A** and `B`\n[^b]: 脚注\n    続き\n[^c]: unused');
    assert.match(html, /id="fnref-1" href="#fn-1">1</);
    assert.match(html, /id="fnref-2" href="#fn-2">2</);
    assert.match(html, /id="fnref-1-2"/);
    assert.match(html, /href="#fnref-1-2"/);
    assert.match(html, /<li id="fn-1">脚注<br>続き/);
    assert.match(html, /<li id="fn-2"><strong>A<\/strong> and <code>B<\/code>/);
    assert.match(html, /unknown\[\^z\]/);
    assert.doesNotMatch(html, /unused/);
    assert.equal(render('first[^b]'), marked('first[^b]'));
});

test('Protect code, escapes, HTML attributes and ordinary reference links', () => {
    const src = ['```md', '[^b]: example', '[^a]', '```', '', '~~~', '[^a]', '~~~', '',
        '    [^a]', '', '`[^a]` \\[^a] [link][url] <i title="[^a]">text</i>', '',
        '[url]: /docs', '[^a]: not used'].join('\n');
    const html = render(src);
    assert.doesNotMatch(html, /footnote-ref|not used/);
    assert.match(html, /<code>\[\^a\]<\/code>/);
    assert.match(html, /href="\/docs">link/);
    assert.match(html, /\[\^b\]: example/);
});

test('Footnotes coexist with Note, tables and HTML break fix; definitions use inline markup only', () => {
    const html = render(':::note warn\n説明[^名前]\n:::\n\n<div>\nline\n</div>\n\n[^名前]: <b>text</b> [link](/docs)');
    assert.match(html, /note warn/);
    assert.match(html, /id="fnref-1"/);
    assert.match(html, /&lt;b&gt;text&lt;\/b&gt;/);
    assert.match(html, /href="\/docs"/);
    assert.doesNotMatch(html, /id="名前"|<div><br>/);
    assert.match(render('left | right\n---|---\nx[^a] | y\n\n[^a]: note'), /<td[^>]*>x<sup/);
});

test('Indented definitions are distinct; diagram contents never consume a footnote', () => {
    const html = render('a[^a] b[^b]\n\n[^a]: text\n  [^b]: next\n\n<div class="sequence">\nA->B: [^a]\n</div>');
    assert.match(html, /id="fn-2">next/);
    assert.match(html, /B: \[\^a\]/);
    assert.doesNotMatch(html, /href="#"/);
});

test('Bound definitions and preserve undefined labels without turning descriptions into URLs', () => {
    const defs = Array.from({ length: 501 }, (_, i) => `[^${i}]: n${i}`);
    const html = render('first[^0] last[^500]\n\n' + defs.join('\n'));
    assert.match(html, /first<sup/);
    assert.match(html, /last\[\^500\]/);
    assert.doesNotMatch(html, /href="n500"/);
});

test('Task items: read-only, tight/loose, nested, mixed and ordered, Note and quote', () => {
    const html = render('- [ ] todo\n  - [X] **done**\n- plain\n\n## Test\n\n1. [x] complete\n\n2. [ ] next\n\n:::note info\n- [x] item\n:::\n\n> - [ ] text');
    assert.equal((html.match(/class="task-list-item-checkbox" disabled/g) || []).length, 6);
    assert.equal((html.match(/disabled checked/g) || []).length, 3);
    assert.match(html, /<ol class="contains-task-list">/);
    assert.match(html, /<li class="task-list-item"><p><input/);
    assert.match(html, /<strong>done<\/strong>/);
    assert.match(html, /<li>plain<\/li>/);
});

test('No task controls in examples, inline code, ordinary links or malformed markers', () => {
    const src = '- [ ]**no space**\n- `[x]`\n- [a] test\n- [x](/docs)\n\n```\n- [ ] example\n```';
    assert.doesNotMatch(render(src), /task-list-item|<input/);
});