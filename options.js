// ================= 全局缓存 =================
let categoriesCache = {};
let settingsCache = {};

// 统一的默认设置
const DEFAULT_SETTINGS = {
  categories: { all: { name: "全部", rules: [] } },
  inactiveThreshold: 30,
  confirmDangerousOps: true,
  enableUndo: true,
  enableFocusMode: true,
  keepPinned: true,
  keepAudible: true,
  whitelistDomains: [],
  duplicateMode: "url",
  enableSuperContextMenu: false,
  contextMenuSettings: {
    showReload: true,
    showPin: true,
    showMute: true,
    showCopyTitle: false,
    showCopyUrl: true,
    showCopyMarkdown: false,
    showMoveNewWindow: false,
    showMoveNewGroup: false,
    showCloseDomain: true,
    showWhitelist: true,
    showCreateRule: true
  }
};

// ================= 渲染分类 (卡片式) =================
function renderCategories(categories) {
  const container = document.getElementById("categoryList");
  container.innerHTML = "";

  for (const [key, cat] of Object.entries(categories)) {
    if (key === "all") continue; // "全部" 默认存在，不需编辑

    const div = document.createElement("div");
    div.className = "category-item"; // 使用新的卡片样式
    div.dataset.key = key;

    // 删除按钮 (右上角)
    const delBtn = document.createElement("button");
    delBtn.className = "btn-remove-cat";
    delBtn.innerHTML = "✕";
    delBtn.title = "删除此分类";
    delBtn.onclick = () => {
      if(confirm("确定删除此分类及其规则吗？")) {
        delete categoriesCache[key];
        renderCategories(categoriesCache);
      }
    };
    div.appendChild(delBtn);

    // 分类名输入
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = cat.name;
    nameInput.placeholder = "分类名称 (如: 工作)";
    div.appendChild(nameInput);

    // 规则输入
    const rulesInput = document.createElement("textarea");
    rulesInput.value = cat.rules.join("\n");
    rulesInput.placeholder = "匹配规则，每行一个\n例如: github.com\nstackoverflow.com";
    div.appendChild(rulesInput);

    // 保存引用以便收集数据
    div.nameInput = nameInput;
    div.rulesInput = rulesInput;

    container.appendChild(div);
  }
}

