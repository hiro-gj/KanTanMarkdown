/**
 * frontmatter.test.js
 * Unit tests for YAML frontmatter extraction, parsing, GitHub-style table rendering,
 * false-positive avoidance, and OWASP Top 10 security defenses.
 */

const assert = require('assert');
const { installOutputMask } = require('./run-tests');

installOutputMask();

const Frontmatter = require('../src/js/modules/frontmatter');

function runTests() {
    console.log('--- Running YAML Frontmatter Tests ---');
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

    test('Parses OKF sample.md frontmatter and renders GitHub-style table with subtable tags and safe link', () => {
        const md = [
            '---',
            'type: sample markdown',
            'title: サンプルMarkDown',
            'description: 『GitHub to KanTanMarkdown Export』拡張機能（chromeウェブストア）機能確認用途。Mermaid記法の正常描画など。',
            'resource: https://qiita.com/hiro-matsumoto/items/4717e1a236f9537bb9f2',
            'tags: [chrome-extension, かんたんMarkdown]',
            'okf_version: "0.3"',
            '---',
            '',
            '# サンプルMarkDown'
        ].join('\n');

        const hiddenRes = Frontmatter.processMarkdownFrontmatter(md, { showFrontmatter: false });
        assert.strictEqual(hiddenRes.hasFrontmatter, true);
        assert.strictEqual(hiddenRes.frontmatterHtml, '');
        assert.strictEqual(hiddenRes.bodyMarkdown, '\n# サンプルMarkDown');
        assert.strictEqual(hiddenRes.lineCount, 8);

        const shownRes = Frontmatter.processMarkdownFrontmatter(md, { showFrontmatter: true });
        assert.strictEqual(shownRes.hasFrontmatter, true);
        assert(shownRes.frontmatterHtml.startsWith('<table class="kantan-frontmatter"><tbody>'));
        assert(shownRes.frontmatterHtml.includes('<th scope="row">type</th><td>sample markdown</td>'));
        assert(shownRes.frontmatterHtml.includes('<th scope="row">okf_version</th><td>0.3</td>'));
        assert(shownRes.frontmatterHtml.includes('<a href="https://qiita.com/hiro-matsumoto/items/4717e1a236f9537bb9f2" target="_blank" rel="noopener noreferrer">'));
        assert(shownRes.frontmatterHtml.includes('<table class="kantan-frontmatter-subtable"><tbody><tr><td>chrome-extension</td><td>かんたんMarkdown</td></tr></tbody></table>'));
    });

    test('Parses Qiita frontmatter example cleanly', () => {
        const md = [
            '---',
            'title: 『GitHub to KanTanMarkdown Export』拡張機能（chromeウェブストア）と「かんたんMarkdown（Fork v3）」でQiitaのNote記法にも対応しました！',
            'tags: chrome-extension GitHub かんたんMarkdown Qiita15th Gear.indigo',
            'author: hiro-matsumoto',
            'slide: false',
            '---',
            '本文'
        ].join('\n');

        const res = Frontmatter.processMarkdownFrontmatter(md, { showFrontmatter: true });
        assert.strictEqual(res.hasFrontmatter, true);
        assert(res.frontmatterHtml.includes('<th scope="row">author</th><td>hiro-matsumoto</td>'));
        assert(res.frontmatterHtml.includes('<th scope="row">slide</th><td>false</td>'));
        assert.strictEqual(res.bodyMarkdown, '本文');
    });

    test('Supports CRLF, BOM, ... closing delimiter, nested objects, block arrays, and multiline scalars', () => {
        const md = '\uFEFF---\r\ntitle: "Quoted: Value"\r\ngenerated: { by: agent, at: "2026-12-11T00:00:00Z" }\r\nsources:\r\n  - id: ref1\r\n    resource: https://example.com/spec\r\nnotes: |\r\n  line1\r\n  line2\r\n...\r\nBody';
        const res = Frontmatter.processMarkdownFrontmatter(md, { showFrontmatter: true });
        assert.strictEqual(res.hasFrontmatter, true);
        assert(res.frontmatterHtml.includes('Quoted: Value'));
        assert(res.frontmatterHtml.includes('<th scope="row">by</th><td>agent</td>'));
        assert(res.frontmatterHtml.includes('<th scope="row">id</th><td>ref1</td>'));
        assert(res.frontmatterHtml.includes('<a href="https://example.com/spec"'));
        assert(res.frontmatterHtml.includes('line1<br>line2'));
        assert.strictEqual(res.bodyMarkdown, 'Body');
    });

    test('Avoids false positives on horizontal rules, unclosed ---, leading blank lines, and non-mapping blocks', () => {
        const unclosed = '---\n# Heading\nBody';
        assert.strictEqual(Frontmatter.processMarkdownFrontmatter(unclosed, { showFrontmatter: true }).hasFrontmatter, false);

        const leadingBlank = '\n---\ntitle: test\n---\nBody';
        assert.strictEqual(Frontmatter.processMarkdownFrontmatter(leadingBlank, { showFrontmatter: true }).hasFrontmatter, false);

        const setextLike = '---\nJust plain text without colons\n---\nBody';
        assert.strictEqual(Frontmatter.processMarkdownFrontmatter(setextLike, { showFrontmatter: true }).hasFrontmatter, false);

        const emptyFm = '---\n---\nBody';
        assert.strictEqual(Frontmatter.processMarkdownFrontmatter(emptyFm, { showFrontmatter: true }).hasFrontmatter, false);
    });

    test('OWASP Top 10 security: escapes HTML/XSS, blocks javascript:/data: URLs, prevents prototype pollution, and handles ReDoS/oversize safely', () => {
        const xssMd = [
            '---',
            '<script>alert(1)</script>: <img src=x onerror=alert(1)>',
            'evil_url: javascript:alert(1)',
            'data_url: data:text/html,<script>alert(1)</script>',
            '__proto__: polluted',
            'constructor: polluted2',
            '---',
            'Safe Body'
        ].join('\n');

        const res = Frontmatter.processMarkdownFrontmatter(xssMd, { showFrontmatter: true });
        assert.strictEqual(res.hasFrontmatter, true);
        assert(!res.frontmatterHtml.includes('<script>'));
        assert(!res.frontmatterHtml.includes('<img '));
        assert(!res.frontmatterHtml.includes('href="javascript:'));
        assert(!res.frontmatterHtml.includes('href="data:'));
        assert(res.frontmatterHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
        assert.strictEqual(({}).polluted, undefined);
        assert.strictEqual(Object.prototype.polluted, undefined);

        const t0 = Date.now();
        const huge = '---\n' + 'key: [a,b,c\n'.repeat(600) + '---\nBody';
        const hugeRes = Frontmatter.processMarkdownFrontmatter(huge, { showFrontmatter: true });
        assert.strictEqual(hugeRes.hasFrontmatter, false);
        assert(Date.now() - t0 < 500);
    });

    console.log(`\nYAML Frontmatter Test Summary: ${passCount} passed, ${failCount} failed`);
    process.exit(failCount > 0 ? 1 : 0);
}

runTests();
