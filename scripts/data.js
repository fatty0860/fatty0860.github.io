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
    maxUploadBytes: 50 * 1024 * 1024, // GitHub Contents API 上限約 100MB，保守設定 50MB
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
    return currentItems
      .filter((it) => !CONFIG.hiddenFiles.includes(it.name))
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
    nameBtn.innerHTML = `<span class="icon">${item.isParent ? "↩️" : fileIcon(item)}</span>`;
    const label = document.createElement("span");
    label.textContent = item.isParent ? "上一層" : item.name;
    nameBtn.append(label);
    nameBtn.addEventListener("click", () =>
      item.type === "dir" ? navigate(item.path) : downloadFile(item)
    );
    nameTd.append(nameBtn);

    const sizeTd = document.createElement("td");
    sizeTd.className = "col-size";
    sizeTd.textContent = item.type === "dir" ? "—" : formatSize(item.size);

    const actionTd = document.createElement("td");
    actionTd.className = "col-actions write-only";
    if (item.type === "file") {
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "btn btn-sm write-only";
      dl.textContent = "下載";
      dl.addEventListener("click", () => downloadFile(item));

      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-sm btn-danger write-only";
      del.textContent = "刪除";
      del.addEventListener("click", () => deleteFile(item));

      actionTd.append(dl, del);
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

    for (const file of files) {
      if (file.size > CONFIG.maxUploadBytes) {
        log(`${file.name} 超過 ${formatSize(CONFIG.maxUploadBytes)} 上限，已略過。`, "error");
        continue;
      }
      const targetPath = `${currentPath}/${file.name}`;
      const existing = currentItems.find((it) => it.name === file.name && it.type === "file");
      if (existing && !confirm(`「${file.name}」已存在，是否覆蓋？`)) {
        log(`已略過 ${file.name}`);
        continue;
      }

      log(`上傳中：${file.name}（${formatSize(file.size)}）…`);
      try {
        const content = await readAsBase64(file);
        const body = {
          message: `${existing ? "Update" : "Upload"} ${targetPath} via data.html`,
          content,
          branch: CONFIG.branch,
        };
        if (existing) body.sha = existing.sha;
        await api(targetPath, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        log(`已上傳 ${file.name}`, "success");
      } catch (err) {
        const hint = err.status === 401 ? "（Token 無效或已過期）" : err.status === 403 || err.status === 404 ? "（請確認 Token 具有 Contents 寫入權限）" : "";
        log(`上傳 ${file.name} 失敗：${err.message}${hint}`, "error");
      }
    }
    els.fileInput.value = "";
    await navigate(currentPath);
  }

  async function deleteFile(item) {
    if (!getToken()) return;
    if (!confirm(`確定要刪除「${item.name}」嗎？此操作會在 repository 產生一筆 commit。`)) return;
    try {
      await api(item.path, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: `Delete ${item.path} via data.html`,
          sha: item.sha,
          branch: CONFIG.branch,
        }),
      });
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
        await api(item.path, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: `Delete ${item.path} via data.html`,
            sha: item.sha,
            branch: CONFIG.branch,
          }),
        });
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
