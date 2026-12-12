const test = require('node:test');
const assert = require('node:assert/strict');
const { gunzipSync } = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { packEngine } = require('../scripts/build');
const renderer = require('../src/js/plantuml');

test('Recognize only the two diagram languages and their title variants', () => {
    for (const lang of ['plantuml', 'PlantUML:構成図', 'puml', ' PUML : seq ']) {
        assert.equal(renderer.isPlantumlLang(lang), true);
    }
    for (const lang of ['js', 'plantumljs', 'mermaid', '', null, 1]) {
        assert.equal(renderer.isPlantumlLang(lang), false);
    }
});

test('Wrap only bare UML and preserve escaped line breaks', () => {
    const source = 'A->B: 日本語\\n改行';
    assert.equal(renderer.prepareSource('\r\n' + source), '@startuml\n' + source + '\n@enduml');
    for (const tag of ['uml', 'mindmap', 'json', 'gantt']) {
        const wrapped = `@start${tag}\n${source}\n@end${tag}`;
        assert.equal(renderer.prepareSource(wrapped), wrapped);
    }
    assert.throws(() => renderer.prepareSource(' '));
    assert.throws(() => renderer.prepareSource('x'.repeat(65537)));
});

test('Reject diagnostics and external includes, omit original diagram metadata', () => {
    assert.throws(() => renderer.prepareSource('!include other.puml'));
    assert.throws(() => renderer.imageUrl('<svg><text>PlantUML version x</text><text>[From textarea (line 2) ]</text></svg>'));
    const url = renderer.imageUrl('<svg><text>Syntax Error</text><?plantuml-src ABC?></svg>');
    assert.match(url, /^data:image\/svg\+xml/);
    assert.equal(decodeURIComponent(url.split(',')[1]), '<svg><text>Syntax Error</text></svg>');
});

test('Full, dev and update carry the actual offline engines, not URLs', () => {
    const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const mermaid = read(path.resolve(__dirname, '../src/js/mermaid.min.js'));
    const engine = read(require.resolve('@plantuml/core/plantuml.js'));
    const viz = read(require.resolve('@plantuml/core/viz-global.js'));
    for (const file of ['ktm-full.html', 'ktm-dev.html', 'kantanUpdate.js']) {
        const html = read(path.resolve(__dirname, '../dist/preview', file));
        assert(html.includes(packEngine(mermaid)));
        const assets = html.match(/H4sI[0-9a-z+/=]{500000,}/gi);
        assert.equal(assets.length, 2);
        const packed = assets.map(data => gunzipSync(Buffer.from(data, 'base64')).toString())
            .find(source => source.startsWith('["'));
        const files = JSON.parse(packed);
        assert(files.includes(engine) && files.includes(viz));
        assert(!html.includes('__KANTAN_PLANTUML_GZIP__'));
    }
});