# API仕様書

## 内部関数契約
提供するHTTP・REST・認証APIはない。以下はsrc/js/kantanMarkdown.js等のブラウザ内関数。

| 関数 / イベント | 入力 | 出力・副作用 |
| --- | --- | --- |
| toKantanEditor(editor) | textarea | キー・履歴イベント登録 |
| queuePreview() / doPreview() | DOMの原稿と設定 | 300ms後予約 / 即描画開始。prepreview・previewedは同期、戻り値のPromiseは図の完了待ちに使用 |
| KantanModules.Footnotes.render(markdown, marked) | フロントマター除外後の本文とパーサー | 本文と脚注一覧のHTML。脚注がなければ通常変換 |
| PlantumlRenderer.render(previewer, getSource, schedule) / dispose() | full/devのプレビュー要素・抽出関数・再計測関数 | 図をローカルで順次描画するPromise / 破棄時は世代更新、通信ポートとiframeを閉じる |
| FlowchartToMermaid.wrapToMermaid(input, options) / isFlowchartJs(input) / isMermaidSource(src) | full/devの `.flow` 原文または図定義文字列 | 2段階解析・連番ID・安全URL/target検証・50,000文字上限を適用し、`%%{init}%%` 付き Mermaid 構文へ変換（既存 Mermaid は素通し、不正構文は例外送出） |
| GithubAlerts.render(container) | DOM | blockquoteを変換 |
| addAttachFileElement(fileName,content,layerContent,trimInfo,insertImgTag) | 名前・Data URL・レイヤー・矩形JSON文字列・挿入フラグ | 添付li追加、重複名回避 |
| showImportDialog(message,callback) | 説明・関数 | OKは{result:true,attach:boolean,markdown:boolean,css:boolean}、取消は{result:false} |
| importKantanMarkdown(result,dummyHtml,file) | 選択、読込HTML DOM、File | 添付追加・原稿連結・CSS上書き |
| KantanDrawer.show(base64,layerContent,trimInfo,onSave,onCancel) | 元画像・編集情報・関数 | SaveはonSave(layerContent,trimInfo)、取消はonCancel() |
| getHTMLForSave() | なし | 編集可能HTML文字列。画面も一時変更・復元 |
| save() / exportHTML() | なし | Blobダウンロード要求。後者はtitle_export.html |
| buildToc() / updateTocActive() | 現在DOM | 目次再生成 / activeクラス更新 |
| applyEditorZoom() | なし | CSS変数 `--editor-zoom` に現在の編集画面ズーム倍率（0.67〜2）を反映 |
| schedulePageBreakUpdate(reason) / updatePageBreaks(genId) / destroyPageBreakMeasurement() | 再計算理由 / 世代ID | 画面外計測iframe（`#kantan-print-measure-frame`、有効領域190×277mm）で独立計測し、境界モデル算出と画面座標対応付けを経てオーバーレイ（`#kantan-page-break-overlay`）へ描画。破棄時はタイマー・計測iframe・オーバーレイを除去 |
| checkAndClearVersionCache() | 起動URL | バージョン情報とHTTP/HTTPS元URLを取得。表示・hidden値を更新し、通信失敗を捕捉 |
| syncEditorPreviewScroll(source,target,sourceName) | スクロール元・同期先DOM・識別子 | 編集モード時にエディタとプレビューのスクロール位置を比率同期（循環防止ロック付き） |
| getItem(name,defaultValue) / setItem(name,value) | 設定名・値 | 接頭辞付きLocalStorage。例外捕捉 |
| kantanUpdate(json) | {newVersion,ktmString,doUpdate,rewirteHtml} | json.doUpdate実行。rewirteHtmlは実装の綴り通り |
| KantanModules.SaveExport.* | DOMまたは保存状態・Blob | 4段階保存処理および一時DOM除外（collectDocumentSaveState、prepareSavePayload、cleanupTemporaryDomForSave、serializeSingleHtmlDocument、triggerBlobDownload）、MD転記処理（normalizeDroppedMarkdownText、formatMarkdownForTextareaContent、buildTranscribedHtmlFileName、buildCleanStandaloneHtmlForMarkdown、MAX_MARKDOWN_DROP_BYTES、MAX_MARKDOWN_DROP_FILES） |
| KantanModules.PreviewMermaid.* | 言語指定文字列・Mermaid文字列・CSS文字列・Markdown文字列 | isMermaidLang、escapeMermaidHtml、renderMermaidCodeFence、isAsyncMermaidDiagram、isWidthSensitiveMermaidDiagram、normalizeMermaidText、isMermaidErrorSvg、cleanupMermaidTempDom、replaceAttachUrlInCss、parseLinesForHeadingSync |
| KantanModules.AttachmentManager.* | 添付名・Data URL・DOM | resolveUniqueAttachName、validateAttachmentRename、base64ToBlob、collectAttachmentsFromDom、decodeAttachName、extractAttachName、isVideoAttachment、buildAttachmentInsertTag、isMarkdownDropSupportedEdition、isMarkdownFile、validateMarkdownDropFile |
| KantanModules.SettingsUi.* | 設定名・ズーム・プロファイルJSON・計測ブロック・画面ブロック・スクロール量・明滅判定 | LocalStorage永続化、getNextEditorZoom、mmToCssPx、cssPxToMm、validateAndNormalizePrintProfile、formatPrintProfileStatusText、computePageBreakModel、mapBreaksToScreenPositions、calculateA4PageHeight、shouldInsertPageBreak、calculateSyncedScrollTop、isMarkdownEmpty、shouldBlinkToolbarToggle、syncToolbarToggleBlink |
| KantanModules.UpdateInit.* | 要素・イベント・パス・版番号・CSS文字列 | createEventRegistry（重複登録防止付きregister / removeAll）、resolveUpdateScriptUrl、compareVersions、shouldUpdateDisplayedVersion、hideSettingsPanel、resolveCssAfterUpdate |

## 外部リソース
| リソース | URL・条件 | 取得方法・失敗時 |
| --- | --- | --- |
| リリース更新script | https://hiro-gj.github.io/KanTanMarkdown/dist/kantanUpdate.js | 時刻クエリ付きscript挿入。onerrorで警告 |
| プレビュー更新script | https://hiro-gj.github.io/KanTanMarkdown/dist/preview/kantanUpdate.js | 起動パスに /dist/preview/ を含む場合に使用 |
| バージョン情報 | https://hiro-gj.github.io/KanTanMarkdown/src/kantanVersion.txt | 時刻クエリ付きfetch、cache=no-store。非OK応答・空値は反映せず、通信例外は捕捉 |
| 起動元HTML | 現在URLのクエリ・フラグメントを除いたURL | HTTP/HTTPS時のみfetch、cache=reload。レスポンスを現在画面へ適用しない |

更新の同版判定は文字列一致で、署名検証・バージョン順序比較は行わない。バージョン情報取得は表示とhidden値を更新する処理であり、本体コードの版を保証する処理ではない。新規作成とヘルプは外部リンク。本文中の外部画像/CSS/リンクも通常のブラウザ通信に従う。
