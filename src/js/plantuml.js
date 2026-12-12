// Full/dev only. No remote renderer, scripts, font or library downloads.
(function (root) {
    'use strict';

    var packed = '__KANTAN_PLANTUML_GZIP__';
    var mermaidSource = root.KantanMermaidGzip;
    var mermaidReady;
    var renderer;
    var generation = 0;
    var cache = new Map();
    var styles = [
        '#previewer .plantuml {max-width:100%;margin:16px auto;overflow:auto;text-align:center}',
        '#previewer .plantuml-img {display:block;max-width:100%;height:auto;margin:auto;background:white}',
        '#previewer .plantuml-error {color:var(--danger,#cf222e);white-space:pre-wrap;text-align:left}',
        '@media print {#previewer .plantuml {overflow:visible;break-inside:avoid;page-break-inside:avoid}',
        '#previewer .plantuml-img {max-height:275mm;width:auto}}'
    ].join('\n');

    async function unpack(data) {
        var bytes = Uint8Array.from(atob(data), function (c) { return c.charCodeAt(0); });
        var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        return new Response(stream).text();
    }

    function loadMermaid() {
        if (!mermaidReady) {
            mermaidReady = unpack(mermaidSource).then(function (code) {
                // Run the original, locally patched UMD as a classic script once.
                var script = document.createElement('script');
                script.textContent = code;
                document.head.appendChild(script);
                script.remove();
                if (!root.mermaid) throw new Error('mermaid');
            });
        }
        return mermaidReady;
    }

    function isPlantumlLang(lang) {
        return typeof lang === 'string' && /^(?:plantuml|puml)(?:\s*:.*)?$/i.test(lang.trim());
    }

    function prepareSource(source) {
        if (typeof source !== 'string' || source.length > 65536) throw new Error('source-size');
        var text = source.replace(/\r\n?/g, '\n').trim();
        if (!text || /^\s*!include/im.test(text)) throw new Error('unsupported');
        return /^@start[a-z]+\b/i.test(text) ? text : '@startuml\n' + text + '\n@enduml';
    }

    function imageUrl(svg) {
        // TeaVM can report a syntax error as a successful diagnostic image.
        if (typeof svg !== 'string' || svg.length > 2097152 || !/^\s*<svg\b/i.test(svg) ||
            (svg.includes('>PlantUML version ') && svg.includes('>[From textarea (line '))) {
            throw new Error('diagram');
        }
        // Omit the reversible source metadata from read-only exports.
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/<\?plantuml-src [^?]*\?>/g, ''));
    }

    // This function runs in the opaque-origin frame. Only the fixed bundle is
    // loaded as code. Diagram text travels separately over a private port.
    function bootstrap() {
        window.addEventListener('message', async function init(event) {
            if (event.source !== parent || !event.ports[0]) return;
            window.removeEventListener('message', init);
            var port = event.ports[0];
            try {
                window.PLANTUML_STDLIB_LOADER = function (name, ok, fail) { fail('offline'); };
                var files = event.data;
                // Viz publishes globalThis.Viz. Themes populate PLANTUML_THEMES.
                var api;
                for (var file of files) {
                    var url = URL.createObjectURL(new Blob([file], { type: 'text/javascript' }));
                    try {
                        api = await import(url);
                    } finally {
                        URL.revokeObjectURL(url);
                    }
                }
                port.onmessage = function (request) {
                    var input = request.data;
                    function reply(svg) { port.postMessage({ id: input.id, svg: svg }); }
                    try {
                        api.renderToString(input.lines, reply, function () { reply(null); }, { maxSvgSize: 8192 });
                    } catch (_) { reply(null); }
                };
                port.postMessage({ ready: true });
            } catch (_) { port.postMessage({ ready: false }); }
        });
    }

    function createRenderer() {
        var frame = document.createElement('iframe');
        frame.id = 'kantan-plantuml-frame';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;border:0';
        var nonce = btoa(String.fromCharCode.apply(null, crypto.getRandomValues(new Uint8Array(16))));
        var policy = "default-src 'none'; script-src 'nonce-" + nonce + "' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data:";
        frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy +
            '"><body><script nonce="' + nonce + '">(' + bootstrap.toString() + ')();<\/script>';
        var channel = new MessageChannel();
        var port = channel.port1;
        var pending = new Map();
        var sequence = 0;
        var abortInit;
        var ready = new Promise(function (resolve, reject) {
            var timer = setTimeout(reject, 15000);
            abortInit = function () {
                clearTimeout(timer);
                reject(new Error('disposed'));
            };
            port.onmessage = function (event) {
                var data = event.data;
                if ('ready' in data) {
                    clearTimeout(timer);
                    if (data.ready) resolve();
                    else reject(new Error('init'));
                } else if (pending.has(data.id)) {
                    pending.get(data.id)(data.svg);
                }
            };
            frame.onload = function () {
                frame.onload = null;
                unpack(packed).then(function (data) {
                    if (!frame.isConnected) throw new Error('disposed');
                    frame.contentWindow.postMessage(JSON.parse(data), '*', [channel.port2]);
                }).catch(reject);
            };
            document.body.appendChild(frame);
        });

        return {
            draw: async function (source) {
                await ready;
                if (!frame.isConnected || pending.size >= 64) throw new Error('busy');
                return new Promise(function (resolve, reject) {
                    var id = ++sequence;
                    var timer = setTimeout(function () { pending.get(id)(null); }, 15000);
                    pending.set(id, function (svg) {
                        clearTimeout(timer);
                        pending.delete(id);
                        if (svg) resolve(svg);
                        else reject(new Error('diagram'));
                    });
                    port.postMessage({ id: id, lines: source.split('\n') });
                });
            },
            close: function () {
                abortInit();
                pending.forEach(function (finish) { finish(null); });
                port.close();
                frame.remove();
            }
        };
    }

    function dispose() {
        generation++;
        if (renderer) renderer.close();
        renderer = null;
        cache.clear();
    }

    async function render(previewer, getSource, schedule) {
        var current = ++generation;
        var nodes = previewer.querySelectorAll('.sequence, div.plantuml');
        for (var node of nodes) {
            if (generation !== current) return;
            if (!node.isConnected || node.closest('pre,code,.mermaid,.flow')) continue;
            var raw = getSource(node);
            node.classList.add('plantuml');
            try {
                var source = prepareSource(raw);
                var url = cache.get(source);
                if (!url) {
                    if (!renderer) renderer = createRenderer();
                    var svg = await renderer.draw(source);
                    if (generation !== current || !node.isConnected) return;
                    // A data URL is portable in read-only exports. Never put the
                    // returned markup into the preview's HTML or its scripts.
                    url = imageUrl(svg);
                }
                var img = document.createElement('img');
                img.alt = 'PlantUML';
                img.className = 'plantuml-img';
                img.src = url;
                await img.decode();
                if (generation !== current || !node.isConnected) return;
                img.width = img.naturalWidth;
                img.height = img.naturalHeight;
                if (url.length < 524288) {
                    if (cache.size >= 32) cache.delete(cache.keys().next().value);
                    cache.set(source, url);
                }
                node.replaceChildren(img);
                node.classList.add('plantuml-rendered');
                schedule('plantuml-load');
            } catch (_) {
                if (generation !== current || !node.isConnected) return;
                node.textContent = raw;
                node.classList.add('diagram-error', 'plantuml-error');
                console.warn('PlantUML を描画できません。図の記法・サイズ・ブラウザの対応状況を確認してください。');
                schedule('plantuml-error');
            }
        }
    }

    var api = {
        isPlantumlLang: isPlantumlLang,
        prepareSource: prepareSource,
        imageUrl: imageUrl,
        loadMermaid: loadMermaid,
        render: render,
        dispose: dispose,
        styles: styles
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.PlantumlRenderer = api;
})(typeof window !== 'undefined' ? window : globalThis);