/**
 * flowchart-to-mermaid.test.js
 * Unit tests for legacy flowchart.js -> Mermaid v9.4.3 conversion wrapper
 */

const assert = require('assert');
const { installOutputMask } = require('./run-tests');

installOutputMask();

const Wrapper = require('../src/js/flowchart-to-mermaid');
const PreviewMermaid = require('../src/js/modules/preview-mermaid');

function runTests() {
    console.log('--- Running Flowchart-to-Mermaid Wrapper Tests ---');
    let passCount = 0;
    let failCount = 0;

    function test(name, fn) {
        try {
            fn();
            console.log(`  [PASS] ${name}`);
            passCount++;
        } catch (err) {
            console.error(`  [FAIL] ${name}: ${err.message}`);
            failCount++;
        }
    }

    const SAMPLE_FLOW = [
        'st=>start: Start:>http://www.google.com[blank]',
        'e=>end:>http://www.google.com',
        'op1=>operation: My Operation',
        'sub1=>subroutine: My Subroutine',
        'cond=>condition: Yes',
        'or No?:>http://www.google.com',
        'io=>inputoutput: catch something...',
        '',
        'st->op1->cond',
        'cond(yes)->io->e',
        'cond(no)->sub1(right)->op1'
    ].join('\n');

    test('Converts sample.md <div class="flow"> with %%{init}%% stepAfter and sequential IDs', () => {
        const res = Wrapper.wrapToMermaid(`<div class="flow">\n${SAMPLE_FLOW}\n</div>`);
        assert.strictEqual(res.converted, true);
        assert.strictEqual(res.sourceType, 'kantan-markdown-flow');
        assert(res.mermaid.startsWith('%%{init: {"flowchart": {"curve": "stepAfter"}}}%%\nflowchart TD\n'));
        assert(res.mermaid.includes('f1(["Start"])'));
        assert(res.mermaid.includes('f2(["End"])'));
        assert(res.mermaid.includes('f3["My Operation"]'));
        assert(res.mermaid.includes('f4[["My Subroutine"]]'));
        assert(res.mermaid.includes('f5{"Yes<br/>or No?"}'));
        assert(res.mermaid.includes('f6[/"catch something..."/]'));
        assert(res.mermaid.includes('f5 -->|yes| f6'));
        assert(res.mermaid.includes('f5 -->|no| f4'));
        assert(res.mermaid.includes('f4 --> f3'));
        assert(res.mermaid.includes('click f1 "http://www.google.com" _blank'));
        assert(res.mermaid.includes('click f2 "http://www.google.com"'));
        assert(res.mermaid.includes('click f5 "http://www.google.com"'));
    });

    test('Handles reserved IDs (graph, end, step_end) and Japanese IDs via sequential f1..fn IDs', () => {
        const src = [
            'graph=>start: Start',
            'step_end=>operation: 処理',
            '工程=>operation: 完了準備',
            'end=>end: End',
            'graph->step_end->工程->end'
        ].join('\n');
        assert.strictEqual(Wrapper.isMermaidSource(src), false);
        assert.strictEqual(Wrapper.isFlowchartJs(src), true);
        const res = Wrapper.wrapToMermaid(src);
        assert.strictEqual(res.converted, true);
        assert(res.mermaid.includes('f1(["Start"])'));
        assert(res.mermaid.includes('f2["処理"]'));
        assert(res.mermaid.includes('f3["完了準備"]'));
        assert(res.mermaid.includes('f4(["End"])'));
        assert(res.mermaid.includes('f1 --> f2'));
        assert(res.mermaid.includes('f3 --> f4'));
        assert(!/\bend\b(?=\s*\(|\[|\{)/.test(res.mermaid));
    });

    test('Uses single space fallback for omitted labels on non-start/end shapes', () => {
        const src = [
            's=>start',
            'o=>operation',
            'c=>condition: ',
            'sub=>subroutine',
            'io=>inputoutput',
            'p=>parallel',
            'e=>end',
            's->o->c',
            'c(yes)->sub->io->p->e',
            'c(no)->e'
        ].join('\n');
        const res = Wrapper.wrapToMermaid(src);
        assert.strictEqual(res.converted, true);
        assert(res.mermaid.includes('f1(["Start"])'));
        assert(res.mermaid.includes('f2[" "]'));
        assert(res.mermaid.includes('f3{" "}'));
        assert(res.mermaid.includes('f4[[" "]]'));
        assert(res.mermaid.includes('f5[/" "/]'));
        assert(res.mermaid.includes('f6{{" "}}'));
        assert(res.mermaid.includes('f7(["End"])'));
    });

    test('Rejects malformed syntax instead of silently producing wrong diagrams', () => {
        const invalidCases = [
            ['unsupported-type', 's=>start\no=>task: 受注\ns->o', /flowchart-unsupported-type/],
            ['undefined-node', 's=>start\ne=>end\ns->en', /flowchart-undefined-node/],
            ['incomplete-edge', 's=>start\ne=>end\ns->', /flowchart-incomplete-edge/],
            ['malformed-branch', 's=>start\nc=>condition: 確定?\ne=>end\ns->c\nc(yes->e', /flowchart-malformed-token/],
            ['invalid-line-after-nolabel', 's=>start\ne=>end\nrandom garbage\ns->e', /flowchart-invalid-line/],
            ['invalid-line-after-blank', 's=>start: Go\n\nrandom garbage\ne=>end\ns->e', /flowchart-invalid-line/]
        ];
        for (const [label, src, re] of invalidCases) {
            assert.throws(() => Wrapper.wrapToMermaid(src), re, `${label} must throw ${re}`);
        }
    });

    test('Enforces 50,000 character boundary and detects Mermaid maxTextSize warning SVG', () => {
        const prefix = 's=>start: ';
        const suffix = '\ne=>end\ns->e';
        const okRes = Wrapper.wrapToMermaid(prefix + 'A'.repeat(49850) + suffix);
        assert(okRes.mermaid.length <= 50000);
        assert(PreviewMermaid.normalizeMermaidText(okRes.mermaid).length <= 50000);

        assert.throws(() => Wrapper.wrapToMermaid(prefix + 'A'.repeat(49950) + suffix), /flowchart-output-too-large/);
        assert.throws(() => Wrapper.wrapToMermaid(prefix + 'A'.repeat(50000) + suffix), /flowchart-source-too-large/);
        assert.throws(() => Wrapper.wrapToMermaid(prefix + 'A'.repeat(50600) + suffix), /flowchart-source-too-large/);

        assert.strictEqual(
            PreviewMermaid.isMermaidErrorSvg('<svg><text>Maximum text size in diagram exceeded</text></svg>'),
            true
        );
    });

    test('Sanitizes unsafe click URLs/targets and preserves native Mermaid / sequence inputs', () => {
        const secInput = [
            'st=>start: Go:>javascript:alert(1)[blank" onclick="x]',
            'op=>operation: Data:>data:text/html,<script>alert(1)</script>[_self]',
            'e=>end:>https://example.com/path?a=1&b=2[blank]',
            'st->op->e'
        ].join('\n');
        const secRes = Wrapper.wrapToMermaid(secInput);
        assert(!secRes.mermaid.includes('javascript:'));
        assert(!secRes.mermaid.includes('data:text/html'));
        assert(!secRes.mermaid.includes('onclick'));
        assert(secRes.mermaid.includes('click f3 "https://example.com/path?a=1&b=2" _blank'));

        const nativeRes = Wrapper.wrapToMermaid('%% comment\nflowchart LR\n  A --> B');
        assert.strictEqual(nativeRes.converted, false);
        assert.strictEqual(nativeRes.sourceType, 'mermaid');

        const seqRes = Wrapper.wrapToMermaid('<div class="sequence">\nAlice->Bob: Hello\n</div>');
        assert.strictEqual(seqRes.converted, false);
        assert.strictEqual(Wrapper.isFlowchartJs('<div class="sequence">\nAlice->Bob: Hello\n</div>'), false);
    });

    test('Survives PreviewMermaid.normalizeMermaidText without label corruption', () => {
        const raw = Wrapper.wrapToMermaid(`<div class="flow">\n${SAMPLE_FLOW}\n</div>`).mermaid;
        const normalized = PreviewMermaid.normalizeMermaidText(raw);
        assert(normalized.startsWith('%%{init: {"flowchart": {"curve": "stepAfter"}}}%%\nflowchart TD\n'));
        assert(normalized.includes('f5{"Yes<br/>or No?"}'));
        assert(normalized.includes('f5 -->|"yes"| f6'));
        assert(normalized.includes('click f1 "http://www.google.com" _blank'));
    });

    console.log(`\nFlowchart-to-Mermaid Wrapper Test Summary: ${passCount} passed, ${failCount} failed`);
    if (failCount > 0) process.exit(1);
    else process.exit(0);
}

runTests();