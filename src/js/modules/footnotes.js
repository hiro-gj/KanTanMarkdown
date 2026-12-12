// Per-document extension for the bundled marked 0.3 lexer and parser.
(function (root) {
    'use strict';

    var definition = /^ {0,3}\[(\^[^\s\[\]]{1,256})\]:[ \t]*([^\n]*(?:\n\n?(?! {0,3}\[\^[^\s\[\]]{1,256}\]:) {2}[^\n]*)*)/;
    var reference = /^\[(\^[^\s\[\]]{1,256})\]/;

    function render(markdown, marked) {
        if (markdown.indexOf('[^') === -1) return marked(markdown);

        var definitions = new Map();
        var ordered = [];
        var lexer = new marked.Lexer();
        var block = lexer.rules;
        // Let the normal block lexer consume code, HTML and lists first. Do not
        // change global rules or leak definitions across previews or updates.
        lexer.rules = Object.create(block);
        lexer.rules.def = {
            exec: function (src) {
                var match = definition.exec(src);
                if (!match) return /^ {0,3}\[\^/.test(src) ? null : block.def.exec(src);
                var key = match[1].toLowerCase();
                if (!definitions.has(key)) {
                    if (definitions.size >= 500) return null;
                    definitions.set(key, { text: match[2].replace(/\n {2,4}/g, '\n'), refs: 0 });
                }
                // Keep this key separate from real Markdown links. HTML blocks
                // and code do not run the footnote matcher.
                return [match[0], '\u0000' + key, '#'];
            }
        };
        lexer.rules.paragraph = {
            exec: function (src) {
                var match = block.paragraph.exec(src);
                if (match) {
                    var pos = match[1].search(/\n {0,3}\[\^[^\s\[\]]{1,256}\]:/);
                    if (pos >= 0) match[0] = match[1] = match[1].slice(0, pos);
                }
                return match;
            }
        };
        var tokens = lexer.lex(markdown);
        var parser = new marked.Parser();
        var tok = parser.tok;
        // The inline lexer is created by parse(). Install once on this parser
        // only, before the first token (including a Qiita Note) is consumed.
        parser.tok = function () {
            var inline = this.inline;
            var rules = inline.rules;
            var outputLink = inline.outputLink;
            inline.rules = Object.create(rules);
            inline.rules.reflink = {
                exec: function (src) {
                    // [^a][^b] is two references, not a single reference link.
                    var match = reference.exec(src);
                    if (!match) return rules.reflink.exec(src);
                    if (inline.inLink) return null;
                    match[2] = '\u0000' + match[1];
                    match.footnote = true;
                    return match;
                }
            };
            inline.outputLink = function (cap, link) {
                var note = cap.footnote && definitions.get(cap[1].toLowerCase());
                if (!note) return outputLink.call(this, cap, link);
                if (!note.refs) note.num = ordered.push(note);
                note.refs++;
                var id = note.num + (note.refs > 1 ? '-' + note.refs : '');
                return '<sup class="footnote-ref"><a id="fnref-' + id + '" href="#fn-' + note.num + '">' + note.num + '</a></sup>';
            };
            this.tok = tok;
            return tok.call(this);
        };
        var html = parser.parse(tokens);
        if (!ordered.length) return html;

        // Footnotes accept inline Markdown, not nested notes, diagrams or HTML.
        var options = Object.assign({}, marked.defaults, { sanitize: true, renderer: new marked.Renderer() });
        html += '<section class="footnotes" aria-label="脚注"><hr><ol>';
        ordered.forEach(function (note) {
            var content = marked.inlineLexer(note.text, {}, options);
            html += '<li id="fn-' + note.num + '">' + content;
            for (var i = 1; i <= note.refs; i++) {
                var id = note.num + (i > 1 ? '-' + i : '');
                html += ' <a class="footnote-backref" href="#fnref-' + id + '" aria-label="本文へ戻る ' + id + '">↩︎' +
                    (i > 1 ? '<sup>' + i + '</sup>' : '') + '</a>';
            }
            html += '</li>\n';
        });
        return html + '</ol></section>\n';
    }

    root.KantanModules = root.KantanModules || {};
    root.KantanModules.Footnotes = { render: render };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.KantanModules.Footnotes;
})(typeof window !== 'undefined' ? window : globalThis);