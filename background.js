// ================= 基本配置 =================
let settings = {
  keepRecentCount: 5,
  inactiveThreshold: 30,
  confirmDangerousOps: true,
  enableUndo: true,
  keepPinned: true,
  keepAudible: true,
  whitelistDomains: [],
  duplicateMode: "url"
};

// ================= 角标更新 =================
async function updateBadge() {
  const tabs = await chrome.tabs.query({});
  chrome.action.setBadgeText({ text: String(tabs.length) });
  chrome.action.setBadgeBackgroundColor({ color: "#4CAF50" });
}

// [优化] 减少无用 badge 更新，给 onUpdated 加 debounce
const debouncedUpdateBadge = debounce(updateBadge, 500);

// ================= 消息通信 =================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "getCategorizedTabs") {
    getCategorizedTabs().then(res => sendResponse(res));
    return true; // keep channel open
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-popup") {
    chrome.windows.create({
      url: chrome.runtime.getURL("sidepanel.html"),
      type: "popup",
      width: 550,
      height: 600
    });
  }
});

// ================= 标签分类逻辑 =================
async function getCategorizedTabs() {
  const tabs = await chrome.tabs.query({});
    let { categories } = await chrome.storage.sync.get("categories");
    if (!categories || !categories.all) {
      categories = { all: { name: "全部", rules: [] } };
    }

  const result = {};
  for (const [key, cat] of Object.entries(categories || {})) {
    result[key] = [];
  }

  for (const tab of tabs) {
    let placed = false;
    for (const [key, cat] of Object.entries(categories || {})) {
      if (key === "all") {
        result.all.push(tab);
        placed = true;
      } else {
        if (cat.rules.some(rule => matchRule(tab.url, rule))) {
          result[key].push(tab);
          placed = true;
          break;
        }
      }
    }
    if (!placed) result.all.push(tab);
  }

  return { categories, categorized: result };
}

function matchRule(url, rule) {
  if (!rule) return false;
  try {
    if (rule.startsWith("/") && rule.endsWith("/")) {
      const regex = new RegExp(rule.slice(1, -1));
      return regex.test(url);
    }
    if (rule.includes("*")) {
      const regex = new RegExp("^" + rule.split("*").map(escapeRegex).join(".*") + "$");
      return regex.test(url);
    }
    return url.includes(rule);
  } catch (e) {
    console.warn("规则错误:", rule, e);
    return false;
  }
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ================= 工具函数 =================
function debounce(fn, delay) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), delay);
  };
}

// [新增] 保护规则过滤
function filterProtected(tabs) {
  return tabs.filter(tab => {
    if (settings.keepPinned && tab.pinned) return false;
    if (settings.keepAudible && tab.audible) return false;
    if (settings.whitelistDomains?.some(domain => tab.url.includes(domain))) return false;
    return true;
  });
}

// [新增] 去重模式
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

async function classifyTab(tab, rules) {
  const { categoryPriority = ["domain","path","title","regex","other"] } =
    await chrome.storage.sync.get("categoryPriority");

  const url = new URL(tab.url);
  const title = tab.title || "";

  for (const type of categoryPriority) {
    switch (type) {
      case "domain":
        for (const rule of rules.domains) {
          if (url.hostname.includes(rule.match)) return rule.category;
        }
        break;
      case "path":
        for (const rule of rules.paths) {
          if (url.pathname.includes(rule.match)) return rule.category;
        }
        break;
      case "title":
        for (const rule of rules.titles) {
          if (title.includes(rule.match)) return rule.category;
        }
        break;
      case "regex":
        for (const rule of rules.regexes) {
          const re = new RegExp(rule.match);
          if (re.test(url.href) || re.test(title)) return rule.category;
        }
        break;
      case "other":
        return "other";
    }
  }
  return "other";
}

// ================= 事件监听 =================
chrome.tabs.onCreated.addListener(updateBadge);
chrome.tabs.onRemoved.addListener(updateBadge);
chrome.tabs.onUpdated.addListener(debouncedUpdateBadge);
chrome.tabs.onActivated.addListener(updateBadge);

// ================= 初始化 =================
chrome.runtime.onInstalled.addListener(() => {
  updateBadge();
});

// [新增] 同步 storage 设置
chrome.storage.onChanged.addListener((changes) => {
  for (const key of Object.keys(changes)) {
    if (key in settings) settings[key] = changes[key].newValue;
  }
});

// [新增] 启动时加载配置
chrome.runtime.onStartup.addListener(async () => {
  const saved = await chrome.storage.sync.get(Object.keys(settings));
  settings = { ...settings, ...saved };
  updateBadge();
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});
