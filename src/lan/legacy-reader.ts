export const LEGACY_READER_STYLES = `
    .document-button { -webkit-box-sizing: border-box; box-sizing: border-box; width: 100%; text-align: left; cursor: pointer; }
    .document-button:focus-visible, .reader-action:focus-visible { outline: 4px solid #777; outline-offset: 3px; }
    #reader-view { min-height: 100vh; padding: 22px 5% 108px; padding-bottom: calc(108px + env(safe-area-inset-bottom)); -webkit-box-sizing: border-box; box-sizing: border-box; }
    .reader-heading { margin: 0 auto 16px; max-width: 760px; font-size: 0.78em; color: #444; overflow-wrap: anywhere; }
    #reader-status { white-space: pre-line; word-break: auto-phrase; line-break: strict; }
    .reader-error-line { display: block; }
    .reader-error-value { white-space: nowrap; }
    .reader-content { margin: 0 auto; max-width: 760px; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; line-break: strict; }
    .reader-word { white-space: nowrap; }
    .reader-highlight { background: #ffdf5d; color: inherit; }
    .reader-footer { position: fixed; right: 0; bottom: 0; left: 0; z-index: 8; display: -webkit-box; display: -ms-flexbox; display: flex; padding: 12px; padding-bottom: calc(12px + env(safe-area-inset-bottom)); border-top: 2px solid #000; background: #fff; }
    .reader-action { -webkit-box-flex: 1; -ms-flex: 1 1 0; flex: 1 1 0; min-width: 0; min-height: 56px; margin-right: 8px; border: 2px solid #000; border-radius: 8px; background: #fff; font-size: 18px; font-weight: 700; white-space: nowrap; cursor: pointer; }
    .reader-action:last-child { margin-right: 0; }
    .reader-action:disabled { color: #888; border-color: #888; cursor: default; }
    html.night-mode .document-button, html.night-mode .reader-action { border-color: #fff; background: #000; color: #fff; }
    html.night-mode .reader-heading { color: #bbb; }
    html.night-mode .reader-highlight { background: #806b00; color: #fff; }
    html.night-mode .reader-footer { border-color: #fff; background: #000; }
    html.night-mode .reader-action:disabled { color: #777; border-color: #777; }
`

