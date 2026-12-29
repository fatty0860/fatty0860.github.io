/**
 * 檔案總管：透過 GitHub REST API 操作 repository 中的 data/ 目錄。
 * - 瀏覽：公開 repository 無需授權
 * - 下載／上傳／刪除：需要具有 Contents 寫入權限的 Personal Access Token
 */
(() => {
  "use strict";

  const CONFIG = {
    owner: "fatty0860",
    repo: "fatty0860.github.io",
    branch: "main",
    rootDir: "data",
    hiddenFiles: [".gitkeep"],
    maxUploadBytes: 95 * 1024 * 1024, // 單檔直接上傳上限（GitHub Contents API 上限約 100MB，保守設定 95MB）
    chunkBytes: 50 * 1024 * 1024, // 超過單檔上限時，每塊大小（base64 後約 67MB）
    maxTotalBytes: 500 * 1024 * 1024, // 拆檔上傳的整檔上限
    memoryWarnBytes: 300 * 1024 * 1024, // 不支援串流寫入時，超過此大小先警告
    maxRetries: 3, // 單次請求失敗的自動重試次數
  };

  const API_BASE = `https://api.github.com/repos/${CONFIG.owner}/${CONFIG.repo}/contents`;
  const TOKEN_KEY = "gh_pages_data_token";

  const $ = (id) => document.getElementById(id);
  const els = {
    breadcrumb: $("breadcrumb"),
    fileList: $("fileList"),
    emptyState: $("emptyState"),
    fileInput: $("fileInput"),
    refreshBtn: $("refreshBtn"),
    deleteSelectedBtn: $("deleteSelectedBtn"),
    selectAllCheckbox: $("selectAllCheckbox"),
    dropZone: $("dropZone"),
    statusLog: $("statusLog"),
    tokenForm: $("tokenForm"),
    tokenInput: $("tokenInput"),
    rememberToken: $("rememberToken"),
    clearToken: $("clearToken"),
    tokenStatus: $("tokenStatus"),
    tokenPanel: $("tokenPanel"),
    transferBar: $("transferBar"),
    transferText: $("transferText"),
    transferCancel: $("transferCancel"),
  };

  let currentPath = CONFIG.rootDir;
  let currentItems = [];
  const selectedPaths = new Set();
  let isDeleting = false;

  /* ---------- Token 管理 ---------- */

  const getToken = () =>
    sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";

  function setToken(token, remember) {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
    updateTokenStatus();
  }

  function updateTokenStatus() {
    const loggedIn = Boolean(getToken());
    els.tokenStatus.textContent = loggedIn ? "已設定 Token（可下載、上傳與刪除）" : "未登入（僅可瀏覽）";
    els.tokenStatus.classList.toggle("ok", loggedIn);
    document.body.classList.toggle("can-write", loggedIn);
  }

  /* ---------- 工具函式 ---------- */

  const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

  function formatSize(bytes) {
    if (bytes == null) return "—";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${i === 0 ? n : n.toFixed(1)} ${units[i]}`;
  }

  function fileIcon(item) {
    if (item.type === "dir") return "📁";
    const ext = item.name.split(".").pop().toLowerCase();
    const map = {
      image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"],
      video: ["mp4", "mov", "avi", "mkv", "webm"],
      audio: ["mp3", "wav", "flac", "ogg", "m4a"],
      archive: ["zip", "rar", "7z", "tar", "gz"],
      doc: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt"],
      code: ["js", "ts", "py", "html", "css", "json", "md", "sh", "yml", "yaml", "xml", "csv", "txt"],
    };
    const icons = { image: "🖼️", video: "🎬", audio: "🎵", archive: "🗜️", doc: "📄", code: "📝" };
    for (const [kind, exts] of Object.entries(map)) {
      if (exts.includes(ext)) return icons[kind];
    }
    return "📃";
  }

  function log(message, type = "info") {
    const li = document.createElement("li");
    li.className = `status-${type}`;
    li.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    els.statusLog.prepend(li);
    while (els.statusLog.children.length > 20) els.statusLog.lastChild.remove();
  }

  async function api(path, options = {}) {
    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {}),
    };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${API_BASE}/${encodePath(path)}`, { cache: "no-store", ...options, headers });
    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.json()).message || "";
      } catch (_) { /* 忽略非 JSON 回應 */ }
      const error = new Error(`${res.status} ${detail}`.trim());
      error.status = res.status;
      throw error;
    }
    return res.status === 204 ? null : res.json();
  }

  function readAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  /* ---------- 傳輸輔助（拆檔上傳／合併下載） ---------- */

  let activeController = null; // 目前進行中的傳輸；非 null 代表忙碌中

  function beginTransfer() {
    activeController = new AbortController();
    els.transferBar.hidden = false;
    return activeController;
  }

  function setTransfer(text) {
    els.transferText.textContent = text;
  }

  function endTransfer() {
    activeController = null;
    els.transferBar.hidden = true;
    els.transferText.textContent = "";
  }

  function abortError() {
    const err = new Error("已取消");
    err.name = "AbortError";
    return err;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function sha256Hex(buffer) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function textToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function isRetryable(err) {
    if (err.name === "AbortError") return false;
    if (err.status === undefined) return true; // 網路錯誤
    if (err.status === 409 || err.status === 429 || err.status >= 500) return true;
    return err.status === 403 && /rate limit|abuse/i.test(err.message);
  }

  async function withRetry(fn, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(attempt);
      } catch (err) {
        if (attempt >= CONFIG.maxRetries || !isRetryable(err)) throw err;
        log(`請求失敗（${err.message}），第 ${attempt + 1}/${CONFIG.maxRetries} 次重試…`, "error");
        await sleep(1000 * 2 ** attempt);
        if (signal && signal.aborted) throw abortError();
      }
    }
  }

  async function getRemoteSha(path) {
    try {
      return (await api(path)).sha;
    } catch (err) {
      if (err.status === 404) return undefined;
      throw err;
    }
  }

  // 寫入單一檔案；重試時重新取得最新 sha，避免上一次其實已成功造成 422/409
  function putContent(path, base64, message, knownSha, signal) {
    return withRetry(async (attempt) => {
      const sha = attempt === 0 ? knownSha : await getRemoteSha(path);
      const body = { message, content: base64, branch: CONFIG.branch };
      if (sha) body.sha = sha;
      return api(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    }, signal);
  }

  function fetchRaw(path, signal) {
    return withRetry(async () => {
      const res = await fetch(`${API_BASE}/${encodePath(path)}?ref=${CONFIG.branch}`, {
        cache: "no-store",
        signal,
        headers: {
          Accept: "application/vnd.github.raw",
          Authorization: `Bearer ${getToken()}`,
        },
      });
      if (!res.ok) {
        const error = new Error(`${res.status}`);
        error.status = res.status;
        throw error;
      }
      return res.arrayBuffer();
    }, signal);
  }

  const partName = (name, index) => `${name}.part${String(index + 1).padStart(3, "0")}`;

  // 將 manifest 與其分塊合併成單一列；沒有 manifest 的分塊視為殘留分塊
  function groupChunked(items) {
    const manifests = new Map();
    const parts = new Map();
    const rest = [];
    for (const it of items) {
      if (it.type === "file") {
        let m = /^(.+)\.manifest\.json$/.exec(it.name);
        if (m) {
          manifests.set(m[1], it);
          continue;
        }
        m = /^(.+)\.part(\d{3})$/.exec(it.name);
        if (m) {
          if (!parts.has(m[1])) parts.set(m[1], []);
          parts.get(m[1]).push(it);
          continue;
        }
      }
      rest.push(it);
    }

    const sumSize = (list) => list.reduce((s, p) => s + (p.size || 0), 0);
    for (const [base, manifest] of manifests) {
      const partItems = (parts.get(base) || []).sort((a, b) => a.name.localeCompare(b.name));
      if (!partItems.length) {
        rest.push(manifest); // 沒有分塊的 *.manifest.json 視為一般檔案
        continue;
      }
      parts.delete(base);
      rest.push({
        type: "file",
        kind: "chunked",
        name: base,
        path: manifest.path,
        sha: manifest.sha,
        size: sumSize(partItems),
        partCount: partItems.length,
        manifestItem: manifest,
        partItems,
        members: [manifest, ...partItems],
      });
    }
    for (const [base, partItems] of parts) {
      partItems.sort((a, b) => a.name.localeCompare(b.name));
      rest.push({
        type: "file",
        kind: "orphan",
        name: `${base}（殘留分塊）`,
        path: partItems[0].path,
        sha: partItems[0].sha,
        size: sumSize(partItems),
        partCount: partItems.length,
        members: partItems,
      });
    }
    return rest;
  }

  function displayName(item) {
    if (item.kind === "chunked") return `${item.name}（${item.partCount} 塊）`;
    if (item.kind === "orphan") return `${item.name} ${item.partCount} 塊`;
    return item.name;
  }

  /* ---------- 繪製畫面 ---------- */

  function renderBreadcrumb() {
    els.breadcrumb.innerHTML = "";
    const parts = currentPath.split("/");
    parts.forEach((part, idx) => {
      const path = parts.slice(0, idx + 1).join("/");
      if (idx > 0) {
        const sep = document.createElement("span");
        sep.className = "sep";
        sep.textContent = "/";
        els.breadcrumb.append(sep);
      }
      if (idx === parts.length - 1) {
        const span = document.createElement("span");
        span.className = "current";
        span.textContent = part;
        els.breadcrumb.append(span);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = part;
        btn.addEventListener("click", () => navigate(path));
        els.breadcrumb.append(btn);
      }
    });
  }

  function getVisibleItems() {
    return groupChunked(currentItems.filter((it) => !CONFIG.hiddenFiles.includes(it.name)))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "zh-Hant") : a.type === "dir" ? -1 : 1));
  }

  function getSelectableFiles() {
    return getVisibleItems().filter((it) => it.type === "file");
  }

  function updateSelectionUI() {
    const selectableFiles = getSelectableFiles();
    const validPaths = new Set(selectableFiles.map((it) => it.path));
    for (const path of selectedPaths) {
      if (!validPaths.has(path)) selectedPaths.delete(path);
    }

    const count = selectedPaths.size;
    els.deleteSelectedBtn.disabled = isDeleting || count === 0;
    els.deleteSelectedBtn.textContent = count > 0 ? `🗑 刪除所選 (${count})` : "🗑 刪除所選";

    const total = selectableFiles.length;
    els.selectAllCheckbox.disabled = isDeleting || total === 0;
    els.selectAllCheckbox.checked = total > 0 && count === total;
    els.selectAllCheckbox.indeterminate = count > 0 && count < total;
  }

  function renderList() {
    els.fileList.innerHTML = "";

    if (currentPath !== CONFIG.rootDir) {
      const parent = currentPath.split("/").slice(0, -1).join("/");
      els.fileList.append(buildRow({ name: "..", type: "dir", path: parent, isParent: true }));
    }

    const items = getVisibleItems();
    items.forEach((item) => els.fileList.append(buildRow(item)));
    els.emptyState.hidden = items.length > 0;
    updateSelectionUI();
  }

  function buildRow(item) {
    const tr = document.createElement("tr");
    tr.className = item.type === "dir" ? "row-dir" : "row-file";

    const checkTd = document.createElement("td");
    checkTd.className = "col-check write-only";
    if (item.type === "file") {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "row-checkbox";
      checkbox.dataset.path = item.path;
      checkbox.checked = selectedPaths.has(item.path);
      checkbox.setAttribute("aria-label", `選取 ${item.name}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          selectedPaths.add(item.path);
        } else {
          selectedPaths.delete(item.path);
        }
        updateSelectionUI();
      });
      checkTd.append(checkbox);
    }

    const nameTd = document.createElement("td");
    nameTd.className = "col-name";
    const nameBtn = document.createElement("button");
    nameBtn.type = "button";
    nameBtn.className = "name-btn";
    const icon = item.isParent ? "↩️" : item.kind === "orphan" ? "⚠️" : fileIcon(item);
    nameBtn.innerHTML = `<span class="icon">${icon}</span>`;
    const label = document.createElement("span");
    label.textContent = item.isParent ? "上一層" : displayName(item);
    nameBtn.append(label);
    nameBtn.addEventListener("click", () =>
      item.type === "dir" ? navigate(item.path) : downloadItem(item)
    );
    nameTd.append(nameBtn);

    const sizeTd = document.createElement("td");
    sizeTd.className = "col-size";
    sizeTd.textContent = item.type === "dir" ? "—" : formatSize(item.size);

    const actionTd = document.createElement("td");
    actionTd.className = "col-actions write-only";
    if (item.type === "file") {
      if (item.kind !== "orphan") {
        const dl = document.createElement("button");
        dl.type = "button";
        dl.className = "btn btn-sm write-only";
        dl.textContent = "下載";
        dl.addEventListener("click", () => downloadItem(item));
        actionTd.append(dl);
      }

      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-sm btn-danger write-only";
      del.textContent = "刪除";
      del.addEventListener("click", () => deleteFile(item));

      actionTd.append(del);
    }

    tr.append(checkTd, nameTd, sizeTd, actionTd);
    return tr;
  }

  /* ---------- 操作 ---------- */

  async function navigate(path) {
    currentPath = path;
    selectedPaths.clear();
    renderBreadcrumb();
    els.fileList.innerHTML = `<tr><td colspan="4" class="loading">載入中…</td></tr>`;
    els.emptyState.hidden = true;
    updateSelectionUI();
    try {
      const data = await api(path);
      currentItems = Array.isArray(data) ? data : [];
    } catch (err) {
      currentItems = [];
      if (err.status === 404) {
        log(`找不到目錄 ${path}（repository 或 data 目錄尚未建立？）`, "error");
      } else if (err.status === 403) {
        log(`API 請求受限：${err.message}。設定 Token 可提高流量上限。`, "error");
      } else {
        log(`讀取目錄失敗：${err.message}`, "error");
      }
    }
    renderList();
  }

  function downloadItem(item) {
    if (item.kind === "chunked") return downloadChunked(item);
    if (item.kind === "orphan") {
      log(`${item.name} 缺少 manifest，無法下載，請刪除殘留分塊後重新上傳。`, "error");
      return Promise.resolve();
    }
    return downloadFile(item);
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function downloadChunked(item) {
    if (!getToken()) {
      log("請先在「GitHub 授權設定」中輸入 Token 才能下載。", "error");
      els.tokenPanel.open = true;
      els.tokenInput.focus();
      return;
    }
    if (activeController) {
      log("已有上傳或下載進行中，請稍後再試。", "error");
      return;
    }

    // showSaveFilePicker 需要使用者操作的短暫授權，必須在任何網路請求之前呼叫
    let writable = null;
    if (typeof window.showSaveFilePicker === "function") {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: item.name });
        writable = await handle.createWritable();
      } catch (err) {
        if (err.name === "AbortError") {
          log("已取消下載");
          return;
        }
        log(`無法使用串流寫入，改用記憶體合併：${err.message}`);
      }
    }
    if (!writable && item.size > CONFIG.memoryWarnBytes) {
      const ok = confirm(
        `「${item.name}」約 ${formatSize(item.size)}，此瀏覽器需在記憶體中合併，可能因記憶體不足而失敗（建議改用 Chrome 或 Edge）。是否繼續？`
      );
      if (!ok) return;
    }

    const controller = beginTransfer();
    const { signal } = controller;
    log(`開始下載 ${item.name}（${item.partCount} 塊）…`);
    try {
      setTransfer(`取得 manifest…`);
      const manifest = JSON.parse(new TextDecoder().decode(await fetchRaw(item.manifestItem.path, signal)));
      if (!Array.isArray(manifest.parts) || !manifest.parts.length) throw new Error("manifest 格式錯誤");

      // 先確認分塊齊全且大小相符，再開始大量傳輸
      const partMap = new Map(item.partItems.map((p) => [p.name, p]));
      for (const p of manifest.parts) {
        const found = partMap.get(p.name);
        if (!found) throw new Error(`缺少分塊 ${p.name}`);
        if (found.size !== p.size) throw new Error(`分塊 ${p.name} 大小與 manifest 不符`);
      }

      const chunks = [];
      const total = manifest.parts.length;
      for (let i = 0; i < total; i++) {
        if (signal.aborted) throw abortError();
        const p = manifest.parts[i];
        setTransfer(`下載 ${item.name}：第 ${i + 1} / 共 ${total} 塊`);
        const buf = await fetchRaw(partMap.get(p.name).path, signal);
        if (buf.byteLength !== p.size) throw new Error(`分塊 ${p.name} 大小不符`);
        if ((await sha256Hex(buf)) !== p.sha256) throw new Error(`分塊 ${p.name} SHA-256 校驗失敗`);
        if (writable) await writable.write(buf);
        else chunks.push(buf);
      }

      if (writable) {
        await writable.close();
        writable = null;
      } else {
        saveBlob(new Blob(chunks), manifest.name || item.name);
      }
      log(`已下載 ${item.name}（${formatSize(item.size)}，已通過校驗）`, "success");
    } catch (err) {
      if (writable) {
        try {
          await writable.abort();
        } catch (_) { /* 忽略 */ }
      }
      if (err.name === "AbortError") log(`已取消下載 ${item.name}，已放棄未完成的檔案。`);
      else log(`下載 ${item.name} 失敗：${err.message}`, "error");
    } finally {
      endTransfer();
    }
  }

  async function downloadFile(item) {
    if (!getToken()) {
      log("請先在「GitHub 授權設定」中輸入 Token 才能下載。", "error");
      els.tokenPanel.open = true;
      els.tokenInput.focus();
      return;
    }
    log(`開始下載 ${item.name}…`);
    try {
      // 使用 raw 媒體類型，支援私有 repository 與較大檔案
      const token = getToken();
      const res = await fetch(`${API_BASE}/${encodePath(item.path)}?ref=${CONFIG.branch}`, {
        cache: "no-store",
        headers: {
          Accept: "application/vnd.github.raw",
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error(`${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      log(`已下載 ${item.name}`, "success");
    } catch (err) {
      log(`下載 ${item.name} 失敗：${err.message}`, "error");
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!getToken()) {
      log("請先在「GitHub 授權設定」中輸入 Token 才能上傳。", "error");
      els.tokenPanel.open = true;
      els.tokenInput.focus();
      return;
    }

    if (activeController) {
      log("已有上傳或下載進行中，請稍後再試。", "error");
      return;
    }

    const controller = beginTransfer();
    const { signal } = controller;
    try {
      for (const file of files) {
        if (signal.aborted) break;
        if (file.size > CONFIG.maxTotalBytes) {
          log(`${file.name} 超過整檔上限 ${formatSize(CONFIG.maxTotalBytes)}，已略過。`, "error");
          continue;
        }
        const chunked = file.size > CONFIG.maxUploadBytes;
        const existing = getVisibleItems().find((it) => it.name === file.name && it.type === "file");
        if (existing && !confirm(`「${file.name}」已存在，是否覆蓋？`)) {
          log(`已略過 ${file.name}`);
          continue;
        }
        const oldMembers = existing ? existing.members || [existing] : [];
        const shaByName = new Map(oldMembers.map((m) => [m.name, m.sha]));
        const written = new Set();

        log(`上傳中：${file.name}（${formatSize(file.size)}${chunked ? "，超過單檔上限，將自動拆成分塊" : ""}）…`);
        try {
          if (chunked) {
            await uploadChunked(file, shaByName, written, signal);
          } else {
            setTransfer(`上傳 ${file.name}…`);
            const targetPath = `${currentPath}/${file.name}`;
            await putContent(
              targetPath,
              await readAsBase64(file),
              `${existing ? "Update" : "Upload"} ${targetPath} via data.html`,
              shaByName.get(file.name),
              signal
            );
            written.add(file.name);
          }
          log(`已上傳 ${file.name}`, "success");
        } catch (err) {
          if (chunked) {
            const done = written.size;
            log(
              `拆檔上傳 ${file.name} 失敗：${err.message}。已上傳 ${done} 塊，未寫入 manifest，這些分塊會顯示為「殘留分塊」，請在列表中刪除後再重試。`,
              "error"
            );
          } else {
            const hint = err.status === 401 ? "（Token 無效或已過期）" : err.status === 403 || err.status === 404 ? "（請確認 Token 具有 Contents 寫入權限）" : "";
            const sizeHint = err.status === 401 ? "" : "（可能因超過 API 請求大小上限）";
            log(`上傳 ${file.name} 失敗：${err.message}${hint}${sizeHint}`, "error");
          }
          continue;
        }

        // 覆蓋後清除舊版本不再使用的檔案（例如分塊數變少、單檔改拆檔）
        for (const old of oldMembers) {
          if (written.has(old.name)) continue;
          try {
            await deleteMember(old);
          } catch (err) {
            log(`清除舊檔 ${old.name} 失敗：${err.message}`, "error");
          }
        }
      }
    } finally {
      endTransfer();
    }
    els.fileInput.value = "";
    await navigate(currentPath);
  }

  async function uploadChunked(file, shaByName, written, signal) {
    const total = Math.ceil(file.size / CONFIG.chunkBytes);
    const parts = [];
    for (let i = 0; i < total; i++) {
      if (signal.aborted) throw abortError();
      const slice = file.slice(i * CONFIG.chunkBytes, Math.min(file.size, (i + 1) * CONFIG.chunkBytes));
      const name = partName(file.name, i);
      setTransfer(`上傳 ${file.name}：第 ${i + 1} / 共 ${total} 塊`);
      const sha256 = await sha256Hex(await slice.arrayBuffer());
      const path = `${currentPath}/${name}`;
      await putContent(path, await readAsBase64(slice), `Upload ${path} via data.html`, shaByName.get(name), signal);
      written.add(name);
      parts.push({ name, size: slice.size, sha256 });
    }

    // 全部分塊成功後才寫入 manifest，沒有 manifest 的分塊視為殘留
    const manifestName = `${file.name}.manifest.json`;
    const manifestPath = `${currentPath}/${manifestName}`;
    const manifest = { version: 1, name: file.name, size: file.size, chunkSize: CONFIG.chunkBytes, parts };
    setTransfer(`寫入 manifest…`);
    await putContent(
      manifestPath,
      textToBase64(JSON.stringify(manifest, null, 2)),
      `Upload ${manifestPath} via data.html`,
      shaByName.get(manifestName),
      signal
    );
    written.add(manifestName);
  }

  async function deleteMember(member) {
    await withRetry(() =>
      api(member.path, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `Delete ${member.path} via data.html`,
          sha: member.sha,
          branch: CONFIG.branch,
        }),
      })
    );
  }

  // 刪除項目：分塊檔案組會先刪 manifest，再刪分塊，中途失敗時不會留下損壞的 manifest
  async function deleteItem(item) {
    for (const member of item.members || [item]) await deleteMember(member);
  }

  async function deleteFile(item) {
    if (!getToken()) return;
    const extra = item.members ? `（共 ${item.members.length} 個檔案）` : "";
    if (!confirm(`確定要刪除「${item.name}」${extra}嗎？此操作會在 repository 產生 commit。`)) return;
    try {
      await deleteItem(item);
      log(`已刪除 ${item.name}`, "success");
      await navigate(currentPath);
    } catch (err) {
      log(`刪除 ${item.name} 失敗：${err.message}`, "error");
    }
  }

  async function deleteSelectedFiles() {
    if (isDeleting) return;
    if (!getToken()) {
      log("請先在「GitHub 授權設定」中輸入 Token 才能刪除。", "error");
      els.tokenPanel.open = true;
      els.tokenInput.focus();
      return;
    }

    const targets = getSelectableFiles().filter((it) => selectedPaths.has(it.path));
    if (!targets.length) return;

    const previewNames = targets.slice(0, 5).map((it) => `• ${it.name}`);
    if (targets.length > 5) previewNames.push(`…等共 ${targets.length} 個檔案`);
    const confirmed = confirm(
      `確定要刪除以下 ${targets.length} 個檔案嗎？\n\n${previewNames.join("\n")}\n\n此操作會逐一在 repository 產生 commit。`
    );
    if (!confirmed) return;

    isDeleting = true;
    updateSelectionUI();

    let successCount = 0;
    let failCount = 0;
    // 循序呼叫 DELETE，避免同時更新同一分支產生 409 conflict
    for (const item of targets) {
      log(`刪除中（${successCount + failCount + 1}/${targets.length}）：${item.name}…`);
      try {
        await deleteItem(item);
        successCount++;
        log(`已刪除 ${item.name}`, "success");
      } catch (err) {
        failCount++;
        log(`刪除 ${item.name} 失敗：${err.message}`, "error");
      }
    }

    isDeleting = false;
    log(
      `批次刪除完成：成功 ${successCount} 個${failCount ? `，失敗 ${failCount} 個` : ""}。`,
      failCount ? "error" : "success"
    );
    await navigate(currentPath);
  }

  /* ---------- 事件綁定 ---------- */

  els.tokenForm.addEventListener("submit", (e) => {
    e.preventDefault();
    setToken(els.tokenInput.value.trim(), els.rememberToken.checked);
    els.tokenInput.value = "";
    log("已儲存 Token", "success");
    navigate(currentPath);
  });

  els.clearToken.addEventListener("click", () => {
    setToken("", false);
    selectedPaths.clear();
    updateSelectionUI();
    log("已清除 Token");
  });

  els.refreshBtn.addEventListener("click", () => navigate(currentPath));
  els.transferCancel.addEventListener("click", () => {
    if (activeController) activeController.abort();
  });
  els.deleteSelectedBtn.addEventListener("click", deleteSelectedFiles);
  els.selectAllCheckbox.addEventListener("change", () => {
    const checked = els.selectAllCheckbox.checked;
    selectedPaths.clear();
    if (checked) {
      getSelectableFiles().forEach((it) => selectedPaths.add(it.path));
    }
    els.fileList.querySelectorAll(".row-checkbox").forEach((cb) => {
      cb.checked = checked;
    });
    updateSelectionUI();
  });
  els.fileInput.addEventListener("change", (e) => uploadFiles(e.target.files));

  let dragDepth = 0;
  els.dropZone.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropZone.classList.add("dragging");
  });
  els.dropZone.addEventListener("dragover", (e) => e.preventDefault());
  els.dropZone.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.dropZone.classList.remove("dragging");
  });
  els.dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropZone.classList.remove("dragging");
    uploadFiles(e.dataTransfer.files);
  });

  /* ---------- 初始化 ---------- */

  updateTokenStatus();
  navigate(CONFIG.rootDir);
})();
