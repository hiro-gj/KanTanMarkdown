/**
 * modules-unit.test.js
 * Unit tests for modularized KanTanMarkdown logic (PreviewMermaid, AttachmentManager,
 * SaveExport, SettingsUi, UpdateInit), 4-stage save pipeline, event deduplication,
 * and removal of legacy IE browser branches.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { installOutputMask } = require('./run-tests');

installOutputMask();

const rootDir = path.resolve(__dirname, '..');
const PreviewMermaid = require('../src/js/modules/preview-mermaid');
const AttachmentManager = require('../src/js/modules/attachment-manager');
const SaveExport = require('../src/js/modules/save-export');
const SettingsUi = require('../src/js/modules/settings-ui');
const UpdateInit = require('../src/js/modules/update-init');
const BuildScript = require('../scripts/build');

function runTests() {
    console.log('--- Running Modules & Save/Update Unit Tests ---');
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

    // 1. PreviewMermaid module tests
    test('PreviewMermaid.replaceAttachUrlInCss resolves attach: URLs and preserves unresolved ones', () => {
        const css = 'body { background: url("attach:bg.png"); } .icon { background: url("attach:missing.png"); }';
        const resolved = PreviewMermaid.replaceAttachUrlInCss(css, (name) => {
            if (name === 'bg.png') return { blobOrBase64: 'blob:https://example.com/1234' };
            return null;
        });
        assert(resolved.includes('url("blob:https://example.com/1234")'));
        assert(resolved.includes('url("attach:missing.png")'));
    });

    test('PreviewMermaid.parseLinesForHeadingSync identifies ATX, Setext, and HTML headings while ignoring code fences', () => {
        const md = [
            '# Heading 1',
            'Paragraph',
            '```',
            '# Not a heading inside fence',
            '```',
            'Setext H2',
            '---------',
            '<h3>HTML H3</h3>'
        ].join('\n');
        const lines = PreviewMermaid.parseLinesForHeadingSync(md, md.length, 4);
        assert.strictEqual(lines[0], '# Heading 1');
        assert.strictEqual(lines[3], '');
        assert.strictEqual(lines[5], '# Setext H2');
        assert.strictEqual(lines[7], '# HTML H3</h3>');

        const fmMd = [
            '---',
            'title: Sample',
            '# comment inside frontmatter',
            'okf_version: "0.3"',
            '---',
            '# Real Heading'
        ].join('\n');
        const fmLines = PreviewMermaid.parseLinesForHeadingSync(fmMd, fmMd.length, 4);
        assert.strictEqual(fmLines[0], '');
        assert.strictEqual(fmLines[2], '');
        assert.strictEqual(fmLines[3], '');
        assert.strictEqual(fmLines[5], '# Real Heading');
    });

    test('PreviewMermaid.isMermaidLang, escapeMermaidHtml, and renderMermaidCodeFence handle case, Qiita titles, and HTML/XSS escaping', () => {
        assert.strictEqual(PreviewMermaid.isMermaidLang('mermaid'), true);
        assert.strictEqual(PreviewMermaid.isMermaidLang('Mermaid'), true);
        assert.strictEqual(PreviewMermaid.isMermaidLang('MERMAID'), true);
        assert.strictEqual(PreviewMermaid.isMermaidLang('mermaid:構成図.mmd'), true);
        assert.strictEqual(PreviewMermaid.isMermaidLang('  mermaid : flow.mmd  '), true);
        assert.strictEqual(PreviewMermaid.isMermaidLang('mermaidjs'), false);
        assert.strictEqual(PreviewMermaid.isMermaidLang('javascript'), false);
        assert.strictEqual(PreviewMermaid.isMermaidLang(''), false);
        assert.strictEqual(PreviewMermaid.isMermaidLang(null), false);
        assert.strictEqual(PreviewMermaid.isMermaidLang({}), false);

        const raw = 'Note right of A: x=1<br/>y=2 & <config> "q" \'s\' </div>';
        const escaped = PreviewMermaid.escapeMermaidHtml(raw);
        assert.strictEqual(escaped, 'Note right of A: x=1&lt;br/&gt;y=2 &amp; &lt;config&gt; &quot;q&quot; &#39;s&#39; &lt;/div&gt;');
        assert.strictEqual(PreviewMermaid.renderMermaidCodeFence(raw, false), '<div class="mermaid">' + escaped + '</div>');
        assert.strictEqual(PreviewMermaid.renderMermaidCodeFence(escaped, true), '<div class="mermaid">' + escaped + '</div>');
    });

    test('PreviewMermaid.isAsyncMermaidDiagram and isWidthSensitiveMermaidDiagram skip single-line comments and multiline %%{init}%% directives', () => {
        const multilineInit = "%%{\n  init: {\n    'theme': 'base'\n  }\n}%%\n";
        assert.strictEqual(PreviewMermaid.isAsyncMermaidDiagram(multilineInit + 'timeline\n  title History'), true);
        assert.strictEqual(PreviewMermaid.isAsyncMermaidDiagram('%% comment 1\n' + multilineInit + '  flowchart-elk TD\n  A-->B'), true);
        assert.strictEqual(PreviewMermaid.isAsyncMermaidDiagram('mindmap\n  root'), true);
        assert.strictEqual(PreviewMermaid.isAsyncMermaidDiagram(multilineInit + 'flowchart TD\n  A-->B'), false);

        assert.strictEqual(PreviewMermaid.isWidthSensitiveMermaidDiagram(multilineInit + 'gantt\n  title Plan'), true);
        assert.strictEqual(PreviewMermaid.isWidthSensitiveMermaidDiagram('%% header\n' + multilineInit + 'pie title Ratio'), true);
        assert.strictEqual(PreviewMermaid.isWidthSensitiveMermaidDiagram(multilineInit + 'sequenceDiagram\n  A->>B: Hi'), false);
    });

    test('PreviewMermaid.normalizeMermaidText handles blank labels, inline comments, 1-level nested brackets, sequence semicolons/entities, idempotency, and ReDoS safety', () => {
        const blankTrap = 'graph TB\n  IFS[/while\\]-->IFB[\\  /]\n  A[ ] --> B(   )';
        const normBlank = PreviewMermaid.normalizeMermaidText(blankTrap);
        assert(normBlank.includes('IFS[/"while"\\]-->IFB[\\" "/]'), 'Adjacent trapezoid and blank inverse trapezoid must be quoted with single space');
        assert(normBlank.includes('A[" "] --> B(" ")'), 'Whitespace-only square and round nodes must preserve a space inside quotes');
        assert(!normBlank.includes('""'), 'Whitespace-only labels must not collapse into empty quotes');
        assert.strictEqual(PreviewMermaid.normalizeMermaidText(normBlank), normBlank, 'Blank label normalization must be idempotent');

        const withComment = 'flowchart TD %% header comment\n  A[100%% 完了] --> B[次処理] %% TODO: C[未実装] --> D[保留]';
        const normComment = PreviewMermaid.normalizeMermaidText(withComment);
        assert(normComment.includes('A["100%% 完了"] --> B["次処理"] %% TODO: C[未実装] --> D[保留]'),
            'Inline %% comment must remain untouched while %% inside label is quoted');
        assert.strictEqual(PreviewMermaid.normalizeMermaidText(normComment), normComment);

        const nested = 'flowchart LR\n  A(処理(サブ)) --> B[配列 a[0] 参照] --> C[配列 a[0]] --> D{条件{x}}';
        const normNested = PreviewMermaid.normalizeMermaidText(nested);
        assert(normNested.includes('A("処理(サブ)")'), 'Nested parentheses must quote outer node');
        assert(normNested.includes('B["配列 a[0] 参照"]'), 'Nested brackets with trailing text must quote outer node');
        assert(normNested.includes('C["配列 a[0]"]'), 'Nested brackets at end of label must quote outer node');
        assert(normNested.includes('D{"条件{x}"}'), 'Nested braces must quote outer node');
        assert.strictEqual(PreviewMermaid.normalizeMermaidText(normNested), normNested, 'Nested bracket normalization must be idempotent');

        const seqPlain = 'sequenceDiagram\n  Alice->>Bob: こんにちは<br/>テスト <config>';
        assert.strictEqual(PreviewMermaid.normalizeMermaidText(seqPlain), seqPlain, 'sequenceDiagram without semicolons must remain byte-for-byte identical');

        const seqSemi = [
            'sequenceDiagram',
            '  Client->>+Server: Cookie: a=1; HttpOnly &lt;tag&gt; &amp; &quot;q&quot; &#39;s&#39;',
            '  Note right of Server: line1<br/>a=1; b=2; already #59; ok'
        ].join('\n');
        const normSeq = PreviewMermaid.normalizeMermaidText(seqSemi);
        assert(normSeq.includes("Client->>+Server: Cookie: a=1#59; HttpOnly <tag> & \"q\" 's'"),
            'Message semicolons and HTML entities must be normalized');
        assert(normSeq.includes('Note right of Server: line1<br/>a=1#59; b=2#59; already #59; ok'),
            'Note semicolons must be normalized without double-encoding existing #59;');
        assert.strictEqual(PreviewMermaid.normalizeMermaidText(normSeq), normSeq, 'sequenceDiagram normalization must be idempotent');

        const t0 = Date.now();
        const malformed = 'flowchart TD\n  A' + '[x'.repeat(2000);
        PreviewMermaid.normalizeMermaidText(malformed);
        assert(Date.now() - t0 < 500, 'Malformed unclosed brackets must complete quickly without ReDoS');
    });

    // 2. AttachmentManager module tests
    test('AttachmentManager.resolveUniqueAttachName avoids collisions with _2, _3 suffixes', () => {
        const existing = new Set(['image.png', 'image_2.png', 'archive']);
        assert.strictEqual(AttachmentManager.resolveUniqueAttachName('new.png', (n) => existing.has(n)), 'new.png');
        assert.strictEqual(AttachmentManager.resolveUniqueAttachName('image.png', (n) => existing.has(n)), 'image_3.png');
        assert.strictEqual(AttachmentManager.resolveUniqueAttachName('archive', (n) => existing.has(n)), 'archive_2');
    });

    test('AttachmentManager.validateAttachmentRename rejects empty or duplicate names and accepts valid ones', () => {
        const existing = new Set(['a.png', 'b.png']);
        assert.deepStrictEqual(AttachmentManager.validateAttachmentRename('a.png', 'a.png', (n) => existing.has(n)), { valid: true, unchanged: true });
        assert.deepStrictEqual(AttachmentManager.validateAttachmentRename('   ', 'a.png', (n) => existing.has(n)), { valid: false, reason: 'empty' });
        assert.deepStrictEqual(AttachmentManager.validateAttachmentRename('b.png', 'a.png', (n) => existing.has(n)), { valid: false, reason: 'duplicate' });
        assert.deepStrictEqual(AttachmentManager.validateAttachmentRename('c.png', 'a.png', (n) => existing.has(n)), { valid: true, unchanged: false });
    });

    test('AttachmentManager.base64ToBlob and buildAttachmentInsertTag handle image and binary attachments', () => {
        const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const blob = AttachmentManager.base64ToBlob(dataUrl);
        assert.strictEqual(blob.type, 'image/png');
        assert(blob.size > 0);
        assert.strictEqual(AttachmentManager.buildAttachmentInsertTag('pic.png', dataUrl, 'markdown'), '<img src="attach:pic.png">');
        assert.strictEqual(AttachmentManager.buildAttachmentInsertTag('pic.png', dataUrl, 'css'), 'url("attach:pic.png")');
        assert.strictEqual(AttachmentManager.buildAttachmentInsertTag('doc.pdf', 'data:application/pdf;base64,JVBERi0=', 'markdown'), '<a href="attach:doc.pdf">doc.pdf</a>');
    });

    test('AttachmentManager.isVideoAttachment, buildAttachmentInsertTag, and extractAttachName handle video MIME, fallback extensions, empty data, malformed URLs, and special characters', () => {
        const mp4DataUrl = 'data:video/mp4;base64,AAAAIGZ0eXBpc29t';
        const webmDataUrl = 'data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC';
        const octetDataUrl = 'data:application/octet-stream;base64,AAAAIGZ0eXBpc29t';
        const emptyMimeDataUrl = 'data:;base64,AAAAIGZ0eXBpc29t';
        const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const pdfDataUrl = 'data:application/pdf;base64,JVBERi0=';

        // Video MIME detection
        assert.strictEqual(AttachmentManager.isVideoAttachment('_autounattend.xml_.mp4', mp4DataUrl), true);
        assert.strictEqual(AttachmentManager.isVideoAttachment('clip.bin', webmDataUrl), true);

        // Extension fallback only when MIME is application/octet-stream or empty
        assert.strictEqual(AttachmentManager.isVideoAttachment('movie.mp4', octetDataUrl), true);
        assert.strictEqual(AttachmentManager.isVideoAttachment('movie.webm', emptyMimeDataUrl), true);
        assert.strictEqual(AttachmentManager.isVideoAttachment('movie.mov', octetDataUrl), true);
        assert.strictEqual(AttachmentManager.isVideoAttachment('readme.txt', octetDataUrl), false);

        // Explicit non-video MIME must not be treated as video even with .mp4 extension
        assert.strictEqual(AttachmentManager.isVideoAttachment('fake.mp4', pngDataUrl), false);
        assert.strictEqual(AttachmentManager.isVideoAttachment('fake.mp4', pdfDataUrl), false);

        // Empty data or missing attachment must return false
        assert.strictEqual(AttachmentManager.isVideoAttachment('empty.mp4', ''), false);
        assert.strictEqual(AttachmentManager.isVideoAttachment('empty.mp4', 'data:video/mp4;base64,'), false);
        assert.strictEqual(AttachmentManager.isVideoAttachment('empty.mp4', null), false);

        // Video insert tag generation for markdown and css tabs
        assert.strictEqual(
            AttachmentManager.buildAttachmentInsertTag('_autounattend.xml_.mp4', mp4DataUrl, 'markdown'),
            '<a href="attach:_autounattend.xml_.mp4">_autounattend.xml_.mp4</a><br>\n<video controls preload="metadata" playsinline src="attach:_autounattend.xml_.mp4"></video>'
        );
        assert.strictEqual(AttachmentManager.buildAttachmentInsertTag('_autounattend.xml_.mp4', mp4DataUrl, 'css'), '');

        // Special characters (Japanese, spaces, quotes, ampersand) in filename
        const specialName = '日本語 動画 "1" & 2.mp4';
        const tagWithSpecial = AttachmentManager.buildAttachmentInsertTag(specialName, mp4DataUrl, 'markdown');
        assert(tagWithSpecial.includes('href="attach:日本語 動画 &quot;1&quot; &amp; 2.mp4"'));
        assert(tagWithSpecial.includes('>日本語 動画 "1" &amp; 2.mp4</a><br>\n<video controls preload="metadata" playsinline src="attach:日本語 動画 &quot;1&quot; &amp; 2.mp4"></video>'));

        // Safe attach: target extraction and malformed percent-encoding handling
        assert.strictEqual(AttachmentManager.extractAttachName('attach:_autounattend.xml_.mp4'), '_autounattend.xml_.mp4');
        assert.strictEqual(AttachmentManager.extractAttachName('attach:%E6%97%A5%E6%9C%AC%E8%AA%9E%20%E5%8B%95%E7%94%BB.mp4'), '日本語 動画.mp4');
        assert.strictEqual(AttachmentManager.extractAttachName('attach:%E0%A4%A'), '%E0%A4%A');
        assert.strictEqual(AttachmentManager.extractAttachName('https://example.com/video.mp4'), null);
        assert.strictEqual(AttachmentManager.extractAttachName(''), null);
    });

    // 4. SettingsUi module tests
    test('SettingsUi handles storage keys, zoom steps, A4 page breaks, and scroll ratio sync', () => {
        const mem = {};
        const mockStorage = {
            getItem: (k) => (k in mem ? mem[k] : null),
            setItem: (k, v) => { mem[k] = v; }
        };
        assert.strictEqual(SettingsUi.setStorageItem('dark-mode', true, mockStorage), true);
        assert.strictEqual(SettingsUi.getStorageItem('dark-mode', 'false', mockStorage), 'true');
        assert.strictEqual(SettingsUi.getNextEditorZoom(0.67), 1);
        assert.strictEqual(SettingsUi.getNextEditorZoom(2), 2);
        assert.strictEqual(SettingsUi.clampPaneWidthPercent(10), 20);
        assert.strictEqual(SettingsUi.clampPaneWidthPercent(95), 80);

        const pageHeight = SettingsUi.calculateA4PageHeight(210);
        assert(Math.abs(pageHeight - 297) < 0.01);
        assert.strictEqual(SettingsUi.shouldInsertPageBreak({
            elTop: 290, elBottom: 320, elHeight: 30, tagName: 'H2', nextBreak: 297, pageHeight: 297, index: 2
        }), true);
        assert.strictEqual(SettingsUi.calculateSyncedScrollTop(
            { scrollTop: 50, scrollHeight: 200, clientHeight: 100 },
            { scrollHeight: 500, clientHeight: 100 }
        ), 200);

        const w190Px = SettingsUi.mmToCssPx(190);
        const h277Px = SettingsUi.mmToCssPx(277);
        assert(Math.abs(w190Px - (190 * 96 / 25.4)) < 1e-6);
        assert(Math.abs(h277Px - (277 * 96 / 25.4)) < 1e-6);
        assert(Math.abs(SettingsUi.cssPxToMm(w190Px) - 190) < 1e-6);
        assert.strictEqual(SettingsUi.mmToCssPx(0), 0);
        assert.strictEqual(SettingsUi.mmToCssPx(-10), 0);
        assert.strictEqual(SettingsUi.mmToCssPx(NaN), 0);
        assert.strictEqual(SettingsUi.mmToCssPx(null), 0);
        assert.strictEqual(SettingsUi.cssPxToMm('invalid'), 0);

        const adoptedRes = SettingsUi.validateAndNormalizePrintProfile(SettingsUi.ADOPTED_PRINT_PROFILE);
        assert.strictEqual(adoptedRes.valid, true);
        assert.strictEqual(adoptedRes.measurementReady, true);
        assert.deepStrictEqual(adoptedRes.contentAreaMm, { width: 190, height: 277 });
        assert(SettingsUi.formatPrintProfileStatusText(adoptedRes).statusLabel.includes('準備完了'));

        const defaultMarginRes = SettingsUi.validateAndNormalizePrintProfile({
            schemaVersion: 1,
            source: { browser: 'Chrome' },
            paper: { widthMm: 210, heightMm: 297, landscape: false },
            margins: { mode: 'default', effectiveMm: null, storedCustomMarginsRaw: { marginTop: 28 }, storedCustomMarginsActive: false },
            scaling: { mode: 'custom', percent: 100 },
            headerFooterEnabled: false,
            backgroundsEnabled: true
        });
        assert.strictEqual(defaultMarginRes.valid, true);
        assert.strictEqual(defaultMarginRes.measurementReady, false);
        assert.strictEqual(defaultMarginRes.profile.margins.effectiveMm, null);
        assert(defaultMarginRes.reasons.includes('missing-effective-margins'));

        const landscapeRes = SettingsUi.validateAndNormalizePrintProfile({
            schemaVersion: 1,
            source: { browser: 'Chrome' },
            paper: { widthMm: 210, heightMm: 297, landscape: true },
            margins: { mode: 'custom', effectiveMm: { top: 10, right: 10, bottom: 10, left: 10 } },
            scaling: { mode: 'custom', percent: 100 },
            headerFooterEnabled: false,
            backgroundsEnabled: true
        });
        assert.strictEqual(landscapeRes.measurementReady, false);
        assert(landscapeRes.reasons.includes('landscape-orientation'));

        const invalidJsonRes = SettingsUi.validateAndNormalizePrintProfile('{ broken json');
        assert.strictEqual(invalidJsonRes.valid, false);
        assert.strictEqual(invalidJsonRes.measurementReady, false);

        // Toolbar toggle blinking attention logic
        assert.strictEqual(SettingsUi.isMarkdownEmpty(''), true);
        assert.strictEqual(SettingsUi.isMarkdownEmpty('   \n\t  '), true);
        assert.strictEqual(SettingsUi.isMarkdownEmpty(null), true);
        assert.strictEqual(SettingsUi.isMarkdownEmpty(undefined), true);
        assert.strictEqual(SettingsUi.isMarkdownEmpty('# Hello'), false);
        assert.strictEqual(SettingsUi.isMarkdownEmpty('a'), false);

        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '', isToolbarOpen: false, isViewOnly: false, isDrawMode: false }), true);
        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '   ', isToolbarOpen: false, isViewOnly: false, isDrawMode: false }), true);
        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '# Doc', isToolbarOpen: false, isViewOnly: false, isDrawMode: false }), false);
        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '', isToolbarOpen: true, isViewOnly: false, isDrawMode: false }), false);
        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '', isToolbarOpen: false, isViewOnly: true, isDrawMode: false }), false);
        assert.strictEqual(SettingsUi.shouldBlinkToolbarToggle({ markdown: '', isToolbarOpen: false, isViewOnly: false, isDrawMode: true }), false);

        const mockClasses = new Set();
        let classAttrRemoved = false;
        const mockToggleBtn = {
            classList: {
                contains: (c) => mockClasses.has(c),
                add: (c) => mockClasses.add(c),
                remove: (c) => mockClasses.delete(c)
            },
            get className() { return Array.from(mockClasses).join(' '); },
            removeAttribute: (attr) => { if (attr === 'class') classAttrRemoved = true; }
        };
        const mockToolbar = {
            classList: { contains: () => false }
        };
        const mockEditor = { value: '' };
        const mockDocForBlink = {
            getElementById: (id) => {
                if (id === 'toolbar-toggle') return mockToggleBtn;
                if (id === 'editor') return mockEditor;
                if (id === 'toolbar') return mockToolbar;
                return null;
            },
            body: { classList: { contains: () => false } }
        };

        // When empty and closed -> should add class
        assert.strictEqual(SettingsUi.syncToolbarToggleBlink(mockDocForBlink), true);
        assert.strictEqual(mockClasses.has('toolbar-toggle-blink'), true);

        // When markdown entered -> should remove class and clean attribute
        mockEditor.value = '# New Content';
        assert.strictEqual(SettingsUi.syncToolbarToggleBlink(mockDocForBlink), false);
        assert.strictEqual(mockClasses.has('toolbar-toggle-blink'), false);
        assert.strictEqual(classAttrRemoved, true);
    });

    // 5. UpdateInit event registry deduplication and cleanup tests
    test('UpdateInit.createEventRegistry prevents duplicate event registration and cleanly removes all handlers on update', () => {
        let added = 0;
        let removed = 0;
        const mockEl = {
            addEventListener() { added++; },
            removeEventListener() { removed++; }
        };
        const registry = UpdateInit.createEventRegistry();
        const handler = () => {};

        registry.register(mockEl, 'click', handler);
        registry.register(mockEl, 'click', handler);
        assert.strictEqual(registry.count(), 1);
        assert.strictEqual(added, 1);

        registry.removeAll();
        assert.strictEqual(registry.count(), 0);
        assert.strictEqual(removed, 1);

        // Version comparison and downgrade prevention
        assert(UpdateInit.compareVersions('v3.20261102.1', 'v2.20261102.3') > 0);
        assert(UpdateInit.compareVersions('v2.20261102.3', 'v3.20261102.1') < 0);
        assert.strictEqual(UpdateInit.compareVersions('v3.20261102.1', 'v3.20261102.1'), 0);
        assert.strictEqual(UpdateInit.shouldUpdateDisplayedVersion('v3.20261102.1', 'v2.20261102.3'), false,
            'shouldUpdateDisplayedVersion must not downgrade v3.20261102.1 with stale v2.20261102.3');
        assert.strictEqual(UpdateInit.shouldUpdateDisplayedVersion('v2.20261102.3', 'v3.20261102.1'), true);
        assert.strictEqual(UpdateInit.shouldUpdateDisplayedVersion('v3.20261102.1', 'v3.20261102.1'), true);
        assert.strictEqual(UpdateInit.shouldUpdateDisplayedVersion('v3.20261102.1', ''), false);

        // Settings panel auto-hide on update / dialog open
        const panelAttrs = {};
        const mockDocWithPanel = {
            getElementById(id) {
                if (id === 'settings-panel') {
                    return {
                        setAttribute(k, v) { panelAttrs[k] = v; }
                    };
                }
                return null;
            }
        };
        assert.strictEqual(UpdateInit.hideSettingsPanel(mockDocWithPanel), true);
        assert.strictEqual(panelAttrs.hidden, '', 'hideSettingsPanel must set hidden="" on #settings-panel');
        assert.strictEqual(UpdateInit.hideSettingsPanel({ getElementById() { return null; } }), false);

        // CSS update resolution ("CSS(上書き)" checked vs unchecked)
        const latestDefaultCss = 'code, tt { color: var(--text, #1f2328); }';
        const oldCustomCss = 'body { color: #333; }';
        assert.deepStrictEqual(
            UpdateInit.resolveCssAfterUpdate(latestDefaultCss, oldCustomCss, true),
            { cssValue: latestDefaultCss, markUnsaved: true },
            'When "CSS(上書き)" is checked (true), resolveCssAfterUpdate must apply the latest default CSS and mark unsaved'
        );
        assert.deepStrictEqual(
            UpdateInit.resolveCssAfterUpdate(latestDefaultCss, oldCustomCss, false),
            { cssValue: oldCustomCss, markUnsaved: false },
            'When "CSS(上書き)" is unchecked (false), resolveCssAfterUpdate must preserve the existing CSS'
        );
        assert.deepStrictEqual(
            UpdateInit.resolveCssAfterUpdate(latestDefaultCss, '', false),
            { cssValue: latestDefaultCss, markUnsaved: false },
            'When "CSS(上書き)" is unchecked and existing CSS is empty, resolveCssAfterUpdate must fall back to default CSS'
        );
    });

    // 6. Phase 5 verification: Legacy IE browser branches removed from custom JS
    test('Custom JS sources no longer contain legacy IE msSaveBlob, currentStyle, or webkitURL branches', () => {
        const kantanMdCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');
        assert(!kantanMdCode.includes('msSaveBlob'), 'kantanMarkdown.js must not contain msSaveBlob');
        assert(!kantanMdCode.includes('currentStyle'), 'kantanMarkdown.js must not contain IE currentStyle');
        assert(!kantanMdCode.includes('webkitURL'), 'kantanMarkdown.js must not contain legacy webkitURL fallback');
    });

    // 7. Build pipeline script safety and Pages staging verification
    test('BuildScript.validateScriptSafety rejects raw closing </script tags and preparePagesSite stages only public files', () => {
        assert.throws(() => {
            BuildScript.validateScriptSafety('var a = "</script>";', 'test.js');
        }, /Unsafe closing <\/script tag/);

        const siteDir = BuildScript.preparePagesSite(rootDir, '_site_test_tmp');
        try {
            assert(fs.existsSync(path.join(siteDir, 'ktm-new.html')));
            assert(fs.existsSync(path.join(siteDir, 'dist', 'ktm-full.html')));
            assert(fs.existsSync(path.join(siteDir, 'dist', 'preview', 'ktm-full.html')));
            assert(!fs.existsSync(path.join(siteDir, 'node_modules')));
            assert(!fs.existsSync(path.join(siteDir, '.git')));
            assert(!fs.existsSync(path.join(siteDir, '.gear')));
        } finally {
            fs.rmSync(siteDir, { recursive: true, force: true });
        }
    });

    // 3. SaveExport 4-stage pipeline tests
    test('SaveExport 4-stage pipeline collects state, escapes markdown, serializes single HTML, and triggers download without data loss', () => {
        const mockDoc = {
            title: '* テスト文書',
            getElementById(id) {
                const map = {
                    editor: { value: '# テスト文書\n<html>タグと添付画像 <img src="attach:sample.png">' },
                    cssEditor: { value: 'body { color: #111; }' },
                    kantanVersion: { value: 'v2.20261102.3' },
                    kantanEdition: { value: 'full' }
                };
                return map[id] || null;
            },
            querySelectorAll(sel) {
                if (sel === '#fileList li') {
                    return [{
                        querySelector(q) {
                            if (q === 'script') return { title: 'sample.png', innerHTML: 'data:image/png;base64,AAAA' };
                            if (q === 'script.layerContent') return { innerHTML: 'data:image/png;base64,BBBB' };
                            if (q === 'script.trimInfo') return { innerHTML: '{"x":0,"y":0,"w":10,"h":10}' };
                            return null;
                        }
                    }];
                }
                if (sel === '#settings-panel input[type=checkbox]') {
                    return [
                        { id: 'setting-auto-sync', checked: true },
                        { id: 'setting-expand-tab', checked: true }
                    ];
                }
                return [];
            }
        };

        const state = SaveExport.collectDocumentSaveState(mockDoc);
        assert.strictEqual(state.title, 'テスト文書');
        assert.strictEqual(state.attachments.length, 1);
        assert.strictEqual(state.attachments[0].fileName, 'sample.png');
        assert.strictEqual(state.attachments[0].layerContent, 'data:image/png;base64,BBBB');
        assert.strictEqual(state.attachments[0].trimInfo, '{"x":0,"y":0,"w":10,"h":10}');
        assert.strictEqual(state.settings['setting-expand-tab'], true);

        const payload = SaveExport.prepareSavePayload(state, { isPreviewPath: true });
        assert.strictEqual(payload.cleanTitle, 'テスト文書');
        assert(payload.escapedMarkdown.includes('&lt;html>タグ'));
        assert(!payload.escapedMarkdown.includes('<html>'));
        assert.strictEqual(payload.updateScriptUrl, 'https://hiro-gj.github.io/KanTanMarkdown/dist/preview/kantanUpdate.js');

        const html = SaveExport.serializeSingleHtmlDocument(
            '<head><title>' + payload.cleanTitle + '</title></head><body><textarea id="editor">' +
            payload.escapedMarkdown + '</textarea><script id="kantanMarkdownJs">console.log(1);</script><div class="stray"></div>'
        );
        assert(html.startsWith('<!doctype html>\n<html>\n'));
        assert(html.endsWith('</script>\n</body>\n</html>'));
        assert(!html.includes('<div class="stray">'));

        let clickedDownload = null;
        const downloadOk = SaveExport.triggerBlobDownload(
            new Blob([html], { type: 'text/html;charset=utf-8' }),
            payload.cleanTitle + '.html',
            {
                createElement() {
                    return {
                        download: '',
                        href: '',
                        click() { clickedDownload = { download: this.download, href: this.href }; }
                    };
                }
            },
            {
                URL: { createObjectURL() { return 'blob:mock-save-url'; } }
            }
        );
        assert.strictEqual(downloadOk, true);
        assert.deepStrictEqual(clickedDownload, { download: 'テスト文書.html', href: 'blob:mock-save-url' });

        // Save exclusion of measurement iframe and page-break overlay
        let removedCount = 0;
        let attrClearedCount = 0;
        let showPbAttrRemoved = false;
        let toggleBlinkRemoved = false;
        SaveExport.cleanupTemporaryDomForSave({
            querySelectorAll(sel) {
                if (sel.includes('#kantan-print-measure-frame')) {
                    return [{ parentNode: { removeChild() { removedCount++; } } }, { parentNode: { removeChild() { removedCount++; } } }];
                }
                if (sel.includes('[data-kantan-block-id]')) {
                    return [{ removeAttribute() { attrClearedCount++; } }];
                }
                return [];
            },
            getElementById(id) {
                if (id === 'setting-show-page-break') {
                    return { removeAttribute(attr) { if (attr === 'checked') showPbAttrRemoved = true; } };
                }
                if (id === 'setting-show-frontmatter') {
                    return { removeAttribute(attr) { if (attr === 'checked') attrClearedCount++; } };
                }
                if (id === 'toolbar-toggle') {
                    return {
                        classList: {
                            remove(cls) { if (cls === 'toolbar-toggle-blink') toggleBlinkRemoved = true; }
                        },
                        className: '',
                        removeAttribute(attr) { if (attr === 'class') attrClearedCount++; }
                    };
                }
                return { value: 'profile.json' };
            }
        });
        assert.strictEqual(removedCount, 2);
        assert.strictEqual(attrClearedCount, 4);
        assert.strictEqual(showPbAttrRemoved, true);
        assert.strictEqual(toggleBlinkRemoved, true);

        const serializedClean = SaveExport.serializeSingleHtmlDocument(
            '<head></head><body><div id="previewer"><div id="kantan-page-break-overlay"><div class="page-break-indicator"></div></div></div>' +
            '<iframe id="kantan-print-measure-frame"></iframe><script id="kantanMarkdownJs">1;</script>'
        );
        assert(!serializedClean.includes('kantan-print-measure-frame'));
        assert(!serializedClean.includes('kantan-page-break-overlay'));

        // Boundary model calculation & screen coordinate mapping tests
        const emptyModel = SettingsUi.computePageBreakModel([], { pageHeightPx: 1000, pageWidthPx: 700 });
        assert.strictEqual(emptyModel.totalPages, 1);
        assert.strictEqual(emptyModel.breaks.length, 0);

        const complexBlocks = [
            { blockIndex: 0, tagName: 'H1', top: 0, bottom: 50, height: 50, isHeading: true },
            { blockIndex: 1, tagName: 'P', top: 60, bottom: 1000, height: 940 },
            { blockIndex: 2, tagName: 'DIV', top: 1010, bottom: 1300, height: 290, avoidBreakInside: true },
            { blockIndex: 3, tagName: 'DIV', top: 1850, bottom: 2250, height: 400, avoidBreakInside: true },
            { blockIndex: 4, tagName: 'H2', top: 2800, bottom: 2840, height: 40, isHeading: true, avoidBreakAfter: true },
            { blockIndex: 5, tagName: 'DIV', top: 2845, bottom: 3000, height: 155, avoidBreakInside: true },
            { blockIndex: 6, tagName: 'TABLE', top: 3010, bottom: 3950, height: 940, subItems: [
                { subIndex: 0, top: 3010, bottom: 3500, height: 490 },
                { subIndex: 1, top: 3500, bottom: 3950, height: 450 }
            ] },
            { blockIndex: 7, tagName: 'P', top: 3960, bottom: 4100, height: 140, forceBreakBefore: true },
            { blockIndex: 8, tagName: 'PRE', top: 4110, bottom: 6500, height: 2390 }
        ];
        const model1 = SettingsUi.computePageBreakModel(complexBlocks, { pageHeightPx: 1000, pageWidthPx: 700 });
        const model2 = SettingsUi.computePageBreakModel(complexBlocks, { pageHeightPx: 1000, pageWidthPx: 700 });
        assert.deepStrictEqual(model1, model2);
        assert(model1.breaks.some(b => b.blockIndex === 2 && b.anchorType === 'before-block' && b.pageNumber === 2));
        assert(model1.breaks.some(b => b.blockIndex === 3 && b.reason === 'avoid-break-inside' && b.pageNumber === 3));
        assert(model1.breaks.some(b => b.blockIndex === 4 && b.reason === 'heading-keep-with-next' && b.pageNumber === 4));
        assert(model1.breaks.some(b => b.blockIndex === 6 && b.anchorType === 'inside-block' && b.subIndex === 1 && b.pageNumber === 5));
        assert(model1.breaks.some(b => b.blockIndex === 7 && b.reason === 'explicit-break-before' && b.pageNumber === 6));
        assert(model1.breaks.filter(b => b.blockIndex === 8 && b.anchorType === 'inside-block').length >= 2);

        const screenBlocks = complexBlocks.map(b => ({
            blockIndex: b.blockIndex, isToc: false, top: b.top * 1.2, bottom: b.bottom * 1.2, height: b.height * 1.2,
            subItems: b.subItems ? b.subItems.map(s => ({ subIndex: s.subIndex, top: s.top * 1.2, bottom: s.bottom * 1.2 })) : []
        }));
        const snapshotBefore = JSON.stringify(screenBlocks);
        const mapped = SettingsUi.mapBreaksToScreenPositions(model1.breaks, screenBlocks);
        assert.strictEqual(JSON.stringify(screenBlocks), snapshotBefore);
        assert.strictEqual(mapped.length, model1.breaks.length);

        // Orphan 1-line inline avoidance vs block media split & bottom padding overflow tests
        const orphanAndMediaBlocks = [
            { blockIndex: 0, tagName: 'P', top: 0, bottom: 900, height: 900 },
            // Block 1: 1st inline text line fits (910..928 <= 1000), 2nd inline image (isBlockMedia: false) overflows (929..1632 > 1000) -> must break before-block (orphans: 2)
            { blockIndex: 1, tagName: 'P', top: 910, bottom: 1632, height: 722, subItems: [
                { subIndex: 0, top: 910, bottom: 928, height: 18, charOffset: 0 },
                { subIndex: 1, mediaIndex: 0, isBlockMedia: false, top: 929, bottom: 1632, height: 703, avoidBreakInside: true }
            ] },
            // Block 2: 1st line fits (1640..1658 <= 1910), 2nd block-level video thumb (isBlockMedia: true, mediaIndex: 0) overflows (1666..2060 > 1910) -> must break inside-block with mediaIndex=0
            { blockIndex: 2, tagName: 'P', top: 1640, bottom: 2060, height: 420, subItems: [
                { subIndex: 0, top: 1640, bottom: 1658, height: 18, charOffset: 0 },
                { subIndex: 1, mediaIndex: 0, isBlockMedia: true, top: 1666, bottom: 2060, height: 394, avoidBreakInside: true }
            ] },
            { blockIndex: 3, tagName: 'P', top: 2070, bottom: 2650, height: 580 },
            // Block 4: 1-line PRE where subItem[0].bottom (2665 <= 2666) fits, but block bottom with padding (2674 > 2666) overflows -> must break before-block, not long-block-slice
            { blockIndex: 4, tagName: 'PRE', top: 2655, bottom: 2674, height: 19, subItems: [
                { subIndex: 0, top: 2658, bottom: 2665, height: 7, charOffset: 0 }
            ] }
        ];
        const omModel = SettingsUi.computePageBreakModel(orphanAndMediaBlocks, { pageHeightPx: 1000, pageWidthPx: 700 });
        assert.strictEqual(omModel.breaks.length, 3);
        assert.strictEqual(omModel.breaks[0].blockIndex, 1);
        assert.strictEqual(omModel.breaks[0].anchorType, 'before-block');
        assert.strictEqual(omModel.breaks[1].blockIndex, 2);
        assert.strictEqual(omModel.breaks[1].anchorType, 'inside-block');
        assert.strictEqual(omModel.breaks[1].mediaIndex, 0);
        assert.strictEqual(omModel.breaks[2].blockIndex, 4);
        assert.strictEqual(omModel.breaks[2].anchorType, 'before-block');

        const omScreenBlocks = [
            { blockIndex: 0, isToc: false, top: 0, bottom: 900, height: 900, subItems: [] },
            { blockIndex: 1, isToc: false, top: 910, bottom: 1632, height: 722, subItems: [{ subIndex: 0, mediaIndex: 0, top: 929, bottom: 1632 }] },
            { blockIndex: 2, isToc: false, top: 1640, bottom: 2200, height: 560, subItems: [{ subIndex: 0, mediaIndex: 0, top: 1670, bottom: 2200 }] },
            { blockIndex: 3, isToc: false, top: 2210, bottom: 2800, height: 590, subItems: [] },
            { blockIndex: 4, isToc: false, top: 2810, bottom: 2840, height: 30, subItems: [] }
        ];
        const omMapped = SettingsUi.mapBreaksToScreenPositions(omModel.breaks, omScreenBlocks);
        assert.strictEqual(omMapped[1].screenY, 1666, 'mediaIndex=0 must map to video element top minus margin offset (1670 - 4 = 1666)');

        // Composite DIV container (e.g. div.warn containing heading text + table + trailing text) must split inside-block rather than pushing entire DIV to next page
        const compositeDivBlocks = [
            { blockIndex: 0, tagName: 'P', top: 0, bottom: 900, height: 900 },
            {
                blockIndex: 1, tagName: 'DIV', top: 919, bottom: 1071, height: 152,
                subItems: [
                    { subIndex: 0, top: 926, bottom: 944, height: 18, charOffset: 1 },
                    { subIndex: 1, mediaIndex: 0, isBlockMedia: false, top: 952, bottom: 1015, height: 63, avoidBreakInside: true },
                    { subIndex: 2, top: 976, bottom: 994, height: 18, charOffset: 39 },
                    { subIndex: 3, top: 1045, bottom: 1063, height: 18, charOffset: 58 }
                ]
            }
        ];
        const compositeModel = SettingsUi.computePageBreakModel(compositeDivBlocks, { pageHeightPx: 1047, pageWidthPx: 718 });
        assert.strictEqual(compositeModel.breaks.length, 1);
        assert.strictEqual(compositeModel.breaks[0].blockIndex, 1);
        assert.strictEqual(compositeModel.breaks[0].anchorType, 'inside-block');
        assert.strictEqual(compositeModel.breaks[0].subIndex, 3);
        assert.strictEqual(compositeModel.breaks[0].charOffset, 58);
    });

    // 8. Core kantanMarkdown.js delegation to all 5 modules (R3)
    test('kantanMarkdown.js delegates core preview, attachment, settings, update, and 4-stage save logic to KantanModules', () => {
        const kantanMdCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');
        assert(kantanMdCode.includes('SaveExport.collectDocumentSaveState(document)'),
            'getHTMLForSave must call SaveExport.collectDocumentSaveState');
        assert(kantanMdCode.includes('SaveExport.prepareSavePayload(saveState'),
            'getHTMLForSave must call SaveExport.prepareSavePayload');
        assert(kantanMdCode.includes('SaveExport.serializeSingleHtmlDocument('),
            'getHTMLForSave must call SaveExport.serializeSingleHtmlDocument');
        assert(kantanMdCode.includes('SaveExport.triggerBlobDownload('),
            'save/download must call SaveExport.triggerBlobDownload');
        assert(kantanMdCode.includes('PreviewMermaid.normalizeMermaidText(') &&
            kantanMdCode.includes('PreviewMermaid.isMermaidLang(') &&
            kantanMdCode.includes('PreviewMermaid.renderMermaidCodeFence(') &&
            kantanMdCode.includes('PreviewMermaid.isAsyncMermaidDiagram(') &&
            kantanMdCode.includes('PreviewMermaid.isWidthSensitiveMermaidDiagram('),
            'Mermaid language check, fence HTML escaping, diagram classification, and normalization must delegate to PreviewMermaid');
        assert(kantanMdCode.includes('PreviewMermaid.replaceAttachUrlInCss('),
            'replaceAttachURL must delegate to PreviewMermaid.replaceAttachUrlInCss');
        assert(kantanMdCode.includes('PreviewMermaid.parseLinesForHeadingSync('),
            'processForHeadingSync must delegate to PreviewMermaid.parseLinesForHeadingSync');
        assert(kantanMdCode.includes('AttachmentManager.resolveUniqueAttachName('),
            'addAttachFileElement must delegate to AttachmentManager.resolveUniqueAttachName');
        assert(kantanMdCode.includes('AttachmentManager.validateAttachmentRename('),
            'onFileNameChanged must delegate to AttachmentManager.validateAttachmentRename');
        assert(kantanMdCode.includes('validateAndNormalizePrintProfile(') &&
            kantanMdCode.includes('computePageBreakModel(') &&
            kantanMdCode.includes('mapBreaksToScreenPositions(') &&
            kantanMdCode.includes('SettingsUi.syncToolbarToggleBlink('),
            'updatePageBreaks and toolbar-toggle blink attention must delegate to SettingsUi');
        assert(kantanMdCode.includes('SaveExport.cleanupTemporaryDomForSave(document)'),
            'getHTMLForSave must call SaveExport.cleanupTemporaryDomForSave');
        assert(kantanMdCode.includes('UpdateInit.createEventRegistry(') &&
            kantanMdCode.includes('UpdateInit.resolveUpdateScriptUrl(') &&
            kantanMdCode.includes('UpdateInit.hideSettingsPanel('),
            'event registration, update URL resolution, and settings panel auto-close must delegate to UpdateInit');
        const kantanUpdateCode = fs.readFileSync(path.join(rootDir, 'src', 'kantanUpdate.js'), 'utf-8');
        assert(kantanUpdateCode.includes('UpdateInit.hideSettingsPanel(') &&
            kantanUpdateCode.includes('UpdateInit.resolveCssAfterUpdate('),
            'kantanUpdate.js must delegate settings panel hiding and CSS overwrite resolution to UpdateInit');
    });

    // 9. Release promotion immutability, manifest verification, and version mismatch rejection (R1, R2, R4)
    test('promoteRelease copies verified preview artifacts without mutation and rejects version or manifest mismatches', () => {
        const { promoteRelease, ARTIFACT_FILES, computeSha256 } = require('../scripts/promote-release');
        const tmpDir = fs.mkdtempSync(path.join(rootDir, 'dist', 'promo-test-'));
        try {
            fs.mkdirSync(path.join(tmpDir, 'dist', 'preview'), { recursive: true });
            fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
            fs.copyFileSync(path.join(rootDir, 'ktm-new.html'), path.join(tmpDir, 'ktm-new.html'));
            fs.copyFileSync(path.join(rootDir, 'src', 'kantanVersion.txt'), path.join(tmpDir, 'src', 'kantanVersion.txt'));
            const manifestSrc = path.join(rootDir, 'dist', 'preview', 'build-manifest.json');
            if (fs.existsSync(manifestSrc)) {
                fs.copyFileSync(manifestSrc, path.join(tmpDir, 'dist', 'preview', 'build-manifest.json'));
            }

            const expectedVer = fs.readFileSync(path.join(tmpDir, 'src', 'kantanVersion.txt'), 'utf-8').trim();
            const beforeHashes = {};
            for (const f of ARTIFACT_FILES) {
                const buf = fs.readFileSync(path.join(rootDir, 'dist', 'preview', f));
                beforeHashes[f] = computeSha256(buf);
                fs.writeFileSync(path.join(tmpDir, 'dist', 'preview', f), buf);
            }

            // Mismatched version tag must be rejected without mutating any preview file
            assert.throws(() => {
                promoteRelease({ rootDir: tmpDir, versionTag: 'v9.9.9-invalid', requireManifest: true });
            }, /does not match verified/);

            const manifestPath = path.join(tmpDir, 'dist', 'preview', 'build-manifest.json');
            const originalManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

            // Mismatched sourceSha must be rejected without mutating any preview file
            assert.throws(() => {
                promoteRelease({
                    rootDir: tmpDir,
                    versionTag: expectedVer,
                    expectedSourceSha: '0000000000000000000000000000000000000000',
                    requireManifest: true
                });
            }, /sourceSha/);

            // Missing or empty sourceSha in manifest must be rejected even when version and file hashes match
            const manifestWithoutSha = { ...originalManifest };
            delete manifestWithoutSha.sourceSha;
            fs.writeFileSync(manifestPath, JSON.stringify(manifestWithoutSha, null, 2), 'utf-8');
            assert.throws(() => {
                promoteRelease({
                    rootDir: tmpDir,
                    versionTag: expectedVer,
                    expectedSourceSha: originalManifest.sourceSha,
                    requireManifest: true
                });
            }, /missing a valid sourceSha/);

            // Restore valid manifest
            fs.writeFileSync(manifestPath, JSON.stringify(originalManifest, null, 2), 'utf-8');

            for (const f of ARTIFACT_FILES) {
                assert.strictEqual(computeSha256(fs.readFileSync(path.join(tmpDir, 'dist', 'preview', f))), beforeHashes[f],
                    `Rejected promotion must not mutate dist/preview/${f}`);
            }

            // Matching version tag and sourceSha must promote byte-for-byte with 100% SHA-256 identity
            const res = promoteRelease({
                rootDir: tmpDir,
                versionTag: expectedVer,
                expectedSourceSha: originalManifest.sourceSha,
                requireManifest: true
            });
            assert.strictEqual(res.ok, true);
            for (const f of ARTIFACT_FILES) {
                const afterPrev = computeSha256(fs.readFileSync(path.join(tmpDir, 'dist', 'preview', f)));
                const afterRel = computeSha256(fs.readFileSync(path.join(tmpDir, 'dist', f)));
                assert.strictEqual(afterPrev, beforeHashes[f], `dist/preview/${f} must remain unchanged after promotion`);
                assert.strictEqual(afterRel, beforeHashes[f], `dist/${f} must match verified preview SHA-256`);
            }
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    // 10. Release promotion from a dedicated verified-artifact directory with rebuild cross-check and master worktree sync (R2)
    test('promoteRelease verifies external artifacts against a rebuild, syncs a master worktree byte-for-byte, and never rewrites preview files', () => {
        const { promoteRelease, ARTIFACT_FILES, computeSha256 } = require('../scripts/promote-release');
        const tmpDir = fs.mkdtempSync(path.join(rootDir, 'dist', 'promo-r2-test-'));
        try {
            const tagTree = path.join(tmpDir, 'tag-commit');      // checked-out release commit (verification tree)
            const masterTree = path.join(tmpDir, 'master');       // worktree of origin/master, advanced beyond the tag
            const artifactDir = path.join(tmpDir, 'verified', 'dist', 'preview'); // downloaded CI artifact
            for (const dir of [path.join(tagTree, 'dist', 'preview'), path.join(tagTree, 'src'), path.join(masterTree, 'dist', 'preview'), path.join(masterTree, 'src'), artifactDir]) {
                fs.mkdirSync(dir, { recursive: true });
            }
            const version = fs.readFileSync(path.join(rootDir, 'src', 'kantanVersion.txt'), 'utf-8').trim();
            fs.writeFileSync(path.join(tagTree, 'src', 'kantanVersion.txt'), version + '\n');
            fs.writeFileSync(path.join(masterTree, 'src', 'kantanVersion.txt'), 'v9.99999999.9\n');
            fs.copyFileSync(path.join(rootDir, 'ktm-new.html'), path.join(tagTree, 'ktm-new.html'));
            fs.copyFileSync(path.join(rootDir, 'ktm-new.html'), path.join(masterTree, 'ktm-new.html'));

            const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'dist', 'preview', 'build-manifest.json'), 'utf-8'));
            const verifiedHashes = {};
            const masterPreviewHashes = {};
            for (const f of ARTIFACT_FILES) {
                const buf = fs.readFileSync(path.join(rootDir, 'dist', 'preview', f));
                verifiedHashes[f] = computeSha256(buf);
                fs.writeFileSync(path.join(artifactDir, f), buf);        // CI artifact of the tag commit
                fs.writeFileSync(path.join(tagTree, 'dist', 'preview', f), buf); // rebuilt from the tag commit
                const newerPreview = Buffer.concat([buf, Buffer.from('\n<!-- newer master preview -->\n')]);
                fs.writeFileSync(path.join(masterTree, 'dist', 'preview', f), newerPreview); // master moved on
                masterPreviewHashes[f] = computeSha256(newerPreview);
            }
            fs.writeFileSync(path.join(artifactDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2));
            fs.writeFileSync(path.join(tagTree, 'dist', 'preview', 'build-manifest.json'), JSON.stringify(manifest, null, 2));

            // Rebuild mismatch (artifact does not belong to the checked-out commit) must be rejected before any copy
            const tamperedRebuild = path.join(tmpDir, 'tampered-rebuild');
            fs.mkdirSync(tamperedRebuild, { recursive: true });
            for (const f of ARTIFACT_FILES) {
                fs.writeFileSync(path.join(tamperedRebuild, f), fs.readFileSync(path.join(artifactDir, f)) + ' ');
            }
            assert.throws(() => promoteRelease({
                rootDir: tagTree,
                versionTag: version,
                expectedSourceSha: manifest.sourceSha,
                requireManifest: true,
                artifactDir,
                crossCheckDir: tamperedRebuild,
                syncRoots: [masterTree]
            }), /cross-check failure/);
            assert(!fs.existsSync(path.join(tagTree, 'dist', 'ktm-full.html')), 'rejected promotion must not copy anything into dist/');
            assert(!fs.existsSync(path.join(masterTree, 'dist', 'ktm-full.html')), 'rejected promotion must not touch the sync root');

            // Misconfiguration guards
            assert.throws(() => promoteRelease({ rootDir: tagTree, versionTag: version, artifactDir: path.join(tagTree, 'dist') }), /must not be the production dist/);
            assert.throws(() => promoteRelease({ rootDir: tagTree, versionTag: version, artifactDir, syncRoots: [tagTree] }), /sync root must differ/);

            const res = promoteRelease({
                rootDir: tagTree,
                versionTag: version,
                expectedSourceSha: manifest.sourceSha,
                requireManifest: true,
                artifactDir,
                crossCheckDir: path.join(tagTree, 'dist', 'preview'),
                syncRoots: [masterTree]
            });
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.targetDirs.length, 2);

            for (const f of ARTIFACT_FILES) {
                assert.strictEqual(computeSha256(fs.readFileSync(path.join(artifactDir, f))), verifiedHashes[f], `verified artifact ${f} must stay unchanged`);
                assert.strictEqual(computeSha256(fs.readFileSync(path.join(tagTree, 'dist', f))), verifiedHashes[f], `tag tree dist/${f} must match verified SHA-256`);
                assert.strictEqual(computeSha256(fs.readFileSync(path.join(masterTree, 'dist', f))), verifiedHashes[f], `master worktree dist/${f} must match verified SHA-256`);
                assert.strictEqual(computeSha256(fs.readFileSync(path.join(masterTree, 'dist', 'preview', f))), masterPreviewHashes[f],
                    `master worktree dist/preview/${f} must keep the newer preview (release must not roll preview back)`);
            }
            assert.strictEqual(fs.readFileSync(path.join(masterTree, 'src', 'kantanVersion.txt'), 'utf-8').trim(), 'v9.99999999.9',
                'promotion must never rewrite src/kantanVersion.txt of the sync root');
            assert(fs.existsSync(path.join(masterTree, 'dist', 'build-manifest.json')), 'manifest must accompany promoted artifacts in the sync root');

            // Only the production size row is rewritten in the sync root; the preview row keeps the newer preview sizes
            const ktmNew = fs.readFileSync(path.join(masterTree, 'ktm-new.html'), 'utf-8');
            const previewIdx = ktmNew.indexOf('dist/preview/ktm-full.html');
            assert(previewIdx !== -1 && /<td>空の容量<\/td>/.test(ktmNew.slice(previewIdx)), 'preview size row must remain present');
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    // 11. Markdown drag-and-drop transcription unit tests
    test('AttachmentManager handles Markdown drop edition, file extension, MIME guard, and size limit', () => {
        // isMarkdownDropSupportedEdition
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition('full'), true);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition(' full '), true);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition('lite'), false);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition('std'), false);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition('dev'), false);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition(''), false);
        assert.strictEqual(AttachmentManager.isMarkdownDropSupportedEdition(null), false);

        // isMarkdownFile
        assert.strictEqual(AttachmentManager.isMarkdownFile('readme.md'), true);
        assert.strictEqual(AttachmentManager.isMarkdownFile('README.MD'), true);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'doc.md', type: '' }), true);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'doc.md', type: 'text/markdown' }), true);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'doc.md', type: 'text/plain' }), true);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'doc.txt', type: 'text/plain' }), false);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'doc.html', type: 'text/html' }), false);
        // MIME disguise protection
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'fake.md', type: 'image/png' }), false);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'fake.md', type: 'video/mp4' }), false);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'fake.md', type: 'application/pdf' }), false);
        assert.strictEqual(AttachmentManager.isMarkdownFile({ name: 'fake.md', type: 'application/zip' }), false);

        // validateMarkdownDropFile
        assert.deepStrictEqual(AttachmentManager.validateMarkdownDropFile(null), { valid: false, reason: 'invalid-file' });
        assert.deepStrictEqual(AttachmentManager.validateMarkdownDropFile({ name: 'test.png', size: 100 }), { valid: false, reason: 'not-markdown' });
        assert.deepStrictEqual(AttachmentManager.validateMarkdownDropFile({ name: 'test.md', size: 10 * 1024 * 1024 + 1 }), { valid: false, reason: 'too-large' });
        assert.deepStrictEqual(AttachmentManager.validateMarkdownDropFile({ name: 'test.md', size: 1024 }), { valid: true });
    });

    test('SaveExport normalizes dropped Markdown text, protects leading newline, and sanitizes filenames', () => {
        // normalizeDroppedMarkdownText
        assert.deepStrictEqual(SaveExport.normalizeDroppedMarkdownText(123), { valid: false, text: '', reason: 'invalid-text' });
        assert.deepStrictEqual(SaveExport.normalizeDroppedMarkdownText('hello\x00world'), { valid: false, text: '', reason: 'binary-content' });
        const bomNormalized = SaveExport.normalizeDroppedMarkdownText('\uFEFF# Header\r\nLine 2\rLine 3\n');
        assert.strictEqual(bomNormalized.valid, true);
        assert.strictEqual(bomNormalized.text, '# Header\nLine 2\nLine 3\n');

        // formatMarkdownForTextareaContent
        assert.strictEqual(SaveExport.formatMarkdownForTextareaContent(''), '');
        assert.strictEqual(SaveExport.formatMarkdownForTextareaContent('# Title'), '# Title');
        assert.strictEqual(SaveExport.formatMarkdownForTextareaContent('\n# Title with leading blank line'), '\n\n# Title with leading blank line');

        // buildTranscribedHtmlFileName
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('my-notes.md'), { baseTitle: 'my-notes', fileName: 'my-notes.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('C:\\Users\\test\\docs\\report.MD'), { baseTitle: 'report', fileName: 'report.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('../../traversal.md'), { baseTitle: 'traversal', fileName: 'traversal.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('bad:<>|?*name.md'), { baseTitle: 'bad______name', fileName: 'bad______name.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('CON.md'), { baseTitle: '_CON', fileName: '_CON.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('nul.txt.md'), { baseTitle: '_nul.txt', fileName: '_nul.txt.html' });
        assert.deepStrictEqual(SaveExport.buildTranscribedHtmlFileName('.md'), { baseTitle: '無題', fileName: '無題.html' });
        const longName = 'a'.repeat(200) + '.md';
        const longResult = SaveExport.buildTranscribedHtmlFileName(longName);
        assert.strictEqual(longResult.baseTitle.length, 120);
        assert.strictEqual(longResult.fileName, 'a'.repeat(120) + '.html');
    });

    test('SaveExport.buildCleanStandaloneHtmlForMarkdown initializes clone DOM, transfers markdown safely, and preserves source DOM', () => {
        const titleObj = { textContent: '' };
        const editorObj = { textContent: '' };
        const sourceDoc = {
            documentElement: {
                cloneNode(deep) {
                    return {
                        removeAttribute() {},
                        querySelector(sel) {
                            if (sel === 'title') return titleObj;
                            if (sel === 'body') return { className: '' };
                            if (sel === '#editor') return editorObj;
                            return null;
                        },
                        querySelectorAll(sel) { return []; },
                        get innerHTML() {
                            return '<head><title>' + titleObj.textContent + '</title></head><body><textarea id="editor">' + editorObj.textContent + '</textarea><script id="kantanMarkdownJs"></script></body>';
                        }
                    };
                }
            }
        };

        const resultHtml = SaveExport.buildCleanStandaloneHtmlForMarkdown(sourceDoc, {
            markdownText: '# Transcribed Markdown\nLine 2',
            baseTitle: 'transcribed-doc',
            defaultCssText: 'body { font-size: 14px; }'
        });

        assert(resultHtml.startsWith('<!doctype html>\n<html>\n'));
        assert(resultHtml.includes('transcribed-doc'));
    });

    test('kantanMarkdown.js integrates handleDroppedFiles and delegates to AttachmentManager & SaveExport', () => {
        const code = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');
        assert(code.includes('handleDroppedFiles(e.dataTransfer.files)'), 'drop handler must call handleDroppedFiles');
        assert(code.includes('AttachmentManager.isMarkdownDropSupportedEdition('), 'handleDroppedFiles must check isMarkdownDropSupportedEdition');
        assert(code.includes('AttachmentManager.isMarkdownFile('), 'handleDroppedFiles must check isMarkdownFile');
        assert(code.includes('.validateMarkdownDropFile('), 'transcribeMarkdownFileToNewKantanHtml must validate via AttachmentManager');
        assert(code.includes('.normalizeDroppedMarkdownText('), 'transcribeMarkdownFileToNewKantanHtml must normalize markdown text');
        assert(code.includes('.buildTranscribedHtmlFileName('), 'transcribeMarkdownFileToNewKantanHtml must build filename');
        assert(code.includes('.buildCleanStandaloneHtmlForMarkdown('), 'transcribeMarkdownFileToNewKantanHtml must build clean standalone html');
        assert(code.includes('.triggerBlobDownload('), 'transcribeMarkdownFileToNewKantanHtml must trigger download');
    });

    // 10. Marked HTML-block & tag-boundary break fix tests
    test('PreviewMermaid.installMarkedHtmlBreakFix eliminates spurious <br> in raw HTML tables and tag boundaries while keeping breaks:true for Markdown', () => {
        const vm = require('vm');
        const markedCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'marked.min.js'), 'utf-8');
        const qiitaCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'qiita_marker.js'), 'utf-8');

        function makeMarked(withFix) {
            const sb = { window: {}, document: undefined };
            sb.window = sb;
            vm.createContext(sb);
            vm.runInContext(markedCode, sb);
            vm.runInContext(qiitaCode, sb);
            if (withFix) {
                assert.strictEqual(PreviewMermaid.installMarkedHtmlBreakFix(sb.marked), true);
                assert.strictEqual(PreviewMermaid.installMarkedHtmlBreakFix(sb.marked), false, 'Second install must be idempotent no-op');
            }
            return sb.marked;
        }

        const mNoFix = makeMarked(false);
        const mFixed = makeMarked(true);

        // 1) Raw HTML table block and .warn container must match breaks:false output
        const htmlSample = [
            '<div class="warn">',
            '**注意：説明**',
            '',
            '<table>',
            '<tr>',
            '<td>セル1</td>',
            '<td><b>強調</b></td>',
            '</tr>',
            '</table>',
            '<br>補足テキスト',
            '',
            '</div>',
            '',
            '説明文',
            '<br>注記',
            '',
            '<table border="1">',
            '  <tr>',
            '    <th>項目</th>',
            '    <th>内容</th>',
            '  </tr>',
            '  <tr>',
            '    <td><strong>料金</strong></td>',
            '    <td>無料<br>（条件あり）</td>',
            '  </tr>',
            '</table>'
        ].join('\n');
        assert.strictEqual(
            mFixed(htmlSample, { gfm: true, tables: true, breaks: true }),
            mNoFix(htmlSample, { gfm: true, tables: true, breaks: false }),
            'HTML blocks and explicit <br> with breaks:true must match breaks:false output'
        );

        // 2) Opening HTML tag followed by newline (e.g. <a>\ntext</a>) must not inject <br>
        const anchorOut = mFixed('▶<b><a href="https://example.com" target="_blank">\nリンク文字列</a></b>', { gfm: true, tables: true, breaks: true });
        assert(!anchorOut.includes('<br>'), 'Opening tag followed by newline must not emit <br>');

        // 3) Explicit <br>\n and \n<br> do not double, while intentional <br><br> is preserved
        assert.strictEqual(mFixed('hoge<br>\nhuga', { gfm: true, tables: true, breaks: true }), '<p>hoge<br>\nhuga</p>\n');
        assert.strictEqual(mFixed('hoge\n<br>huga', { gfm: true, tables: true, breaks: true }), '<p>hoge\n<br>huga</p>\n');
        assert.strictEqual(mFixed('hoge<br><br>huga', { gfm: true, tables: true, breaks: true }), '<p>hoge<br><br>huga</p>\n');

        // 4) Normal Markdown soft line breaks and closing-tag + newline continue to emit <br>
        assert.strictEqual(mFixed('1行目\n2行目\n3行目', { gfm: true, tables: true, breaks: true }), '<p>1行目<br>2行目<br>3行目</p>\n');
        assert.strictEqual(mFixed('<b>太字</b>\n次の行', { gfm: true, tables: true, breaks: true }), '<p><b>太字</b><br>次の行</p>\n');

        // 5) Inline code spans are never altered
        assert.strictEqual(
            mFixed('`<a href="x">\ntext` と `a<br>\nb`', { gfm: true, tables: true, breaks: true }),
            '<p><code>&lt;a href=&quot;x&quot;&gt;\ntext</code> と <code>a&lt;br&gt;\nb</code></p>\n'
        );

        // 6) Raw table embedded directly in paragraph (no blank line before) or unclosed during editing
        const inlineTblOut = mFixed('前段落\n<table>\n  <tr>\n    <td>A</td>\n  </tr>\n</table>', { gfm: true, tables: true, breaks: true });
        assert(!inlineTblOut.includes('<table><br>') && !inlineTblOut.includes('<tr><br>') && !inlineTblOut.includes('</td><br>'));

        // 7) Qiita Note containing raw table
        const qiitaTblOut = mFixed(':::note info\n<table>\n<tr>\n<td>A</td>\n</tr>\n</table>\n:::', { gfm: true, tables: true, breaks: true });
        assert(qiitaTblOut.includes('class="note info"') && !qiitaTblOut.includes('<br>'));

        // 8) kantanMarkdown.js invokes installMarkedHtmlBreakFix
        const ktmCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');
        assert(ktmCode.includes('installMarkedHtmlBreakFix(marked)'), 'kantanMarkdown.js must initialize installMarkedHtmlBreakFix(marked)');

        // 9) ReDoS safety check
        const t0 = Date.now();
        const stress = '<a ' + 'x='.repeat(3000) + '\n' + '<table>\n'.repeat(500) + '<br>\n'.repeat(500);
        mFixed(stress, { gfm: true, tables: true, breaks: true });
        assert(Date.now() - t0 < 500, 'maskInlineHtmlBoundaryNewlines must complete quickly without ReDoS');
    });

    // 11. Marked <details> block parsing fix tests
    test('PreviewMermaid.installMarkedDetailsFix parses code fences, headings, lists, tables, and quotes inside <details>', () => {
        const vm = require('vm');
        const markedCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'marked.min.js'), 'utf-8');
        const qiitaCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'qiita_marker.js'), 'utf-8');

        const sb = { window: {}, document: undefined };
        sb.window = sb;
        vm.createContext(sb);
        vm.runInContext(markedCode, sb);
        vm.runInContext(qiitaCode, sb);
        assert.strictEqual(PreviewMermaid.installMarkedHtmlBreakFix(sb.marked), true);
        assert.strictEqual(PreviewMermaid.installMarkedDetailsFix(sb.marked), true);
        assert.strictEqual(PreviewMermaid.installMarkedDetailsFix(sb.marked), false, 'Second install must be idempotent no-op');
        const m = sb.marked;
        const opts = { gfm: true, tables: true, breaks: true };

        const detailsDoc = [
            '<details>',
            '<summary>手動で実行する場合の手順</summary>',
            '',
            '### 8.1. ファイル転送',
            '',
            '- 手順1: 実行する',
            '- 手順2: 確認する',
            '',
            '```bash',
            'echo "line1"',
            'echo "line2_with_underscore"',
            '```',
            '',
            '> [!IMPORTANT]',
            '> 重要事項です',
            '',
            '| 列A | 列B |',
            '| --- | --- |',
            '| 値1 | 値2 |',
            '</details>'
        ].join('\n');
        const out = m(detailsDoc, opts);
        assert(out.includes('<details>') && out.includes('</details>'), 'Must preserve <details> and </details>');
        assert(out.includes('<summary>手動で実行する場合の手順</summary>'), 'Must preserve <summary>');
        assert(/<h3[^>]*>8\.1\. ファイル転送<\/h3>/.test(out), 'Must parse ### heading inside <details>');
        assert(out.includes('<ul>') && out.includes('<li>手順1: 実行する</li>'), 'Must parse list inside <details>');
        assert(out.includes('<pre><code class="lang-bash">echo &quot;line1&quot;\necho &quot;line2_with_underscore&quot;\n</code></pre>'),
            'Must parse fenced code block as <pre><code> preserving newlines inside <details>');
        assert(out.includes('<blockquote>') && out.includes('[!IMPORTANT]'), 'Must parse blockquote / alert source inside <details>');
        assert(out.includes('<table>') && out.includes('<td>値1</td>'), 'Must parse table directly followed by </details> without blank line');

        const tightOut = m('<details>\n<summary>tight</summary>\n\n段落1\n</details>\n\n<details>\n<summary>list</summary>\n\n- A\n- B\n</details>\n\n<details>\n<summary>bq</summary>\n\n> 引用\n</details>', opts);
        assert(tightOut.includes('<p>段落1</p>\n</details>'), 'Paragraph must terminate before </details>');
        assert(tightOut.includes('<li>B</li>\n</ul>\n</details>'), 'List must terminate before </details>');
        assert(tightOut.includes('</blockquote>\n</details>'), 'Blockquote must terminate before </details>');
    });

    test('PreviewMermaid.installMarkedDetailsFix supports nesting, Qiita Note, footnotes, XSS/ReDoS protection, and kantanMarkdown.js hooks', () => {
        const vm = require('vm');
        const Footnotes = require('../src/js/modules/footnotes');
        const markedCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'marked.min.js'), 'utf-8');
        const qiitaCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'qiita_marker.js'), 'utf-8');

        const sb = { window: {}, document: undefined };
        sb.window = sb;
        vm.createContext(sb);
        vm.runInContext(markedCode, sb);
        vm.runInContext(qiitaCode, sb);
        PreviewMermaid.installMarkedHtmlBreakFix(sb.marked);
        PreviewMermaid.installMarkedDetailsFix(sb.marked);
        const m = sb.marked;
        const opts = { gfm: true, tables: true, breaks: true };

        const nestedOut = m('<details open data-x="a>b">\n<summary>外</summary>\n\n<details>\n<summary>内</summary>\n\n```\ninner_code\n```\n</details>\n</details>', opts);
        assert(nestedOut.includes('<details open data-x="a>b">') && nestedOut.includes('<pre><code>inner_code\n</code></pre>'),
            'Nested <details> and quoted > attribute must parse cleanly');

        const listNestedOut = m('- 親項目\n\n  <details>\n  <summary>子詳細</summary>\n\n  ```\n  in_list\n  ```\n  </details>\n', opts);
        assert(listNestedOut.includes('<ul>') && listNestedOut.includes('<pre><code>in_list\n</code></pre>'),
            '<details> inside list item must parse code fence');

        const qiitaInDetails = m('<details>\n<summary>note入</summary>\n\n:::note warn\n警告本文\n:::\n</details>', opts);
        assert(qiitaInDetails.includes('class="note warn"') && qiitaInDetails.includes('</details>'),
            'Qiita note inside <details> must render');
        const detailsInQiita = m(':::note info\n<details>\n<summary>内詳細</summary>\n\n```\ncode_in_note\n```\n</details>\n:::', opts);
        assert(detailsInQiita.includes('class="note info"') && detailsInQiita.includes('<pre><code>code_in_note\n</code></pre>'),
            '<details> inside Qiita note must render code fence');

        m.setOptions(opts);
        const fnOut = Footnotes.render('<details>\n<summary>脚注あり</summary>\n\n本文参照[^fn1]\n</details>\n\n[^fn1]: 脚注の説明', m);
        assert(fnOut.includes('class="footnote-ref"') && fnOut.includes('脚注の説明'),
            'Footnotes inside <details> must resolve with Footnotes.render');

        const codeGuardOut = m('```html\n<details>\n<script>alert(1)</script>\n</details>\n```', opts);
        assert(codeGuardOut.includes('&lt;details&gt;') && codeGuardOut.includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
            !codeGuardOut.includes('<script>alert(1)</script>'),
            'Literal <details> and <script> inside code fences must remain escaped');

        const oneLineOut = m('<details><summary>一言</summary>インライン内容</details>', opts);
        assert(oneLineOut.includes('<details><summary>一言</summary>インライン内容</details>'),
            'Single-line <details> must remain intact');
        const brokenSummaryOut = m('<details>\n<summary>閉じ忘れ\n</details>\n\n<details>\n<summary>次</summary>\n\n```\nok\n```\n</details>', opts);
        assert(brokenSummaryOut.includes('<pre><code>ok\n</code></pre>'),
            'Malformed unclosed <summary> must not swallow following <details> block');

        const t0 = Date.now();
        const stress = '<details ' + 'a="b" '.repeat(3000) + '\n<summary>' + 'x'.repeat(3000) + '\n' + 'text\n'.repeat(200) + '</details>';
        m(stress, opts);
        assert(Date.now() - t0 < 500, 'installMarkedDetailsFix must complete quickly without ReDoS');

        const ktmCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');
        const qiitaIdx = ktmCode.indexOf('QiitaMarker.install(marked)');
        const breakIdx = ktmCode.indexOf('installMarkedHtmlBreakFix(marked)');
        const detailsIdx = ktmCode.indexOf('installMarkedDetailsFix(marked)');
        assert(qiitaIdx !== -1 && breakIdx > qiitaIdx && detailsIdx > breakIdx,
            'kantanMarkdown.js must initialize QiitaMarker -> installMarkedHtmlBreakFix -> installMarkedDetailsFix in order');
        assert(ktmCode.includes('addEventListener("toggle", onDetailsToggle, true)') &&
            ktmCode.includes('removeEventListener("toggle", onDetailsToggle, true)') &&
            ktmCode.includes('schedulePageBreakUpdate("details-toggle")') &&
            ktmCode.includes('flattenOpenDetails(') &&
            !ktmCode.includes('"html,body{font-family:var(--font-sans);font-size:14px;color:var(--text)}"'),
            'kantanMarkdown.js must track <details> toggle, flatten open <details> for page-break measurement, and keep root 1rem=16px');

        // TABLE thead orphan avoidance: when only thead fits before page end, move entire table to next page
        const theadTableModel = SettingsUi.computePageBreakModel([
            { blockIndex: 0, tagName: 'P', top: 0, bottom: 960, height: 960 },
            {
                blockIndex: 1, tagName: 'TABLE', top: 970, bottom: 1260, height: 290,
                subItems: [
                    { subIndex: 0, isThead: true, top: 970, bottom: 1030, height: 60 },
                    { subIndex: 1, isThead: false, top: 1030, bottom: 1260, height: 230 }
                ]
            }
        ], { pageHeightPx: 1047, pageWidthPx: 718 });
        assert.strictEqual(theadTableModel.breaks.length, 1);
        assert.strictEqual(theadTableModel.breaks[0].blockIndex, 1);
        assert.strictEqual(theadTableModel.breaks[0].anchorType, 'before-block',
            'TABLE whose thead alone fits on previous page must move whole table via before-block');
    });

    // 12. Page-break indicator drift prevention regression tests
    test('Page-break measurement guards against 1rem drift, multi-row thead orphans, open <details> nesting, and complex list splits', () => {
        const ktmCode = fs.readFileSync(path.join(rootDir, 'src', 'js', 'kantanMarkdown.js'), 'utf-8');

        // 1) Root 1rem=16px preservation (no html font-size:14px override)
        const cssStart = ktmCode.indexOf('function buildSharedPrintMeasurementCss()');
        const cssEnd = ktmCode.indexOf('function ensurePrintMeasureFrame(');
        assert(cssStart !== -1 && cssEnd > cssStart);
        const cssBody = ktmCode.slice(cssStart, cssEnd);
        assert(cssBody.includes('"body{font-family:var(--font-sans);font-size:14px;color:var(--text)}"'),
            'Measurement CSS must apply font-size:14px only to body so 1rem remains 16px');
        assert(!/html\s*,\s*body\s*\{[^}]*font-size\s*:\s*14px/.test(cssBody),
            'Measurement CSS must not override html font-size (causes rem margin/padding drift)');

        // 2) Symmetric open <details> flattening & complex list handling between measure and screen
        assert(ktmCode.includes('var flatEls = flattenOpenDetails(bodyChildren);') &&
            ktmCode.includes('var flatMeasured = flattenOpenDetails(measuredNodeList);'));
        assert(ktmCode.includes('function isComplexList(el)') && (ktmCode.match(/!isComplexList\(/g) || []).length >= 2);
        assert(ktmCode.includes('el.parentNode !== previewerEl') &&
            ktmCode.includes('resolveCharOffsetTopInElement(el, charOffset, previewerEl, elTop)'));

        // 3) Multi-row thead orphan avoidance vs normal mid-tbody split
        const multiThead = SettingsUi.computePageBreakModel([
            { blockIndex: 0, tagName: 'P', top: 0, bottom: 920, height: 920 },
            { blockIndex: 1, tagName: 'TABLE', top: 930, bottom: 1300, height: 370, subItems: [
                { subIndex: 0, isThead: true, top: 930, bottom: 980, height: 50 },
                { subIndex: 1, isThead: true, top: 980, bottom: 1030, height: 50 },
                { subIndex: 2, isThead: false, top: 1030, bottom: 1300, height: 270 }
            ] }
        ], { pageHeightPx: 1047, pageWidthPx: 718 });
        assert.strictEqual(multiThead.breaks.length, 1);
        assert.strictEqual(multiThead.breaks[0].anchorType, 'before-block');

        const midTbody = SettingsUi.computePageBreakModel([
            { blockIndex: 0, tagName: 'P', top: 0, bottom: 800, height: 800 },
            { blockIndex: 1, tagName: 'TABLE', top: 810, bottom: 1200, height: 390, subItems: [
                { subIndex: 0, isThead: true, top: 810, bottom: 860, height: 50 },
                { subIndex: 1, isThead: false, top: 860, bottom: 1020, height: 160 },
                { subIndex: 2, isThead: false, top: 1020, bottom: 1200, height: 180 }
            ] }
        ], { pageHeightPx: 1047, pageWidthPx: 718 });
        assert.strictEqual(midTbody.breaks.length, 1);
        assert.strictEqual(midTbody.breaks[0].anchorType, 'inside-block');
        assert.strictEqual(midTbody.breaks[0].subIndex, 2);

        // 4) Flattened open <details> with H3 + complex UL (<pre> charOffset lines) maps accurately
        const detailsModel = SettingsUi.computePageBreakModel([
            { blockIndex: 0, tagName: 'SUMMARY', top: 0, bottom: 24, height: 24 },
            { blockIndex: 1, tagName: 'H3', top: 44, bottom: 76, height: 32, isHeading: true },
            { blockIndex: 2, tagName: 'UL', top: 90, bottom: 1250, height: 1160, subItems: [
                { subIndex: 0, top: 90, bottom: 110, height: 20, charOffset: 0 },
                { subIndex: 1, top: 1020, bottom: 1040, height: 20, charOffset: 210 },
                { subIndex: 2, top: 1048, bottom: 1068, height: 20, charOffset: 260 },
                { subIndex: 3, top: 1230, bottom: 1250, height: 20, charOffset: 420 }
            ] }
        ], { pageHeightPx: 1047, pageWidthPx: 718 });
        assert.strictEqual(detailsModel.breaks.length, 1);
        assert.strictEqual(detailsModel.breaks[0].blockIndex, 2);
        assert.strictEqual(detailsModel.breaks[0].anchorType, 'inside-block');
        assert.strictEqual(detailsModel.breaks[0].charOffset, 260);

        const mapped = SettingsUi.mapBreaksToScreenPositions(detailsModel.breaks, [
            { blockIndex: 0, isToc: false, top: 100, bottom: 124, height: 24, subItems: [] },
            { blockIndex: 1, isToc: false, top: 144, bottom: 176, height: 32, subItems: [] },
            { blockIndex: 2, isToc: false, top: 190, bottom: 1500, height: 1310, subItems: [], resolveCharOffsetTop: (off) => (off === 260 ? 1245 : null) }
        ]);
        assert.strictEqual(mapped.length, 1);
        assert.strictEqual(mapped[0].screenY, 1245);
    });

    // Run the actual Range collector against deterministic line boxes. No document data required.
    function measureLines(tagName, lines, title = null) {
        const source = fs.readFileSync(path.join(rootDir, 'src/js/kantanMarkdown.js'), 'utf8');
        const start = source.indexOf('function isComplexList(');
        const end = source.indexOf('function resolveCharOffsetTopInElement(', start);
        assert(start >= 0 && end > start);
        const collect = require('vm').runInNewContext(source.slice(start, end) + '\ncollectMeasuredSubItems');
        let current = -1;
        const doc = {
            defaultView: { getComputedStyle: () => ({ orphans: '2', widows: '2' }) },
            createTreeWalker: () => ({ nextNode() {
                const line = lines[++current];
                return line && { nodeValue: line[0], parentElement: { closest: () => line[3] || null } };
            } }),
            createRange: () => ({
                setStart() {}, setEnd() {},
                getClientRects() {
                    const [, top, bottom] = lines[current];
                    return [{ top, bottom, height: bottom - top }];
                }
            })
        };
        const el = {
            tagName,
            querySelectorAll: () => [],
            querySelector: selector => selector.includes('markdown-alert-title') ? title : ['UL', 'OL'].includes(tagName),
            getBoundingClientRect: () => ({ top: lines[0][1] - 8, bottom: lines.at(-1)[2] + 10 })
        };
        return collect(el, doc, 0);
    }

    test('Alert title can end a page; the next pair of headings fits before the following alert', () => {
        const lines = [['Note', 964, 980], ['Body', 996, 1016], ['More', 1016, 1036]];
        const title = { getBoundingClientRect: () => ({ bottom: 980 }) };
        const quote = { tagName: 'BLOCKQUOTE', top: 956, bottom: 1044 };
        const model = SettingsUi.computePageBreakModel([
            { ...quote, subItems: measureLines('BLOCKQUOTE', lines, title) },
            { tagName: 'H2', top: 1898, bottom: 1941 },
            { tagName: 'H3', top: 1961, bottom: 1993 },
            { tagName: 'BLOCKQUOTE', top: 2009, bottom: 2193 }
        ], { pageHeightPx: 1000 });
        assert.strictEqual(model.totalPages, 3);
        assert.deepStrictEqual(model.breaks.map(b => [b.pageNumber, b.blockIndex, b.charOffset, b.printY]),
            [[2, 0, 4, 996], [3, 3, null, 2009]]);
        const ordinary = SettingsUi.computePageBreakModel([
            { ...quote, subItems: measureLines('BLOCKQUOTE', lines) }
        ], { pageHeightPx: 1000 });
        assert.strictEqual(ordinary.breaks[0].anchorType, 'before-block');
    });

    test('Already grouped quote lines are not counted as a single orphan line', () => {
        const p = { tagName: 'P', getBoundingClientRect: () => ({ top: 950, bottom: 1030, height: 80 }) };
        const lines = [951, 971, 991, 1011].map(y => ['X', y, y + 18, p]);
        const subItems = measureLines('BLOCKQUOTE', lines);
        const quote = { tagName: 'BLOCKQUOTE', top: 950, bottom: 1030, subItems };
        const split = SettingsUi.computePageBreakModel([quote], { pageHeightPx: 1000 });
        assert.deepStrictEqual(split.breaks.map(b => [b.anchorType, b.charOffset]), [['inside-block', 2]]);
        const orphan = SettingsUi.computePageBreakModel([quote], { pageHeightPx: 975 });
        assert.strictEqual(orphan.breaks[0].anchorType, 'before-block');
    });

    test('Nested short code uses its outer box; long code can still break at a line', () => {
        const pre = { tagName: 'PRE', getBoundingClientRect: () => ({ top: 956, bottom: 1008, height: 52 }) };
        const lines = [['Intro', 916, 936], ['A', 964, 979, pre], ['B', 983, 998, pre], ['After', 1024, 1044]];
        const list = { tagName: 'UL', top: 916, bottom: 1044, subItems: measureLines('UL', lines) };
        const short = SettingsUi.computePageBreakModel([list], { pageHeightPx: 1000 });
        assert.deepStrictEqual(short.breaks.map(b => [b.printY, b.charOffset]), [[956, 5]]);

        const longPre = { tagName: 'PRE', getBoundingClientRect: () => ({ top: 946, bottom: 1036, height: 90 }) };
        const rows = [954, 973, 992, 1011].map(y => ['X', y, y + 15, longPre]);
        const long = SettingsUi.computePageBreakModel([
            { ...list, subItems: measureLines('UL', [lines[0], ...rows]) }
        ], { pageHeightPx: 1000 });
        assert.deepStrictEqual(long.breaks.map(b => [b.printY, b.charOffset]), [[992, 7]]);
    });

    test('A nested code footer that overflows moves the last two lines and preserves the final page', () => {
        const pre = { tagName: 'PRE', getBoundingClientRect: () => ({ top: 915, bottom: 1005, height: 90 }) };
        const rows = [923, 942, 961, 980].map(y => ['Line', y, y + 15, pre]);
        const subItems = measureLines('OL', [['Intro', 880, 900], ...rows]);
        const model = SettingsUi.computePageBreakModel([
            { tagName: 'OL', top: 880, bottom: 1005, subItems },
            { tagName: 'P', top: 1945, bottom: 1965 }
        ], { pageHeightPx: 1000 });
        assert.deepStrictEqual(model.breaks.map(b => [b.pageNumber, b.charOffset, b.printY]),
            [[2, 13, 961], [3, null, 1945]]);
        const oneLineFits = SettingsUi.computePageBreakModel([
            { tagName: 'OL', top: 880, bottom: 1005, subItems }
        ], { pageHeightPx: 940 });
        assert.strictEqual(oneLineFits.breaks[0].printY, 915);
    });

    test('Standalone six-line code moves the fifth line with the sixth, not just the sixth', () => {
        const lines = [908, 927, 946, 965, 984, 1003].map(y => ['X', y, y + 15]);
        const subItems = measureLines('PRE', lines);
        const model = SettingsUi.computePageBreakModel([
            { tagName: 'PRE', top: 900, bottom: 1028, subItems }
        ], { pageHeightPx: 1000 });
        assert.deepStrictEqual(model.breaks.map(b => [b.printY, b.charOffset]), [[984, 4]]);
    });

    console.log(`\nModules Unit Test Summary: ${passCount} passed, ${failCount} failed`);
    if (failCount > 0) process.exit(1);
    else process.exit(0);
}

runTests();


