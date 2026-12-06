import {
  LEGACY_READER_HTML,
  LEGACY_READER_SCRIPT,
  LEGACY_READER_STYLES
} from './legacy-reader'

// allow: SIZE_OK — 单一 HTML4 文档模板，内嵌样式和脚本必须作为一个可直接响应的字符串发布。
export const LEGACY_LAN_PAGE = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN"
  "http://www.w3.org/TR/html4/loose.dtd">
<html lang="zh-CN">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>仓鼠笔记</title>
  <style type="text/css">
    html { -webkit-text-size-adjust: 100%; }
    body { margin: 0; background: #fff; color: #111; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Arial, sans-serif; font-size: 28px; line-height: 1.55; }
    button { font: inherit; color: inherit; }
    #page { width: 90%; max-width: 760px; margin: 0 auto; padding: 28px 0 48px; }
    h1 { margin: 0; color: #000; font-size: 58px; line-height: 1.2; }
    .title-rule { width: 56px; height: 4px; margin: 12px 0 22px; border: 0; background: #000; }
    .tabs, .view-switch { display: -webkit-box; display: -ms-flexbox; display: flex; margin-bottom: 22px; }
    .tabs .tab, .view-switch .view-button { margin-right: 10px; }
    .tabs .tab:last-child, .view-switch .view-button:last-child { margin-right: 0; }
    .tab, .view-button { min-height: 52px; padding: 8px 20px; border: 2px solid #000; border-radius: 8px; background: #fff; font-weight: 700; cursor: pointer; }
    .tab.active, .view-button.active { background: #000; color: #fff; }
    .tab:focus-visible, .view-button:focus-visible, .retry-button:focus-visible, .status:focus { outline: 4px solid #777; outline-offset: 3px; }
    .is-hidden { display: none; }
    .hint { margin: 0 0 18px; color: #444; font-size: 25px; }
    .status { padding: 14px 18px; border: 2px solid #000; border-radius: 8px; font-size: 25px; font-weight: 600; }
    .status.empty { border-color: #555; border-style: dashed; color: #444; font-weight: 400; text-align: center; }
    .status.error { background: #000; color: #fff; }
    .retry-button { display: none; min-height: 48px; margin-top: 12px; padding: 6px 18px; border: 2px solid #000; border-radius: 8px; background: #fff; font-weight: 700; cursor: pointer; }
    .font-switch { display: -webkit-box; display: -ms-flexbox; display: flex; -webkit-box-align: center; -ms-flex-align: center; align-items: center; -webkit-box-pack: end; -ms-flex-pack: end; justify-content: flex-end; margin: 0 0 22px; }
    .font-label { margin-right: 10px; color: #444; font-size: 22px; }
    .font-button { min-height: 44px; padding: 6px 16px; border: 2px solid #000; border-radius: 8px; background: #fff; font-weight: 700; cursor: pointer; }
    .font-button + .font-button { margin-left: 10px; }
    .font-button.active { background: #000; color: #fff; }
    .font-button:focus-visible { outline: 4px solid #777; outline-offset: 3px; }
    .night-switch { display: -webkit-box; display: -ms-flexbox; display: flex; -webkit-box-align: center; -ms-flex-align: center; align-items: center; -webkit-box-pack: end; -ms-flex-pack: end; justify-content: flex-end; margin: 0 0 22px; }
    .night-label { margin-right: 10px; color: #444; font-size: 22px; }
    .night-button { min-height: 44px; padding: 6px 16px; border: 2px solid #000; border-radius: 8px; background: #fff; font-weight: 700; cursor: pointer; }
    .night-button.active { background: #000; color: #fff; }
    .night-button:focus-visible { outline: 4px solid #777; outline-offset: 3px; }
    ul { margin: 0; padding: 0; list-style-type: none; }
    .card, .document-group { margin: 0 0 12px; padding: 14px 18px; border: 2px solid #000; border-radius: 8px; background: #fff; }
    .file-card { display: -webkit-box; display: -ms-flexbox; display: flex; -webkit-box-align: center; -ms-flex-align: center; align-items: center; min-height: 56px; }
    .ext { display: inline-block; min-width: 48px; margin-right: 14px; padding: 3px 9px; border-radius: 6px; background: #000; color: #fff; font-size: 21px; font-weight: 700; text-align: center; }
    .file-text { -webkit-box-flex: 1; -ms-flex: 1 1 auto; flex: 1 1 auto; min-width: 0; }
    .name, .document-title { display: block; color: #000; font-size: 30px; font-weight: 700; overflow-wrap: anywhere; word-break: auto-phrase; line-break: strict; text-wrap: pretty; }
    .meta { display: block; margin-top: 3px; color: #444; font-size: 22px; }
    .quote { display: block; margin-top: 8px; font-size: 0.88em; white-space: pre-wrap; overflow-wrap: break-word; word-break: keep-all; line-break: strict; text-wrap: wrap; }
    .nowrap { white-space: nowrap; }
    .document-group .card { margin-top: 12px; margin-bottom: 0; border-width: 1px; }
    html.font-large body { font-size: 42px; }
    html.font-small body { font-size: 21px; }
    html.font-large h1 { font-size: 87px; }
    html.font-small h1 { font-size: 43.5px; }
    html.font-large .hint, html.font-large .status { font-size: 37.5px; }
    html.font-small .hint, html.font-small .status { font-size: 18.75px; }
    html.font-large .font-label, html.font-large .night-label, html.font-large .meta { font-size: 33px; }
    html.font-small .font-label, html.font-small .night-label, html.font-small .meta { font-size: 16.5px; }
    html.font-large .ext { font-size: 31.5px; }
    html.font-small .ext { font-size: 15.75px; }
    html.font-large .name, html.font-large .document-title { font-size: 45px; }
    html.font-small .name, html.font-small .document-title { font-size: 22.5px; }
    html.night-mode body { background: #000; color: #eee; }
    html.night-mode h1, html.night-mode .name, html.night-mode .document-title { color: #fff; }
    html.night-mode .title-rule { background: #fff; }
    html.night-mode .hint, html.night-mode .font-label, html.night-mode .night-label, html.night-mode .meta { color: #bbb; }
    html.night-mode .tab, html.night-mode .view-button, html.night-mode .retry-button, html.night-mode .font-button, html.night-mode .night-button { border-color: #fff; background: #000; color: #fff; }
    html.night-mode .tab.active, html.night-mode .view-button.active, html.night-mode .font-button.active, html.night-mode .night-button.active { background: #fff; color: #000; }
    html.night-mode .status { border-color: #fff; }
    html.night-mode .status.empty { border-color: #aaa; color: #bbb; }
    html.night-mode .status.error { background: #fff; color: #000; }
    html.night-mode .card, html.night-mode .document-group { border-color: #fff; background: #000; }
    html.night-mode .ext { background: #fff; color: #000; }
    @media screen and (max-width: 480px) {
      body { font-size: 24px; }
      #page { width: auto; margin: 0 8px; padding-top: 20px; }
      h1 { font-size: 48px; }
      .tabs .tab, .view-switch .view-button { margin-right: 8px; }
      .tabs .tab:last-child, .view-switch .view-button:last-child { margin-right: 0; }
      .tab, .view-button { -webkit-box-flex: 1; -ms-flex: 1 1 0; flex: 1 1 0; padding: 8px 10px; }
      .card, .document-group { padding-right: 8px; padding-left: 8px; }
      .file-card { display: block; }
      .ext { margin-bottom: 8px; }
      .name, .document-title { font-size: 26px; }
      .name { max-width: 92%; }
      html.font-large body { font-size: 36px; }
      html.font-small body { font-size: 18px; }
      html.font-large h1 { font-size: 72px; }
      html.font-small h1 { font-size: 36px; }
      html.font-large .name, html.font-large .document-title { font-size: 39px; }
      html.font-small .name, html.font-small .document-title { font-size: 19.5px; }
    }
    .password-gate { position: fixed; inset: 0; z-index: 10; display: -webkit-box; display: -ms-flexbox; display: flex; -webkit-box-align: center; -ms-flex-align: center; align-items: center; -webkit-box-pack: center; -ms-flex-pack: center; justify-content: center; background: rgba(0, 0, 0, 0.55); padding: 16px; }
${LEGACY_READER_STYLES}
    .password-gate.is-hidden { display: none; }
    .password-gate-card { width: 100%; max-width: 560px; padding: 24px 26px; border: 3px solid #000; border-radius: 12px; background: #fff; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); }
    .password-gate-title { margin: 0 0 10px; font-size: 38px; font-weight: 700; }
    .password-gate-hint { margin: 0 0 18px; font-size: 26px; line-height: 1.5; color: #111; }
    .password-gate-hint strong { padding: 1px 8px; border-radius: 4px; background: #000; color: #fff; }
    .password-gate-input { -webkit-box-sizing: border-box; -ms-box-sizing: border-box; box-sizing: border-box; width: 100%; min-height: 56px; padding: 8px 14px; border: 2px solid #000; border-radius: 8px; background: #fff; color: #111; font: inherit; font-size: 30px; }
    .password-gate-submit { min-height: 52px; margin-top: 14px; padding: 8px 20px; border: 2px solid #000; border-radius: 8px; background: #000; color: #fff; font: inherit; font-size: 28px; font-weight: 700; cursor: pointer; }
    .password-gate-input:focus-visible, .password-gate-submit:focus-visible { outline: 4px solid #777; outline-offset: 3px; }
    .password-gate-error { margin: 12px 0 0; padding: 8px 12px; border-radius: 6px; background: #000; color: #fff; font-size: 24px; font-weight: 600; }
    html.night-mode .password-gate-card { border-color: #fff; background: #000; }
    html.night-mode .password-gate-hint { color: #eee; }
    html.night-mode .password-gate-hint strong { background: #fff; color: #000; }
    html.night-mode .password-gate-input { border-color: #fff; background: #000; color: #eee; }
    html.night-mode .password-gate-submit { border-color: #fff; background: #fff; color: #000; }
    html.night-mode .password-gate-error { background: #fff; color: #000; }
    html.font-large .password-gate-title { font-size: 57px; }
    html.font-large .password-gate-hint { font-size: 39px; }
    html.font-large .password-gate-input { font-size: 45px; }
    html.font-large .password-gate-submit { font-size: 42px; }
    html.font-small .password-gate-title { font-size: 28.5px; }
    html.font-small .password-gate-hint { font-size: 19.5px; }
    html.font-small .password-gate-input { font-size: 22.5px; }
    html.font-small .password-gate-submit { font-size: 21px; }
    @media screen and (max-width: 480px) {
      .password-gate-card { padding: 18px 16px; }
      .password-gate-title { font-size: 32px; }
      .password-gate-hint { font-size: 24px; }
      .password-gate-input { font-size: 26px; }
      .password-gate-submit { font-size: 24px; }
    }
  </style>
  <script type="text/javascript">
    var highlightPayload = null;
    var highlightRequestPending = false;
    var currentHighlightView = "timeline";
${LEGACY_READER_SCRIPT}
    // 访问密码的 Basic 凭据（用户名留空，LAN 场景以密码为唯一凭据）；未输入时为 null。
    var lanPasswordToken = null;
    function basicAuthorization(password) {
      var raw = ":" + password;
      var bytes = unescape(encodeURIComponent(raw));
      return "Basic " + btoa(bytes);
    }
    function showPasswordGate(showError) {
      var gate = document.getElementById("password-gate");
      gate.className = gate.className.replace(/ is-hidden/g, "");
      gate.setAttribute("aria-hidden", "false");
      var error = document.getElementById("password-error");
      if (showError) {
        if (error.className.indexOf("is-hidden") !== -1) { error.className = error.className.replace(/ is-hidden/g, ""); }
      } else {
        if (error.className.indexOf("is-hidden") === -1) { error.className += " is-hidden"; }
      }
      var input = document.getElementById("password-input");
      input.value = "";
      input.focus();
    }
    function hidePasswordGate() {
      var gate = document.getElementById("password-gate");
      if (gate.className.indexOf("is-hidden") === -1) { gate.className += " is-hidden"; }
      gate.setAttribute("aria-hidden", "true");
    }
    function submitPassword() {
      var input = document.getElementById("password-input");
      var password = input.value;
      if (password === "") { return; }
      lanPasswordToken = basicAuthorization(password);
      hidePasswordGate();
      if (activeDocumentId !== null) { loadDocumentPage(documentPageCursor, documentPageDirection); }
      else { requestJson("/api/documents", renderReaderDocuments, "documents-status"); }
      var highlightsPanel = document.getElementById("highlights-panel");
      if (highlightsPanel.className.indexOf("is-hidden") === -1) { loadHighlights(); }
    }
    function handlePasswordKey(event) {
      var keyCode = event.keyCode || event.which;
      if (keyCode === 13) {
        submitPassword();
        if (event.preventDefault) { event.preventDefault(); }
        event.returnValue = false;
      }
    }
    function text(node, value) {
      if (typeof node.textContent === "string") { node.textContent = value; }
      else { node.innerText = value; }
    }
    function clear(node) { while (node.firstChild) { node.removeChild(node.firstChild); } }
    function setStatus(id, message, kind) {
      var status = document.getElementById(id);
      status.className = "status " + kind;
      status.style.display = "block";
      text(status, message);
    }
    function hideStatus(id) { document.getElementById(id).style.display = "none"; }
    function formatTime(value) {
      var date = typeof value === "number" ? new Date(value) : new Date(value);
      if (isNaN(date.getTime())) { return String(value); }
      return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()) + " " + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
    }
    function pad2(value) { return value < 10 ? "0" + value : String(value); }
    var FONT_KEYS = ["large", "medium", "small"];
    var FONT_LABELS = { large: "大", medium: "中", small: "小" };
    function applyFontScaleClass(level) {
      var root = document.documentElement;
      root.className = root.className.replace(/\\bfont-(large|medium|small)\\b/g, "").replace(/\\s+/g, " ").replace(/^ | $/g, "");
      if (level !== "medium") { root.className += " font-" + level; }
    }
    function setFontSize(level) {
      applyFontScaleClass(level);
      var i;
      for (i = 0; i < FONT_KEYS.length; i++) {
        var key = FONT_KEYS[i];
        var button = document.getElementById("font-" + key);
        var active = key === level;
        button.className = button.className.replace(" active", "") + (active ? " active" : "");
        button.setAttribute("aria-pressed", active ? "true" : "false");
      }
      try { localStorage.setItem("lan-font-size", level); } catch (error) {}
    }
    function initializeFontSize() {
      var saved = "medium";
      try { saved = localStorage.getItem("lan-font-size") || "medium"; } catch (error) {}
      if (FONT_KEYS.indexOf(saved) < 0) { saved = "medium"; }
      setFontSize(saved);
    }
    function handleFontKey(event, currentIndex) {
      var keyCode = event.keyCode || event.which;
      var nextIndex = currentIndex;
      if (keyCode === 37) { nextIndex = currentIndex === 0 ? FONT_KEYS.length - 1 : currentIndex - 1; }
      else if (keyCode === 39) { nextIndex = currentIndex === FONT_KEYS.length - 1 ? 0 : currentIndex + 1; }
      else if (keyCode === 36) { nextIndex = 0; }
      else if (keyCode === 35) { nextIndex = FONT_KEYS.length - 1; }
      else { return; }
      setFontSize(FONT_KEYS[nextIndex]);
      document.getElementById("font-" + FONT_KEYS[nextIndex]).focus();
      if (event.preventDefault) { event.preventDefault(); }
      event.returnValue = false;
    }
    // 页面渲染前立即应用已保存的字体比例，避免闪烁（此时按钮尚未生成，只改根元素 class）
    (function () {
      var saved = "medium";
      try { saved = localStorage.getItem("lan-font-size") || "medium"; } catch (error) {}
      if (FONT_KEYS.indexOf(saved) < 0) { saved = "medium"; }
      applyFontScaleClass(saved);
    })();
    // 页面渲染前立即恢复已保存的夜间模式，避免开启状态刷新时白闪（同样只改根元素 class）
    (function () {
      var enabled = false;
      try { enabled = window.localStorage.getItem("hamster-note-lan-night-mode") === "1"; } catch (error) {}
      if (enabled) { document.documentElement.className += " night-mode"; }
    })();
    function requestJson(path, onSuccess, statusId, onError) {
      var request = new XMLHttpRequest();
      request.onreadystatechange = function () {
        var payload;
        if (request.readyState !== 4) { return; }
        if (request.status === 401) {
          setStatus(statusId, "正在等待输入访问密码…", "empty");
          if (onError) { onError(); }
          showPasswordGate(lanPasswordToken !== null);
          return;
        }
        if (request.status < 200 || request.status >= 300) {
          var detail;
          try { payload = JSON.parse(request.responseText); }
          catch (error) { payload = null; }
          detail = payload && typeof payload.detail === "string" ? payload.detail : payload && typeof payload.error === "string" ? payload.error : null;
          setStatus(statusId, detail || "读取失败，请稍后重试。", "error");
          if (statusId === "reader-status" && detail) { renderReaderErrorDetail(document.getElementById(statusId), detail); }
          if (onError) { onError(); }
          return;
        }
        try { payload = JSON.parse(request.responseText); }
        catch (error) { setStatus(statusId, "服务器返回了无法识别的数据。", "error"); if (onError) { onError(); } return; }
        onSuccess(payload);
      };
      request.open("GET", path, true);
      if (lanPasswordToken !== null) { request.setRequestHeader("Authorization", lanPasswordToken); }
      request.send(null);
    }
    function createHighlightCard(highlight, showDocument) {
      var item = document.createElement("li");
      var meta = document.createElement("span");
      var quote = document.createElement("span");
      item.className = "card";
      meta.className = "meta";
      quote.className = "quote";
      text(meta, (showDocument ? highlight.documentName : "") +
        (typeof highlight.createdAt === "number" ? (showDocument ? " · " : "") + formatTime(highlight.createdAt) : ""));
      text(quote, highlight.text || "（空白高亮）");
      item.appendChild(meta); item.appendChild(quote);
      return item;
    }
    function renderTimeline() {
      var list = document.getElementById("timeline-list");
      var highlights = highlightPayload ? highlightPayload.highlights : [];
      var i;
      clear(list);
      if (highlights.length === 0) { setStatus("highlights-status", "暂无高亮。", "empty"); return; }
      hideStatus("highlights-status");
      for (i = 0; i < highlights.length; i++) { list.appendChild(createHighlightCard(highlights[i], true)); }
    }
    function renderDocuments() {
      var list = document.getElementById("documents-list");
      var documents = highlightPayload ? highlightPayload.documents : [];
      var shown = 0;
      var i, j, group, title, count, highlights, highlightList;
      clear(list);
      for (i = 0; i < documents.length; i++) {
        highlights = documents[i].highlights || [];
        if (highlights.length === 0) { continue; }
        shown++;
        group = document.createElement("li");
        title = document.createElement("span");
        count = document.createElement("span");
        group.className = "document-group";
        title.className = "document-title";
        count.className = "meta";
        highlightList = document.createElement("ul");
        text(title, documents[i].documentName);
        text(count, highlights.length + " 条高亮");
        group.appendChild(title); group.appendChild(count);
        for (j = 0; j < highlights.length; j++) { highlightList.appendChild(createHighlightCard(highlights[j], false)); }
        group.appendChild(highlightList);
        list.appendChild(group);
      }
      if (shown === 0) { setStatus("highlights-status", "暂无高亮。", "empty"); }
      else { hideStatus("highlights-status"); }
    }
    function selectTab(tabName) {
      var documentsActive = tabName === "documents";
      setPanelVisible("documents-panel", documentsActive);
      setPanelVisible("highlights-panel", !documentsActive);
      updateButton("documents-tab", documentsActive);
      updateButton("highlights-tab", !documentsActive);
      if (!documentsActive && highlightPayload === null) {
        loadHighlights();
      }
    }
    function renderSearch() {
      var input = document.getElementById("notes-search");
      var query = input.value.trim().toLowerCase();
      var results = document.getElementById("notes-results");
      var status = document.getElementById("notes-search-status");
      var entries, entry, i, count = 0;
      clear(results);
      if (!query || !highlightPayload) { text(status, ""); return; }
      entries = (highlightPayload.notes || []).concat(highlightPayload.highlights || []);
      for (i = 0; i < entries.length; i++) {
        entry = entries[i];
        if ((entry.documentName + " " + entry.text).toLowerCase().indexOf(query) === -1) { continue; }
        results.appendChild(createHighlightCard(entry, true));
        count++;
      }
      text(status, count === 0 ? "未找到匹配的笔记或高亮。" : count + " 条结果");
    }
    function loadHighlights() {
      var retryButton = document.getElementById("highlights-retry");
      var status = document.getElementById("highlights-status");
      var retryFocused = document.activeElement === retryButton;
      if (highlightRequestPending) { return; }
      highlightRequestPending = true;
      if (retryFocused) { status.focus(); }
      retryButton.style.display = "none";
      setStatus("highlights-status", "正在读取…", "");
      requestJson("/api/highlights", function (payload) { highlightRequestPending = false; highlightPayload = payload; retryButton.style.display = "none"; if (currentHighlightView === "timeline") { renderTimeline(); } else { renderDocuments(); } renderSearch(); if (retryFocused) { document.getElementById(currentHighlightView === "timeline" ? "timeline-button" : "documents-button").focus(); } }, "highlights-status", function () { highlightRequestPending = false; retryButton.style.display = "inline-block"; });
    }
    function selectHighlightView(viewName) {
      var timelineActive = viewName === "timeline";
      currentHighlightView = viewName;
      setPanelVisible("timeline-view", timelineActive);
      setPanelVisible("documents-view", !timelineActive);
      updateButton("timeline-button", timelineActive);
      updateButton("documents-button", !timelineActive);
      if (highlightPayload !== null) { if (timelineActive) { renderTimeline(); } else { renderDocuments(); } }
    }
    function updateButton(id, active) {
      var button = document.getElementById(id);
      button.className = button.className.replace(" active", "") + (active ? " active" : "");
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.setAttribute("tabindex", active ? "0" : "-1");
    }
    function setPanelVisible(id, visible) {
      var panel = document.getElementById(id);
      panel.className = panel.className.replace(" is-hidden", "") + (visible ? "" : " is-hidden");
      panel.setAttribute("aria-hidden", visible ? "false" : "true");
    }
    function handleTabKey(event, groupName, currentIndex) {
      var keyCode = event.keyCode || event.which;
      var ids = groupName === "content" ? ["documents-tab", "highlights-tab"] : ["timeline-button", "documents-button"];
      var names = groupName === "content" ? ["documents", "highlights"] : ["timeline", "documents"];
      var nextIndex = currentIndex;
      if (keyCode === 37) { nextIndex = currentIndex === 0 ? ids.length - 1 : currentIndex - 1; }
      else if (keyCode === 39) { nextIndex = currentIndex === ids.length - 1 ? 0 : currentIndex + 1; }
      else if (keyCode === 36) { nextIndex = 0; }
      else if (keyCode === 35) { nextIndex = ids.length - 1; }
      else { return; }
      if (groupName === "content") { selectTab(names[nextIndex]); }
      else { selectHighlightView(names[nextIndex]); }
      document.getElementById(ids[nextIndex]).focus();
      if (event.preventDefault) { event.preventDefault(); }
      event.returnValue = false;
    }
    function getNightMode() {
      try { return window.localStorage.getItem("hamster-note-lan-night-mode") === "1"; }
      catch (error) { return false; }
    }
    function setNightMode(enabled) {
      var root = document.documentElement;
      var button = document.getElementById("night-mode-button");
      if (enabled) {
        if (root.className.indexOf("night-mode") === -1) { root.className += " night-mode"; }
      } else {
        root.className = root.className.replace(/\\s*night-mode/g, "");
      }
      button.setAttribute("aria-pressed", enabled ? "true" : "false");
      button.className = button.className.replace(" active", "") + (enabled ? " active" : "");
      text(button, enabled ? "关闭" : "开启");
      try { window.localStorage.setItem("hamster-note-lan-night-mode", enabled ? "1" : "0"); } catch (error) {}
    }
    function toggleNightMode() { setNightMode(!getNightMode()); }
    function initializePage() { initializeFontSize(); setNightMode(getNightMode()); requestJson("/api/documents", renderReaderDocuments, "documents-status"); }
  </script>
</head>
<body onload="initializePage()">
  <div id="page">
    <h1>仓鼠笔记</h1>
    <hr class="title-rule">
    <div class="font-switch" role="group" aria-label="字体大小">
      <span class="font-label">字体：</span>
      <button id="font-large" class="font-button" type="button" aria-pressed="false" onclick="setFontSize('large')" onkeydown="handleFontKey(event, 0)">大</button>
      <button id="font-medium" class="font-button active" type="button" aria-pressed="true" onclick="setFontSize('medium')" onkeydown="handleFontKey(event, 1)">中</button>
      <button id="font-small" class="font-button" type="button" aria-pressed="false" onclick="setFontSize('small')" onkeydown="handleFontKey(event, 2)">小</button>
    </div>
    <div class="night-switch" role="group" aria-label="夜间模式">
      <span class="night-label">夜间模式</span>
      <button id="night-mode-button" class="night-button" type="button" aria-pressed="false" onclick="toggleNightMode()">开启</button>
    </div>
    <div class="tabs" role="tablist" aria-label="浏览内容">
      <button id="documents-tab" class="tab active" type="button" role="tab" tabindex="0" aria-selected="true" aria-controls="documents-panel" onclick="selectTab('documents')" onkeydown="handleTabKey(event, 'content', 0)">文档</button>
      <button id="highlights-tab" class="tab" type="button" role="tab" tabindex="-1" aria-selected="false" aria-controls="highlights-panel" onclick="selectTab('highlights')" onkeydown="handleTabKey(event, 'content', 1)">高亮与笔记</button>
    </div>
    <div id="documents-panel" class="panel" role="tabpanel" aria-labelledby="documents-tab">
      <p class="hint">当前数据目录最近打开的文档</p>
      <div id="documents-status" class="status" role="status" aria-live="polite" aria-atomic="true">正在读取…</div>
      <ul id="recent-files"></ul>
    </div>
    <div id="highlights-panel" class="panel is-hidden" role="tabpanel" aria-labelledby="highlights-tab" aria-hidden="true">
      <input id="notes-search" class="password-gate-input" type="search" aria-label="搜索笔记与高亮" placeholder="搜索笔记与高亮" oninput="renderSearch()">
      <div id="notes-search-status" role="status"></div>
      <ul id="notes-results"></ul>
      <p class="hint">按时间浏览全部高亮，<span class="nowrap">或按文档归类查看</span></p>
      <div class="view-switch" role="tablist" aria-label="高亮排列方式">
        <button id="timeline-button" class="view-button active" type="button" role="tab" tabindex="0" aria-selected="true" aria-controls="timeline-view" onclick="selectHighlightView('timeline')" onkeydown="handleTabKey(event, 'highlights', 0)">按时间</button>
        <button id="documents-button" class="view-button" type="button" role="tab" tabindex="-1" aria-selected="false" aria-controls="documents-view" onclick="selectHighlightView('documents')" onkeydown="handleTabKey(event, 'highlights', 1)">按文档</button>
      </div>
      <div id="highlights-status" class="status" tabindex="-1" role="status" aria-live="polite" aria-atomic="true">正在读取…</div>
      <button id="highlights-retry" class="retry-button" type="button" onclick="loadHighlights()">重新读取</button>
      <div id="timeline-view" class="highlight-view" role="tabpanel" aria-labelledby="timeline-button"><ul id="timeline-list"></ul></div>
      <div id="documents-view" class="highlight-view is-hidden" role="tabpanel" aria-labelledby="documents-button" aria-hidden="true"><ul id="documents-list"></ul></div>
    </div>
  </div>
${LEGACY_READER_HTML}
  <div id="password-gate" class="password-gate is-hidden" role="alertdialog" aria-modal="true" aria-labelledby="password-gate-title" aria-hidden="true">
    <div class="password-gate-card">
      <p id="password-gate-title" class="password-gate-title">需要访问密码</p>
      <p class="password-gate-hint">输入访问密码即可查看内容，<strong>用户名无需填写</strong>。</p>
      <input id="password-input" class="password-gate-input" type="password" autocomplete="current-password" placeholder="输入密码" aria-label="访问密码">
      <button id="password-submit" class="password-gate-submit" type="button" onclick="submitPassword()">确认</button>
      <p id="password-error" class="password-gate-error is-hidden" role="alert">密码不正确，请重试。</p>
    </div>
  </div>
</body>
</html>`
