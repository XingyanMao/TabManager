// --- 全局错误捕获（便于调试） ---
window.addEventListener('error', (evt) => {
  console.error('Uncaught error:', evt.error ?? evt.message, evt);
});
window.addEventListener('unhandledrejection', (evt) => {
  console.error('Unhandled promise rejection:', evt.reason);
});

let keepRecentCount = 5;
let inactiveThreshold = 30;
let categoriesCache = {};
let categorizedCache = {};
let debounceTimer = null;
let undoStack = [];
let settings = {
  confirmDangerousOps: true,
  enableUndo: true,
  keepPinned: true,
  keepAudible: true,
  whitelistDomains: [],
  duplicateMode: "url",
};

const DEFAULT_FAVICON =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="#999" viewBox="0 0 24 24">
      <rect width="24" height="24" rx="4" ry="4" fill="#e0e0e0"/>
      <path d="M12 4a8 8 0 1 0 0.001 16.001A8 8 0 0 0 12 4zm0 2a6 6 0 1 1-.001 12.001A6 6 0 0 1 12 6z" fill="#999"/>
    </svg>`
  );

// ================= 工具函数 =================
function debounce(fn, delay) {
  return (...args) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => fn(...args), delay);
  };
}

function getActiveCategory() {
  const activeBtn = document.querySelector("#tabBar .active");
  return activeBtn ? activeBtn.dataset.key : "all";
}

function confirmIfNeeded(action) {
  if (settings.confirmDangerousOps && ["closeAll", "closeOthers", "closeOtherWindows"].includes(action)) {
    return confirm("确定要执行此危险操作吗？");
  }
  return true;
}

function scheduleUndo(tabsClosed) {
  if (!settings.enableUndo) return;
  undoStack = tabsClosed.map(tab => ({ url: tab.url, pinned: tab.pinned }));
  showUndoBanner();
  setTimeout(() => undoStack = [], 5000);
}

async function undoLast() {
  for (const tab of undoStack) {
    chrome.tabs.create({ url: tab.url, pinned: tab.pinned });
  }
  undoStack = [];
}

function showUndoBanner() {
  let banner = document.getElementById("undoBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "undoBanner";
    banner.style.position = "fixed";
    banner.style.bottom = "10px";
    banner.style.left = "50%";
    banner.style.transform = "translateX(-50%)";
    banner.style.background = "#333";
    banner.style.color = "#fff";
    banner.style.padding = "6px 12px";
    banner.style.borderRadius = "6px";
    banner.style.zIndex = "1000";
    banner.style.cursor = "pointer";
    banner.textContent = "撤销";
    banner.onclick = undoLast;
    document.body.appendChild(banner);
  }
  banner.style.display = "block";
  setTimeout(() => banner.style.display = "none", 5000);
}

function filterProtected(tabs) {
  return tabs.filter(tab => {
    if (settings.keepPinned && tab.pinned) return false;
    if (settings.keepAudible && tab.audible) return false;
    if (settings.whitelistDomains?.some(domain => tab.url.includes(domain))) return false;
    return true;
  });
}

function getDuplicateKey(tab) {
  if (settings.duplicateMode === "url") return tab.url;
  if (settings.duplicateMode === "ignoreParams") {
    let u = new URL(tab.url);
    u.search = "";
    return u.toString();
  }
  if (settings.duplicateMode === "domain") {
    return new URL(tab.url).hostname;
  }
  return tab.url;
}

// ================= 标签渲染 =================
function renderCategoryTabs(categories, categorized, activeCategory) {
  const tabBar = document.getElementById("tabBar");
  tabBar.innerHTML = "";
  const allBtn = document.createElement("button");
  allBtn.textContent = "全部";
  allBtn.dataset.key = "all";
  allBtn.className = activeCategory === "all" ? "active" : "";
  allBtn.onclick = () => fullRender("all");
  tabBar.appendChild(allBtn);

  for (const [key, cat] of Object.entries(categories)) {
    if (key === "all") continue;
    if ((categorized[key] || []).length === 0) continue;

    const btn = document.createElement("button");
    btn.textContent = cat.name;
    btn.dataset.key = key;
    btn.className = activeCategory === key ? "active" : "";
    btn.onclick = () => fullRender(key);
    tabBar.appendChild(btn);
  }
}

function renderOrUpdateTab(tab) {
  const container = document.getElementById("tabList");
  let item = document.getElementById(`tab-${tab.id}`);

  if (!item) {
    item = document.createElement("div");
    item.id = `tab-${tab.id}`;
    item.className = "tab-item";

    const pin = document.createElement("span");
    pin.className = "pinned-icon";
    item.appendChild(pin);

    const favicon = document.createElement("img");
    favicon.className = "favicon";
    item.appendChild(favicon);

    const text = document.createElement("span");
    text.className = "title";
    item.appendChild(text);

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✖";
    closeBtn.className = "close-btn";
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      chrome.tabs.remove(tab.id);
    };
    item.appendChild(closeBtn);

    item.onclick = () => {
      chrome.tabs.update(tab.id, { active: true });
      chrome.windows.update(tab.windowId, { focused: true });
    };
  }

  const pin = item.querySelector(".pinned-icon");
  if (tab.pinned) {
    pin.textContent = "📌";
    pin.title = "固定标签，不会被批量操作关闭";
    pin.style.display = "inline";
  } else {
    pin.textContent = "";
    pin.removeAttribute("title");
    pin.style.display = "none";
  }

  const favicon = item.querySelector(".favicon");
  favicon.src = tab.favIconUrl || DEFAULT_FAVICON;

  const text = item.querySelector(".title");
  text.textContent = tab.title || tab.url;

  if (!item.isConnected) {
    if (tab.pinned) {
      container.insertBefore(item, container.firstChild);
    } else {
      let lastPinned = Array.from(container.children).findLast(el =>
        el.querySelector(".pinned-icon")?.textContent === "📌"
      );
      if (lastPinned) {
        container.insertBefore(item, lastPinned.nextSibling);
      } else {
        container.appendChild(item);
      }
    }
  }
}

function removeTab(tabId) {
  const item = document.getElementById(`tab-${tabId}`);
  if (item) item.remove();
}

async function initSortMode() {
  const { sortMode = "lastUsed" } = await chrome.storage.sync.get("sortMode");
  const select = document.getElementById("sortTabs");
  select.value = sortMode;

  select.addEventListener("change", async () => {
    await chrome.storage.sync.set({ sortMode: select.value });
    fullRender(getActiveCategory()); // 重新渲染
  });
}

function sortTabs(tabs, mode) {
  switch (mode) {
    case "domain":
      return tabs.sort((a, b) =>
        new URL(a.url).hostname.localeCompare(new URL(b.url).hostname)
      );
    case "title":
      return tabs.sort((a, b) =>
        (a.title || "").localeCompare(b.title || "")
      );
    case "lastUsed":
    default:
      return tabs.sort((a, b) =>
        (b.lastAccessed || 0) - (a.lastAccessed || 0)
      );
  }
}

async function fullRender(activeCategory = "all") {
  const result = await chrome.runtime.sendMessage({ type: "getCategorizedTabs" });

  categoriesCache = result.categories;
  categorizedCache = result.categorized;

  renderCategoryTabs(categoriesCache, categorizedCache, activeCategory);

  const tabList = document.getElementById("tabList");
  tabList.innerHTML = "";

  // ✅ 直接读取 sidepanel 下拉框的当前值
  const sortMode = document.getElementById("sortTabs").value || "lastUsed";
  let tabs = categorizedCache[activeCategory] || [];
  tabs = sortTabs(tabs, sortMode);

  tabs.forEach(renderOrUpdateTab);
}

// ================= Tab 监听器 =================
const refreshDebounced = debounce(() => {
  fullRender(getActiveCategory());
}, 200);

function handleTabCreated(tab) {
  renderOrUpdateTab(tab);
}
function handleTabRemoved(tabId) {
  removeTab(tabId);
}
function handleTabUpdated(tabId, changeInfo, tab) {
  renderOrUpdateTab(tab);
}
function handleTabActivated() {
  refreshDebounced();
}

function addTabListeners() {
  chrome.tabs.onCreated.addListener(handleTabCreated);
  chrome.tabs.onRemoved.addListener(handleTabRemoved);
  chrome.tabs.onUpdated.addListener(handleTabUpdated);
  chrome.tabs.onActivated.addListener(handleTabActivated);
}

function removeTabListeners() {
  chrome.tabs.onCreated.removeListener(handleTabCreated);
  chrome.tabs.onRemoved.removeListener(handleTabRemoved);
  chrome.tabs.onUpdated.removeListener(handleTabUpdated);
  chrome.tabs.onActivated.removeListener(handleTabActivated);
}

// ================= 批量操作 =================
async function handleBulkAction(action, activeCategory) {
  if (!confirmIfNeeded(action)) return;

  let tabs = categorizedCache[activeCategory] || [];
  tabs = filterProtected(tabs);

  const getValidTabIds = (arr) =>
    arr.map(t => (t && typeof t.id === "number" ? t.id : null)).filter(Boolean);

  const removeAndRefresh = async (toRemove, undo = true) => {
    const ids = getValidTabIds(toRemove);
    if (!ids.length) return;
    chrome.tabs.remove(ids);
    if (undo) scheduleUndo(toRemove);
    await fullRender(activeCategory);
  };

  switch (action) {
    case "closeAll":
      await removeAndRefresh(tabs);
      break;

    case "keepRecent": {
      const sorted = [...tabs].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
      const keep = sorted.slice(0, keepRecentCount);
      const remove = sorted.slice(keepRecentCount);
      await removeAndRefresh(remove);
      break;
    }

    case "closeOthers": {
      const current = tabs.find(t => t.active);
      if (current) {
        const others = tabs.filter(t => t.id !== current.id);
        await removeAndRefresh(others);
      }
      break;
    }

    case "closeDuplicates": {
      const seen = new Set();
      const dupes = [];
      for (const tab of tabs) {
        const key = getDuplicateKey(tab);
        if (seen.has(key)) dupes.push(tab);
        else seen.add(key);
      }
      await removeAndRefresh(dupes);
      break;
    }

    case "closeInactive": {
      const cutoff = Date.now() - inactiveThreshold * 60 * 1000;
      const inactiveTabs = tabs.filter(t => (t.lastAccessed || 0) < cutoff);
      await removeAndRefresh(inactiveTabs);
      break;
    }

    // === 新增批量操作 ===
    case "closeByDomain": {
      const current = tabs.find(t => t.active);
      if (current) {
        const domain = new URL(current.url).hostname;
        const toRemove = tabs.filter(
          t => new URL(t.url).hostname === domain && t.id !== current.id
        );
        await removeAndRefresh(toRemove);
      }
      break;
    }

    case "keepOnlyDomain": {
      const current = tabs.find(t => t.active);
      if (current) {
        const domain = new URL(current.url).hostname;
        const toRemove = tabs.filter(t => new URL(t.url).hostname !== domain);
        await removeAndRefresh(toRemove);
      }
      break;
    }

    case "closeByKeyword": {
      const keyword = prompt("请输入要关闭的关键词（匹配标题或 URL）：");
      if (keyword && keyword.trim()) {
        const lowerKey = keyword.toLowerCase();
        const toRemove = tabs.filter(
          t =>
            (t.title && t.title.toLowerCase().includes(lowerKey)) ||
            (t.url && t.url.toLowerCase().includes(lowerKey))
        );
        await removeAndRefresh(toRemove);
      }
      break;
    }

    case "closeUnpinned": {
      const toRemove = tabs.filter(t => !t.pinned);
      await removeAndRefresh(toRemove);
      break;
    }

    case "closeOtherWindows": {
      const currentWin = await chrome.windows.getCurrent();
      const allTabs = await chrome.tabs.query({});
      const toRemove = allTabs.filter(t => t.windowId !== currentWin.id);
      await removeAndRefresh(toRemove);
      break;
    }

    default:
      console.warn("Unknown bulk action:", action);
  }
}

// ================= 会话管理 =================
async function saveSession() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  if (!tabs.length) return;

  const name = prompt("请输入会话名称：", "未命名会话");
  if (!name) return;

  let saved = await chrome.storage.local.get("sessions");
  saved.sessions = saved.sessions || {};

  if (saved.sessions[name]) {
    const confirmOverwrite = confirm(`会话 "${name}" 已存在，是否覆盖？`);
    if (!confirmOverwrite) return;
  }

  const session = tabs.map(t => ({
    url: t.url,
    title: t.title,
    pinned: t.pinned
  }));

  saved.sessions[name] = { tabs: session, time: Date.now() };
  await chrome.storage.local.set({ sessions: saved.sessions });

  renderSessionList(saved.sessions);
}

async function loadSession(name) {
  const saved = await chrome.storage.local.get("sessions");
  if (!saved.sessions || !saved.sessions[name]) {
    alert("会话不存在或已删除");
    return;
  }

  const sess = saved.sessions[name];
  for (const tab of sess.tabs) {
    chrome.tabs.create({ url: tab.url, pinned: tab.pinned });
  }
}

function renderSessionList(sessions) {
  const container = document.getElementById("sessionList");
  if (!container) return;

  container.innerHTML = "";
  for (const [name, sess] of Object.entries(sessions || {})) {
    const div = document.createElement("div");
    div.style.display = "flex";
    div.style.alignItems = "center";
    div.style.justifyContent = "space-between";
    div.style.marginBottom = "6px";
    div.style.padding = "4px 6px";
    div.style.border = "1px solid #ddd";
    div.style.borderRadius = "4px";
    div.style.background = "#fafafa";

    const info = document.createElement("span");
    const date = new Date(sess.time).toLocaleString();
    info.textContent = `${name} (${sess.tabs.length} 标签, ${date})`;

    const btns = document.createElement("div");

    const restoreBtn = document.createElement("button");
    restoreBtn.textContent = "恢复";
    restoreBtn.style.marginRight = "4px";
    restoreBtn.onclick = () => loadSession(name);

    const delBtn = document.createElement("button");
    delBtn.textContent = "删除";
    delBtn.onclick = async () => {
      const confirmDelete = confirm(`确定删除会话 "${name}" 吗？`);
      if (!confirmDelete) return;
      delete sessions[name];
      await chrome.storage.local.set({ sessions });
      renderSessionList(sessions);
    };

    btns.appendChild(restoreBtn);
    btns.appendChild(delBtn);

    div.appendChild(info);
    div.appendChild(btns);

    container.appendChild(div);
  }
}

// ================= 初始化 =================
document.addEventListener("DOMContentLoaded", async () => {
  try {
    await fullRender("all");
    addTabListeners();

    document.getElementById("openOptions").addEventListener("click", () => {
      chrome.runtime.openOptionsPage();
    });

    // 批量操作
    const bulkEl = document.getElementById("bulkActions");
    if (bulkEl) {
      bulkEl.addEventListener("change", async (e) => {
        const action = e.target.value;
        if (!action) return;
        const activeCategory = getActiveCategory();
        await handleBulkAction(action, activeCategory);
        e.target.value = "";
        await fullRender(activeCategory);
      });
    }

    // 会话保存
    const saveBtn = document.getElementById("saveSession");
    if (saveBtn) saveBtn.addEventListener("click", saveSession);

    // 会话列表
    const sessions = await chrome.storage.local.get("sessions");
    renderSessionList(sessions.sessions || {});

    // 标签排序
    const sortEl = document.getElementById("sortTabs");
    if (sortEl) {
      sortEl.addEventListener("change", () => {
        fullRender(getActiveCategory());
      });
    }

  } catch (e) {
    console.error("DOMContentLoaded error:", e);
  }
});