export const LEGACY_READER_SCRIPT = `
    var activeDocumentId = null;
    var activeDocumentName = "";
    var previousDocumentCursor = null;
    var nextDocumentCursor = null;
    var documentPagePending = false;
    var documentPageCursor = null;
    var documentPageDirection = "first";
    var documentReturnFocus = null;
    function createDocumentCard(file) {
      var item = document.createElement("li");
      var button = document.createElement("button");
      var badge = document.createElement("span");
      var body = document.createElement("span");
      var name = document.createElement("span");
      var meta = document.createElement("span");
      button.className = "card file-card document-button";
      button.type = "button";
      badge.className = "ext";
      body.className = "file-text";
      name.className = "name";
      meta.className = "meta";
      text(badge, file.extension ? file.extension.toUpperCase() : "FILE");
      text(name, file.fileName);
      text(meta, formatTime(file.openedAt));
      button.onclick = function () { openDocument(file.id, file.fileName); };
      body.appendChild(name); body.appendChild(meta);
      button.appendChild(badge); button.appendChild(body); item.appendChild(button);
      return item;
    }
    function renderReaderDocuments(payload) {
      var files = payload.documents || [];
      var list = document.getElementById("recent-files");
      var i;
      clear(list);
      if (files.length === 0) { setStatus("documents-status", "暂无可阅读的 EPUB、PDF 或 TXT 文档。", "empty"); return; }
      hideStatus("documents-status");
      for (i = 0; i < files.length; i++) { list.appendChild(createDocumentCard(files[i])); }
    }
    function renderReaderText(node, value) {
      var Segmenter = window.Intl && window.Intl.Segmenter;
      var segments;
      var iterator;
      var part;
      var span;
      clear(node);
      if (!Segmenter || typeof Symbol === "undefined") { text(node, value); return; }
      segments = new Segmenter("zh", { granularity: "word" }).segment(value);
      iterator = segments[Symbol.iterator]();
      part = iterator.next();
      while (!part.done) {
        span = document.createElement("span");
        if (part.value.isWordLike) { span.className = "reader-word"; }
        text(span, part.value.segment);
        node.appendChild(span);
        part = iterator.next();
      }
    }
    function appendReaderText(node, value) {
      var wrapper = document.createElement("span");
      renderReaderText(wrapper, value);
      while (wrapper.firstChild) { node.appendChild(wrapper.firstChild); }
    }
    function getBlockHighlightRange(block, highlight) {
      var blockStart = block.offset || 0;
      var blockEnd = blockStart + block.text.length;
      var startsHere = highlight.start.selectionId === block.selectionId;
      var endsHere = highlight.end.selectionId === block.selectionId;
      var start;
      var end;
      if (!startsHere && !endsHere) { return null; }
      start = startsHere ? highlight.start.offset : blockStart;
      end = endsHere ? highlight.end.offset : blockEnd;
      start = Math.max(blockStart, Math.min(blockEnd, start));
      end = Math.max(start, Math.min(blockEnd, end));
      return end === start ? null : { start: start - blockStart, end: end - blockStart };
    }
    function renderReaderBlock(node, block, highlights) {
      var ranges = [];
      var cursor = 0;
      var i;
      var range;
      var mark;
      for (i = 0; i < highlights.length; i++) {
        range = getBlockHighlightRange(block, highlights[i]);
        if (range !== null) { ranges.push(range); }
      }
      ranges.sort(function (left, right) { return left.start - right.start; });
      for (i = 0; i < ranges.length; i++) {
        range = ranges[i];
        if (range.start > cursor) { appendReaderText(node, block.text.slice(cursor, range.start)); }
        if (range.end > cursor) {
          mark = document.createElement("mark");
          mark.className = "reader-highlight";
          appendReaderText(mark, block.text.slice(Math.max(cursor, range.start), range.end));
          node.appendChild(mark);
          cursor = range.end;
        }
      }
      if (cursor < block.text.length) { appendReaderText(node, block.text.slice(cursor)); }
    }
    function renderReaderErrorDetail(node, value) {
      var lines = value.split("\\n");
      var i;
      var separatorIndex;
      var line;
      var lineNode;
      var valueNode;
      clear(node);
      for (i = 0; i < lines.length; i++) {
        line = lines[i];
        lineNode = document.createElement("span");
        lineNode.className = "reader-error-line";
        separatorIndex = line.indexOf("：");
        if (separatorIndex === -1) { text(lineNode, line); }
        else {
          text(lineNode, line.slice(0, separatorIndex + 1));
          valueNode = document.createElement("span");
          valueNode.className = "reader-error-value";
          text(valueNode, line.slice(separatorIndex + 1));
          lineNode.appendChild(valueNode);
        }
        node.appendChild(lineNode);
      }
    }
    function openDocument(documentId, fileName) {
      documentReturnFocus = document.activeElement;
      activeDocumentId = documentId;
      activeDocumentName = fileName;
      previousDocumentCursor = null;
      nextDocumentCursor = null;
      document.getElementById("page").className = "is-hidden";
      document.getElementById("reader-view").className = "";
      var title = document.getElementById("reader-title");
      var content = document.getElementById("reader-content");
      text(title, fileName);
      clear(content);
      content.removeAttribute("data-first-text-id");
      title.focus();
      loadDocumentPage(null, "first");
    }
    function loadDocumentPage(cursor, direction) {
      if (activeDocumentId === null || documentPagePending) { return; }
      documentPagePending = true;
      documentPageCursor = cursor;
      documentPageDirection = direction;
      updateReaderButtons();
      setStatus("reader-status", "正在读取…", "");
      var path = "/api/document-page?id=" + encodeURIComponent(activeDocumentId) +
        "&width=" + encodeURIComponent(window.innerWidth || document.documentElement.clientWidth) +
        "&height=" + encodeURIComponent(window.innerHeight || document.documentElement.clientHeight) +
        "&direction=" + encodeURIComponent(direction);
      if (cursor !== null) { path += "&cursor=" + encodeURIComponent(cursor); }
      requestJson(path, renderDocumentPage, "reader-status", function () { documentPagePending = false; updateReaderButtons(); });
    }
    function renderDocumentPage(payload) {
      var blocks = payload.blocks || [];
      var highlights = payload.highlights || [];
      var content = document.getElementById("reader-content");
      var i;
      clear(content);
      if (blocks.length === 0) { appendReaderText(content, "（本文档没有可显示的文字）"); }
      else { for (i = 0; i < blocks.length; i++) { renderReaderBlock(content, blocks[i], highlights); } }
      content.setAttribute("data-first-text-id", payload.firstTextId || "");
      previousDocumentCursor = payload.previousCursor || null;
      nextDocumentCursor = payload.nextCursor || null;
      documentPagePending = false;
      hideStatus("reader-status");
      updateReaderButtons();
      window.scrollTo(0, 0);
    }
    function turnDocumentPage(direction) {
      var cursor = direction === "previous" ? previousDocumentCursor : nextDocumentCursor;
      if (cursor !== null) { loadDocumentPage(cursor, direction); }
    }
    function updateReaderButtons() {
      document.getElementById("reader-previous").disabled = documentPagePending || previousDocumentCursor === null;
      document.getElementById("reader-next").disabled = documentPagePending || nextDocumentCursor === null;
    }
    function returnReaderHome() {
      activeDocumentId = null;
      documentPagePending = false;
      document.getElementById("reader-view").className = "is-hidden";
      document.getElementById("page").className = "";
      window.scrollTo(0, 0);
      if (documentReturnFocus && documentReturnFocus.focus) { documentReturnFocus.focus(); }
      documentReturnFocus = null;
    }
`

export const LEGACY_READER_HTML = `
  <div id="reader-view" class="is-hidden">
    <h1 id="reader-title" class="reader-heading" tabindex="-1"></h1>
    <div id="reader-status" class="status" role="status" aria-live="polite">正在读取…</div>
    <div id="reader-content" class="reader-content" role="region" aria-label="当前文档内容" aria-live="polite"></div>
    <div class="reader-footer" role="navigation" aria-label="文档翻页">
      <button id="reader-previous" class="reader-action" type="button" onclick="turnDocumentPage('previous')" disabled>上一页</button>
      <button id="reader-next" class="reader-action" type="button" onclick="turnDocumentPage('next')" disabled>下一页</button>
      <button id="reader-home" class="reader-action" type="button" onclick="returnReaderHome()">返回首页</button>
    </div>
  </div>`