function collectCategories() {
  const container = document.getElementById("categoryList");
  // 始终保留 'all'
  const categories = { all: { name: "全部", rules: [] } };

  container.querySelectorAll(".category-item").forEach((div) => {
    const key = div.dataset.key || ("cat_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5));
    const name = div.nameInput.value.trim();
    const rules = div.rulesInput.value.split("\n").map(r => r.trim()).filter(r => r);
    
    if (name) {
        categories[key] = { name, rules };
    }
  });

  return categories;
}

// ================= 状态提示 =================
function showStatus(msg, type = 'success') {
  let status = document.getElementById("statusMsg");
  status.textContent = msg;
  status.className = type; // success or error
  status.style.display = "block";
  
  // 简单的淡出动画
  status.style.opacity = '1';
  setTimeout(() => { 
      status.style.opacity = '0'; 
      setTimeout(() => status.style.display = 'none', 300);
  }, 2000);
}

// ================= 初始化加载 =================
async function loadOptions() {
  const saved = await chrome.storage.local.get(DEFAULT_SETTINGS);
  
  categoriesCache = saved.categories || DEFAULT_SETTINGS.categories;
  settingsCache = saved;

  renderCategories(categoriesCache);

  // 基础设置填充
  document.getElementById("inactiveThreshold").value = saved.inactiveThreshold;
  document.getElementById("duplicateMode").value = saved.duplicateMode;
  document.getElementById("whitelistDomains").value = (saved.whitelistDomains || []).join("\n");

  // 开关状态填充 (通用逻辑)
  const toggles = [
      "confirmDangerousOps", "enableUndo", "enableFocusMode", 
      "keepPinned", "keepAudible", "enableSuperContextMenu"
  ];
  toggles.forEach(id => {
      const el = document.getElementById(id);
      if(el) el.checked = !!saved[id];
  });

  // 右键菜单设置填充
  const menuSettings = saved.contextMenuSettings || DEFAULT_SETTINGS.contextMenuSettings;
  const ctxContainer = document.getElementById("contextMenuSettingsContainer");
  
  ctxContainer.querySelectorAll("input[type=checkbox]").forEach(input => {
    const key = input.dataset.key;
    if (key in menuSettings) {
      input.checked = menuSettings[key];
    }
  });
  
  // 联动显示
  toggleContextMenuSection(saved.enableSuperContextMenu);
}

function toggleContextMenuSection(show) {
    const container = document.getElementById("contextMenuSettingsContainer");
    if(container) {
        container.style.display = show ? "block" : "none";
        container.style.opacity = show ? "1" : "0.5";
        container.style.pointerEvents = show ? "auto" : "none";
    }
}

// ================= 保存逻辑 =================
async function saveOptions() {
  const saveBtn = document.getElementById("save");
  saveBtn.textContent = "保存中...";
  saveBtn.disabled = true;

  const categories = collectCategories();
  const inactiveThreshold = parseInt(document.getElementById("inactiveThreshold").value, 10) || 30;
  
  // 收集右键设置
  const contextMenuSettings = {};
  document.querySelectorAll("#contextMenuSettingsContainer input[type=checkbox]").forEach(input => {
    contextMenuSettings[input.dataset.key] = input.checked;
  });

  const newSettings = {
    categories,
    inactiveThreshold,
    duplicateMode: document.getElementById("duplicateMode").value,
    whitelistDomains: document.getElementById("whitelistDomains").value.split("\n").map(s => s.trim()).filter(Boolean),
    
    confirmDangerousOps: document.getElementById("confirmDangerousOps").checked,
    enableUndo: document.getElementById("enableUndo").checked,
    enableFocusMode: document.getElementById("enableFocusMode").checked,
    keepPinned: document.getElementById("keepPinned").checked,
    keepAudible: document.getElementById("keepAudible").checked,
    enableSuperContextMenu: document.getElementById("enableSuperContextMenu").checked,
    
    contextMenuSettings
  };

  try {
      await chrome.storage.local.set(newSettings);
      categoriesCache = categories;
      settingsCache = newSettings;
      showStatus("✅ 设置已成功保存");
  } catch(e) {
      showStatus("❌ 保存失败", "error");
      console.error(e);
  } finally {
      saveBtn.textContent = "保存所有更改";
      saveBtn.disabled = false;
  }
}

// ================= 恢复默认 =================
async function resetOptions() {
  if(!confirm("确定要将所有设置恢复为默认值吗？这将覆盖您当前的配置。")) return;
  
  await chrome.storage.local.set(DEFAULT_SETTINGS);
  categoriesCache = DEFAULT_SETTINGS.categories;
  settingsCache = DEFAULT_SETTINGS;
  await loadOptions();
  showStatus("已恢复默认设置");
}

// ================= 事件监听 =================
document.addEventListener("DOMContentLoaded", loadOptions);

document.getElementById("addCategory").addEventListener("click", () => {
  const newKey = "cat_" + Date.now();
  categoriesCache[newKey] = { name: "", rules: [] };
  renderCategories(categoriesCache);
});

document.getElementById("save").addEventListener("click", saveOptions);
document.getElementById("reset").addEventListener("click", resetOptions);

// 联动监听
document.getElementById("enableSuperContextMenu").addEventListener("change", (e) => {
  toggleContextMenuSection(e.target.checked);
});

// ================= 导入/导出 =================
document.getElementById("exportConfig").addEventListener("click", async () => {
  const [config, sessions] = await Promise.all([
    chrome.storage.local.get(null),
    chrome.storage.local.get("sessions")
  ]);

  const exportData = { config, sessions: sessions.sessions || {} };
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = `tab-master-config-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById("importConfigBtn").addEventListener("click", () => {
  document.getElementById("importConfig").click();
});

document.getElementById("importConfig").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const data = JSON.parse(text);

    if (data.config) {
      await chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...data.config });
    }
    if (data.sessions) {
      await chrome.storage.local.set({ sessions: data.sessions });
    }

    showStatus("✅ 配置导入成功！页面即将刷新");
    setTimeout(() => loadOptions(), 1000);
  } catch (err) {
    alert("❌ 导入失败：文件格式不正确");
    console.error(err);
  }
});