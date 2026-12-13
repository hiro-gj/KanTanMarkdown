/**
 * flowchart-to-mermaid.js
 * Converts legacy flowchart.js syntax (including <div class="flow">) into
 * Mermaid v9.4.3-compatible flowchart syntax for KanTanMarkdown (full/dev).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FlowchartToMermaid = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var MAX_INPUT_LENGTH = 50000;
    var MAX_OUTPUT_LENGTH = 50000;
    var MAX_NODES = 1000;
    var MAX_EDGES = 2000;

    var TYPES = new Set([
        'start', 'end', 'operation', 'inputoutput', 'input', 'output',
        'subroutine', 'condition', 'parallel'
    ]);
    var DIRS = new Set(['left', 'right', 'top', 'bottom']);
    var SAFE_TARGETS = new Set(['blank', 'self', 'parent', 'top']);
    var SAFE_URL_RE = /^https?:\/\/[^\s<>"'`\x00-\x1f\x7f]+$/i;
    var MERMAID_HEADER_RE = /^(?:flowchart(?:-elk)?|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4\w+|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta|zenuml)\b/i;
    var NODE_RE = /^([^\s=()]+)(?:\([^)]*\))?\s*=>\s*([a-zA-Z]+)([\s\S]*)$/;
    var FLOW_DIV_RE = /^\s*<div\b([^>]*)>([\s\S]*?)<\/div>\s*$/i;

    var SHAPES = {
        start: function (id, q) { return id + '([' + q + '])'; },
        end: function (id, q) { return id + '([' + q + '])'; },
        subroutine: function (id, q) { return id + '[[' + q + ']]'; },
        condition: function (id, q) { return id + '{' + q + '}'; },
        inputoutput: function (id, q) { return id + '[/' + q + '/]'; },
        input: function (id, q) { return id + '[/' + q + '/]'; },
        output: function (id, q) { return id + '[/' + q + '/]'; },
        parallel: function (id, q) { return id + '{{' + q + '}}'; },
        operation: function (id, q) { return id + '[' + q + ']'; }
    };

    function hasFlowClass(attrs) {
        return /\bclass\s*=\s*(?:"[^"]*\bflow\b[^"]*"|'[^']*\bflow\b[^']*'|flow\b)/i.test(attrs || '');
    }

    function decodeEntities(s) {
        return !s.includes('=>') && /(?:=&gt;|-&gt;|:&gt;|@&gt;)/.test(s)
            ? s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
            : s;
    }

    function stripLeadingMermaidPreamble(src) {
        var rest = typeof src === 'string' ? src : '';
        while (rest.length > 0) {
            var trimmed = rest.replace(/^\s+/, '');
            if (trimmed.slice(0, 3) === '%%{') {
                var closeInit = trimmed.indexOf('}%%');
                if (closeInit !== -1) { rest = trimmed.slice(closeInit + 3); continue; }
            }
            if (trimmed.slice(0, 2) === '%%') {
                var nl = trimmed.search(/\r?\n/);
                if (nl === -1) return '';
                rest = trimmed.slice(nl).replace(/^\r?\n/, '');
                continue;
            }
            if (/^---[ \t]*\r?\n/.test(trimmed)) {
                var afterOpen = trimmed.replace(/^---[ \t]*\r?\n/, '');
                var closeFm = afterOpen.search(/\r?\n---[ \t]*(?:\r?\n|$)/);
                if (closeFm !== -1) {
                    rest = afterOpen.slice(closeFm).replace(/^\r?\n---[ \t]*(?:\r?\n|$)/, '');
                    continue;
                }
            }
            return trimmed;
        }
        return '';
    }

    function sanitizeClickUrl(rawUrl) {
        if (typeof rawUrl !== 'string') return null;
        var trimmed = rawUrl.trim();
        return (trimmed && SAFE_URL_RE.test(trimmed)) ? trimmed : null;
    }

    function sanitizeClickTarget(rawTarget) {
        if (typeof rawTarget !== 'string') return null;
        var normalized = rawTarget.trim().replace(/^_+/, '').toLowerCase();
        return SAFE_TARGETS.has(normalized) ? normalized : null;
    }

    function extractFlowDiv(input) {
        if (typeof input !== 'string' || input.length > MAX_INPUT_LENGTH + 512) {
            return { matched: false, rejected: false, content: '' };
        }
        var m = input.match(FLOW_DIV_RE);
        if (!m) return { matched: false, rejected: false, content: input };
        return hasFlowClass(m[1])
            ? { matched: true, rejected: false, content: decodeEntities(m[2]) }
            : { matched: false, rejected: true, content: input };
    }

    function isNodeDefLine(line) {
        var m = String(line || '').trim().match(NODE_RE);
        return Boolean(m && TYPES.has(m[2].toLowerCase()));
    }

    function isMermaidSource(src) {
        if (typeof src !== 'string') return false;
        var head = stripLeadingMermaidPreamble(src.trim());
        if (!head) return false;
        var firstLine = head.split(/\r?\n/)[0].trim();
        if (NODE_RE.test(firstLine)) return false;
        return MERMAID_HEADER_RE.test(head);
    }

    function isFlowchartJsCore(src) {
        if (typeof src !== 'string' || src.length > MAX_INPUT_LENGTH) return false;
        var trimmed = src.trim();
        if (!trimmed || isMermaidSource(trimmed)) return false;
        return trimmed.replace(/\r\n?/g, '\n').split('\n').some(isNodeDefLine);
    }

    function isFlowchartJs(input) {
        var ex = extractFlowDiv(input);
        return !ex.rejected && isFlowchartJsCore(ex.content);
    }

    function parseNode(line) {
        var match = line.match(NODE_RE);
        if (!match) throw new Error('flowchart-invalid-node');
        var key = match[1], type = match[2].toLowerCase(), rest = match[3];
        if (!TYPES.has(type)) throw new Error('flowchart-unsupported-type');
        var text = null, link = null, target = null;
        var colon = rest.indexOf(':');
        if (colon >= 0) {
            var next = rest[colon + 1];
            if (next === '>') link = rest.slice(colon + 2).trim();
            else if (next !== '$') text = rest.slice(colon + 1).replace(/^[ \t]+/, '');
        }
        if (text !== null) {
            var fnIdx = text.indexOf(':$');
            var linkIdx = text.indexOf(':>');
            if (fnIdx >= 0 && (linkIdx < 0 || fnIdx < linkIdx)) text = text.slice(0, fnIdx);
            else if (linkIdx >= 0) { link = text.slice(linkIdx + 2).trim(); text = text.slice(0, linkIdx); }
            var pipe = text.lastIndexOf('|');
            if (pipe >= 0 && !text.slice(pipe + 1).includes('\n') && text.slice(pipe + 1).trim()) {
                text = text.slice(0, pipe);
            }
            text = text.split('\n').map(function (l) { return l.replace(/[ \t]+$/, ''); }).join('\n').replace(/\s+$/, '');
        }
        if (link) {
            var tm = link.match(/^(.*)\[([^\]]+)\]\s*$/);
            if (tm) { link = tm[1].trim(); target = sanitizeClickTarget(tm[2]); }
            link = sanitizeClickUrl(link);
            if (!link) target = null;
        }
        if (!text) text = type === 'start' ? 'Start' : type === 'end' ? 'End' : ' ';
        return { key: key, type: type, text: text, link: link, target: target };
    }

    function parseToken(raw) {
        var s = raw.trim();
        if (!s) throw new Error('flowchart-incomplete-edge');
        var p = s.indexOf('(');
        var closeP = s.indexOf(')');
        if (p < 0) {
            if (closeP >= 0) throw new Error('flowchart-malformed-token');
            return { key: s, branch: null, ann: null };
        }
        var endP = s.lastIndexOf(')');
        if (endP <= p || s.slice(endP + 1).trim() !== '') throw new Error('flowchart-malformed-token');
        var key = s.slice(0, p).trim();
        if (!key) throw new Error('flowchart-malformed-token');
        var inner = s.slice(p + 1, endP).split(',').map(function (v) { return v.trim(); }).filter(Boolean);
        var branch = null, ann = null;
        for (var i = 0; i < inner.length; i++) {
            var part = inner[i];
            if (DIRS.has(part.toLowerCase())) continue;
            var at = part.indexOf('@');
            if (at >= 0) { branch = part.slice(0, at).trim().toLowerCase(); ann = part.slice(at + 1).trim(); }
            else { branch = part.toLowerCase(); }
        }
        if (branch === 'true') branch = 'yes';
        else if (branch === 'false') branch = 'no';
        return { key: key, branch: branch, ann: ann };
    }

    function parseFlowchartJs(input) {
        if (typeof input === 'string' && input.length > MAX_INPUT_LENGTH + 512) {
            throw new Error('flowchart-source-too-large');
        }
        var ex = extractFlowDiv(input);
        if (ex.rejected) throw new Error('flowchart-invalid-container');
        var raw = ex.content.replace(/\r\n?/g, '\n').trim();
        if (!raw) throw new Error('flowchart-empty');
        if (raw.length > MAX_INPUT_LENGTH) throw new Error('flowchart-source-too-large');

        var lines = [];
        var rawLines = raw.split('\n');
        var prevWasBlank = true;
        for (var li = 0; li < rawLines.length; li++) {
            var line = rawLines[li];
            if (!line.trim()) {
                prevWasBlank = true;
                continue;
            }
            var prevLine = lines.length ? lines[lines.length - 1] : '';
            var canContinueLabel = !prevWasBlank && prevLine.includes('=>') && /=>[a-zA-Z]+[^:\r\n]*:(?!>|\$)/.test(prevLine);
            if (!/(?:=>|->|@>)/.test(line) && canContinueLabel) {
                lines[lines.length - 1] += '\n' + line;
            } else {
                lines.push(line);
            }
            prevWasBlank = false;
        }

        // Pass 1: collect and validate all node definitions
        var nodes = new Map();
        var edgeLines = [];
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i].trim();
            if (ln.includes('=>')) {
                var node = parseNode(ln);
                if (!nodes.has(node.key) && nodes.size >= MAX_NODES) throw new Error('flowchart-node-limit');
                nodes.set(node.key, node);
            } else if (ln.includes('->')) {
                edgeLines.push(ln);
            } else if (ln.includes('@>')) {
                continue;
            } else {
                throw new Error('flowchart-invalid-line');
            }
        }
        if (nodes.size === 0) throw new Error('flowchart-no-nodes');

        // Pass 2: validate and build edges against defined nodes
        var edges = [];
        for (var ei = 0; ei < edgeLines.length; ei++) {
            var rawTokens = edgeLines[ei].split('->');
            if (rawTokens.length < 2) throw new Error('flowchart-incomplete-edge');
            var tokens = rawTokens.map(parseToken);
            for (var t = 0; t < tokens.length - 1; t++) {
                var from = tokens[t], to = tokens[t + 1];
                if (!nodes.has(from.key) || !nodes.has(to.key)) {
                    throw new Error('flowchart-undefined-node');
                }
                if (edges.length >= MAX_EDGES) throw new Error('flowchart-edge-limit');
                var fromType = nodes.get(from.key).type;
                var label = from.ann
                    || (fromType === 'condition' && (from.branch === 'yes' || from.branch === 'no') ? from.branch : null)
                    || (fromType === 'parallel' && from.branch && /^path\d+$/i.test(from.branch) ? from.branch : null);
                edges.push({ from: from.key, to: to.key, label: label });
            }
        }
        return { nodes: nodes, edges: edges };
    }

    function escLabel(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br/>');
    }

    function fmtEdgeLabel(l) {
        return /^[a-zA-Z0-9_\- ]+$/.test(l) ? ('|' + l + '|') : ('|"' + escLabel(l).replace(/\|/g, '&#124;') + '"|');
    }

    function convertFlowchartJsToMermaid(input, options) {
        var dir = (options && /^(?:TD|TB|BT|RL|LR)$/.test(options.direction)) ? options.direction : 'TD';
        var parsed = parseFlowchartJs(input);
        var idMap = new Map();
        var seq = 0;

        function safeId(key) {
            if (idMap.has(key)) return idMap.get(key);
            var id = 'f' + (++seq);
            idMap.set(key, id);
            return id;
        }

        var out = ['%%{init: {"flowchart": {"curve": "stepAfter"}}}%%', 'flowchart ' + dir];
        parsed.nodes.forEach(function (node) {
            var fmt = SHAPES[node.type] || SHAPES.operation;
            out.push('    ' + fmt(safeId(node.key), '"' + escLabel(node.text) + '"'));
        });
        if (parsed.edges.length) {
            out.push('');
            for (var i = 0; i < parsed.edges.length; i++) {
                var e = parsed.edges[i];
                out.push('    ' + safeId(e.from) + ' -->' + (e.label ? fmtEdgeLabel(e.label) : '') + ' ' + safeId(e.to));
            }
        }
        var clicks = [];
        parsed.nodes.forEach(function (node) {
            if (node.link) {
                clicks.push('    click ' + safeId(node.key) + ' "' + node.link.replace(/"/g, '%22') + '"' + (node.target ? (' _' + node.target) : ''));
            }
        });
        if (clicks.length) { out.push(''); Array.prototype.push.apply(out, clicks); }
        var result = out.join('\n');
        if (result.length > MAX_OUTPUT_LENGTH) throw new Error('flowchart-output-too-large');
        return result;
    }

    function wrapToMermaid(input, options) {
        if (typeof input === 'string' && input.length > MAX_INPUT_LENGTH + 512) {
            throw new Error('flowchart-source-too-large');
        }
        var ex = extractFlowDiv(input);
        if (!ex.rejected && ex.content.length > MAX_INPUT_LENGTH) {
            throw new Error('flowchart-source-too-large');
        }
        if (!ex.rejected && isFlowchartJsCore(ex.content)) {
            return {
                converted: true,
                sourceType: ex.matched ? 'kantan-markdown-flow' : 'flowchart.js',
                mermaid: convertFlowchartJsToMermaid(ex.content, options)
            };
        }
        return { converted: false, sourceType: 'mermaid', mermaid: typeof input === 'string' ? input : '' };
    }

    return {
        MAX_INPUT_LENGTH: MAX_INPUT_LENGTH,
        MAX_OUTPUT_LENGTH: MAX_OUTPUT_LENGTH,
        isMermaidSource: isMermaidSource,
        isFlowchartJs: isFlowchartJs,
        convertFlowchartJsToMermaid: convertFlowchartJsToMermaid,
        wrapToMermaid: wrapToMermaid
    };
});
