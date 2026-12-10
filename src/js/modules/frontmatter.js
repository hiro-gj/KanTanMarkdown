/**
 * frontmatter.js
 * Lightweight, zero-dependency YAML frontmatter extractor, parser,
 * and GitHub-style HTML table renderer for KanTanMarkdown.
 */

(function (root) {
    'use strict';

    var MAX_LINES = 500;
    var MAX_BYTES = 65536;
    var MAX_DEPTH = 8;
    var MAX_NODES = 1000;
    var SAFE_HTTP_URL_RE = /^https?:\/\/[^\s<>"'`]+$/;

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function splitFrontmatter(markdown) {
        if (typeof markdown !== 'string' || markdown.length === 0) {
            return { hasFrontmatter: false, rawYaml: '', body: typeof markdown === 'string' ? markdown : '', lineCount: 0 };
        }
        var src = markdown.charCodeAt(0) === 0xFEFF ? markdown.slice(1) : markdown;
        var openMatch = src.match(/^---[ \t]*\r?\n/);
        if (!openMatch) {
            return { hasFrontmatter: false, rawYaml: '', body: markdown, lineCount: 0 };
        }
        var rest = src.slice(openMatch[0].length);
        var lines = rest.split(/\r?\n/);
        var closeLineIdx = -1;
        var limit = Math.min(lines.length, MAX_LINES);
        for (var i = 0; i < limit; i++) {
            if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[i])) {
                closeLineIdx = i;
                break;
            }
        }
        if (closeLineIdx === -1) {
            return { hasFrontmatter: false, rawYaml: '', body: markdown, lineCount: 0 };
        }
        var rawYaml = lines.slice(0, closeLineIdx).join('\n');
        if (rawYaml.length > MAX_BYTES) {
            return { hasFrontmatter: false, rawYaml: '', body: markdown, lineCount: 0 };
        }
        return {
            hasFrontmatter: true,
            rawYaml: rawYaml,
            body: lines.slice(closeLineIdx + 1).join('\n'),
            lineCount: closeLineIdx + 2
        };
    }

    function stripInlineComment(text) {
        var inSingle = false;
        var inDouble = false;
        for (var i = 0; i < text.length; i++) {
            var ch = text.charAt(i);
            if (ch === "'" && !inDouble) {
                inSingle = !inSingle;
            } else if (ch === '"' && !inSingle && (i === 0 || text.charAt(i - 1) !== '\\')) {
                inDouble = !inDouble;
            } else if (ch === '#' && !inSingle && !inDouble) {
                if (i === 0 || text.charAt(i - 1) === ' ' || text.charAt(i - 1) === '\t') {
                    return text.slice(0, i).replace(/[ \t]+$/, '');
                }
            }
        }
        return text.replace(/[ \t]+$/, '');
    }

    function unquoteScalar(raw) {
        var s = String(raw == null ? '' : raw).trim();
        if (s.length >= 2) {
            var f = s.charAt(0);
            var l = s.charAt(s.length - 1);
            if (f === '"' && l === '"') {
                return s.slice(1, -1)
                    .replace(/\\n/g, '\n')
                    .replace(/\\r/g, '\r')
                    .replace(/\\t/g, '\t')
                    .replace(/\\"/g, '"')
                    .replace(/\\\\/g, '\\');
            }
            if (f === "'" && l === "'") {
                return s.slice(1, -1).replace(/''/g, "'");
            }
        }
        return s;
    }

    function findKeyColonIndex(line) {
        var inSingle = false;
        var inDouble = false;
        for (var i = 0; i < line.length; i++) {
            var ch = line.charAt(i);
            if (ch === "'" && !inDouble) {
                inSingle = !inSingle;
            } else if (ch === '"' && !inSingle && (i === 0 || line.charAt(i - 1) !== '\\')) {
                inDouble = !inDouble;
            } else if (ch === ':' && !inSingle && !inDouble) {
                var next = i + 1 < line.length ? line.charAt(i + 1) : '';
                if (next === '' || next === ' ' || next === '\t') {
                    return i;
                }
            }
        }
        return -1;
    }

    function splitFlowItems(inner) {
        var items = [];
        var buf = '';
        var depthSq = 0;
        var depthCurly = 0;
        var inSingle = false;
        var inDouble = false;
        for (var i = 0; i < inner.length; i++) {
            var ch = inner.charAt(i);
            if (ch === "'" && !inDouble) {
                inSingle = !inSingle;
                buf += ch;
            } else if (ch === '"' && !inSingle && (i === 0 || inner.charAt(i - 1) !== '\\')) {
                inDouble = !inDouble;
                buf += ch;
            } else if (!inSingle && !inDouble) {
                if (ch === '[') depthSq++;
                else if (ch === ']') depthSq = Math.max(0, depthSq - 1);
                else if (ch === '{') depthCurly++;
                else if (ch === '}') depthCurly = Math.max(0, depthCurly - 1);
                else if (ch === ',' && depthSq === 0 && depthCurly === 0) {
                    items.push(buf.trim());
                    buf = '';
                    continue;
                }
                buf += ch;
            } else {
                buf += ch;
            }
        }
        if (buf.trim().length > 0) {
            items.push(buf.trim());
        }
        return items;
    }

    function parseInlineValue(raw, depth, state) {
        state.nodes++;
        if (state.nodes > MAX_NODES || depth > MAX_DEPTH) {
            return { type: 'scalar', value: String(raw == null ? '' : raw).trim() };
        }
        var cleaned = stripInlineComment(String(raw == null ? '' : raw).trim());
        if (!cleaned) {
            return { type: 'scalar', value: '' };
        }
        if (cleaned.charAt(0) === '[' && cleaned.charAt(cleaned.length - 1) === ']') {
            var seqParts = splitFlowItems(cleaned.slice(1, -1));
            var seqItems = [];
            for (var i = 0; i < seqParts.length; i++) {
                seqItems.push(parseInlineValue(seqParts[i], depth + 1, state));
            }
            return { type: 'seq', items: seqItems };
        }
        if (cleaned.charAt(0) === '{' && cleaned.charAt(cleaned.length - 1) === '}') {
            var mapParts = splitFlowItems(cleaned.slice(1, -1));
            var entries = [];
            for (var j = 0; j < mapParts.length; j++) {
                var cIdx = findKeyColonIndex(mapParts[j]);
                if (cIdx !== -1) {
                    var k = unquoteScalar(mapParts[j].slice(0, cIdx));
                    if (k) {
                        entries.push({
                            key: k,
                            value: parseInlineValue(mapParts[j].slice(cIdx + 1), depth + 1, state)
                        });
                    }
                }
            }
            return { type: 'map', entries: entries };
        }
        return { type: 'scalar', value: unquoteScalar(cleaned) };
    }

    function countIndent(line) {
        var n = 0;
        while (n < line.length) {
            var ch = line.charAt(n);
            if (ch === ' ') n++;
            else if (ch === '\t') n += 2;
            else break;
        }
        return n;
    }

    function skipEmptyAndComments(lines, idx) {
        while (idx < lines.length) {
            var t = lines[idx].trim();
            if (t === '' || t.charAt(0) === '#') idx++;
            else break;
        }
        return idx;
    }

    function parseMultilineScalar(lines, startIdx, parentIndent, styleChar) {
        var collected = [];
        var blockIndent = -1;
        var i = startIdx;
        while (i < lines.length) {
            var raw = lines[i];
            if (raw.trim() === '') {
                collected.push('');
                i++;
                continue;
            }
            var ind = countIndent(raw);
            if (ind <= parentIndent) break;
            if (blockIndent === -1) blockIndent = ind;
            collected.push(raw.slice(Math.min(blockIndent, raw.length)));
            i++;
        }
        while (collected.length > 0 && collected[collected.length - 1] === '') {
            collected.pop();
        }
        return {
            node: { type: 'scalar', value: styleChar === '>' ? collected.join(' ') : collected.join('\n') },
            nextIndex: i
        };
    }

    function parseBlock(lines, startIdx, minIndent, depth, state) {
        var i = skipEmptyAndComments(lines, startIdx);
        if (i >= lines.length || depth > MAX_DEPTH || state.nodes > MAX_NODES) {
            return { node: { type: 'scalar', value: '' }, nextIndex: i };
        }
        var baseIndent = countIndent(lines[i]);
        if (baseIndent < minIndent) {
            return { node: { type: 'scalar', value: '' }, nextIndex: i };
        }
        if (/^-(?:[ \t]+|$)/.test(lines[i].trim())) {
            return parseBlockSeq(lines, i, baseIndent, depth, state);
        }
        return parseBlockMap(lines, i, baseIndent, depth, state);
    }

    function parseBlockSeq(lines, startIdx, baseIndent, depth, state) {
        var items = [];
        var i = startIdx;
        while (i < lines.length && state.nodes <= MAX_NODES) {
            i = skipEmptyAndComments(lines, i);
            if (i >= lines.length) break;
            var ind = countIndent(lines[i]);
            if (ind < baseIndent) break;
            if (ind > baseIndent) {
                i++;
                continue;
            }
            var trimmed = lines[i].trim();
            if (!/^-(?:[ \t]+|$)/.test(trimmed)) break;
            var rest = trimmed.slice(1).replace(/^[ \t]+/, '');
            i++;
            if (!rest) {
                var nested = parseBlock(lines, i, baseIndent + 1, depth + 1, state);
                items.push(nested.node);
                i = nested.nextIndex;
            } else {
                var cIdx = findKeyColonIndex(rest);
                if (cIdx !== -1 && rest.charAt(0) !== '{' && rest.charAt(0) !== '[') {
                    var replacedHead = lines[i - 1].replace(/^([ \t]*)-/, '$1 ');
                    var headIndent = countIndent(replacedHead);
                    var subLines = [replacedHead];
                    while (i < lines.length && (lines[i].trim() === '' || countIndent(lines[i]) > baseIndent)) {
                        subLines.push(lines[i]);
                        i++;
                    }
                    items.push(parseBlockMap(subLines, 0, headIndent, depth + 1, state).node);
                } else {
                    items.push(parseInlineValue(rest, depth + 1, state));
                }
            }
        }
        return { node: { type: 'seq', items: items }, nextIndex: i };
    }

    function parseBlockMap(lines, startIdx, baseIndent, depth, state) {
        var entries = [];
        var i = startIdx;
        while (i < lines.length && state.nodes <= MAX_NODES) {
            i = skipEmptyAndComments(lines, i);
            if (i >= lines.length) break;
            var ind = countIndent(lines[i]);
            if (ind < baseIndent) break;
            if (ind > baseIndent) {
                i++;
                continue;
            }
            var trimmed = lines[i].trim();
            var cIdx = findKeyColonIndex(trimmed);
            if (cIdx === -1) {
                i++;
                continue;
            }
            var key = unquoteScalar(trimmed.slice(0, cIdx));
            var rawVal = trimmed.slice(cIdx + 1).trim();
            i++;
            if (!key) continue;
            state.nodes++;
            if (/^[|>][+-]?$/.test(rawVal)) {
                var ml = parseMultilineScalar(lines, i, baseIndent, rawVal.charAt(0));
                entries.push({ key: key, value: ml.node });
                i = ml.nextIndex;
            } else if (rawVal === '') {
                var nextIdx = skipEmptyAndComments(lines, i);
                if (nextIdx < lines.length && countIndent(lines[nextIdx]) > baseIndent) {
                    var child = parseBlock(lines, nextIdx, baseIndent + 1, depth + 1, state);
                    entries.push({ key: key, value: child.node });
                    i = child.nextIndex;
                } else {
                    entries.push({ key: key, value: { type: 'scalar', value: '' } });
                }
            } else {
                entries.push({ key: key, value: parseInlineValue(rawVal, depth + 1, state) });
            }
        }
        return { node: { type: 'map', entries: entries }, nextIndex: i };
    }

    function parseYamlFrontmatter(rawYaml) {
        if (typeof rawYaml !== 'string' || !rawYaml.trim()) return null;
        try {
            var res = parseBlockMap(rawYaml.split(/\r?\n/), 0, 0, 0, { nodes: 0 });
            return (res && res.node && res.node.entries && res.node.entries.length > 0) ? res.node : null;
        } catch (_) {
            return null;
        }
    }

    function isScalarOnlySeq(items) {
        for (var i = 0; i < items.length; i++) {
            if (!items[i] || items[i].type !== 'scalar') return false;
        }
        return true;
    }

    function renderNodeHtml(node, depth) {
        if (!node) return '';
        if (depth > MAX_DEPTH) {
            return escapeHtml(node.type === 'scalar' ? node.value : '');
        }
        if (node.type === 'scalar') {
            var val = node.value;
            if (SAFE_HTTP_URL_RE.test(val)) {
                var safeHref = escapeHtml(val);
                return '<a href="' + safeHref + '" target="_blank" rel="noopener noreferrer">' + safeHref + '</a>';
            }
            return escapeHtml(val).replace(/\n/g, '<br>');
        }
        if (node.type === 'seq') {
            if (!node.items || node.items.length === 0) return '';
            if (isScalarOnlySeq(node.items)) {
                var cells = [];
                for (var i = 0; i < node.items.length; i++) {
                    cells.push('<td>' + renderNodeHtml(node.items[i], depth + 1) + '</td>');
                }
                return '<table class="kantan-frontmatter-subtable"><tbody><tr>' + cells.join('') + '</tr></tbody></table>';
            }
            var seqRows = [];
            for (var s = 0; s < node.items.length; s++) {
                seqRows.push('<tr><td>' + renderNodeHtml(node.items[s], depth + 1) + '</td></tr>');
            }
            return '<table class="kantan-frontmatter-subtable"><tbody>' + seqRows.join('') + '</tbody></table>';
        }
        if (node.type === 'map') {
            if (!node.entries || node.entries.length === 0) return '';
            var rows = [];
            for (var j = 0; j < node.entries.length; j++) {
                rows.push(
                    '<tr><th scope="row">' + escapeHtml(node.entries[j].key) + '</th>' +
                    '<td>' + renderNodeHtml(node.entries[j].value, depth + 1) + '</td></tr>'
                );
            }
            return '<table class="kantan-frontmatter-subtable"><tbody>' + rows.join('') + '</tbody></table>';
        }
        return '';
    }

    function renderFrontmatterTableHtml(parsedMap) {
        if (!parsedMap || parsedMap.type !== 'map' || !parsedMap.entries || parsedMap.entries.length === 0) {
            return '';
        }
        var rows = [];
        for (var i = 0; i < parsedMap.entries.length; i++) {
            rows.push(
                '<tr><th scope="row">' + escapeHtml(parsedMap.entries[i].key) + '</th>' +
                '<td>' + renderNodeHtml(parsedMap.entries[i].value, 1) + '</td></tr>'
            );
        }
        return '<table class="kantan-frontmatter"><tbody>' + rows.join('') + '</tbody></table>\n';
    }

    function processMarkdownFrontmatter(markdown, options) {
        var opts = options || {};
        var split = splitFrontmatter(markdown);
        if (!split.hasFrontmatter) {
            return { hasFrontmatter: false, frontmatterHtml: '', bodyMarkdown: typeof markdown === 'string' ? markdown : '', lineCount: 0 };
        }
        var parsed = parseYamlFrontmatter(split.rawYaml);
        if (!parsed) {
            return { hasFrontmatter: false, frontmatterHtml: '', bodyMarkdown: typeof markdown === 'string' ? markdown : '', lineCount: 0 };
        }
        return {
            hasFrontmatter: true,
            frontmatterHtml: opts.showFrontmatter ? renderFrontmatterTableHtml(parsed) : '',
            bodyMarkdown: split.body,
            lineCount: split.lineCount
        };
    }

    var FrontmatterModule = {
        escapeHtml: escapeHtml,
        splitFrontmatter: splitFrontmatter,
        parseYamlFrontmatter: parseYamlFrontmatter,
        renderFrontmatterTableHtml: renderFrontmatterTableHtml,
        processMarkdownFrontmatter: processMarkdownFrontmatter
    };

    root.KantanModules = root.KantanModules || {};
    root.KantanModules.Frontmatter = FrontmatterModule;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = FrontmatterModule;
    }
})(typeof window !== 'undefined' ? window : globalThis);

