// ================= 全局缓存 =================
let categoriesCache = {};
let settingsCache = {};

// ================= 渲染分类 =================
function renderCategories(categories) {
  const container = document.getElementById("categoryList");
  container.innerHTML = "";

  for (const [key, cat] of Object.entries(categories)) {
    if (key === "all") continue; // "全部" 不可编辑

    const div = document.createElement("div");
    div.className = "category";

    // 分类名
    const rowName = document.createElement("div");
    rowName.className = "form-row";
    rowName.innerHTML = `
      <label>分类名：</label>
      <div class="field"><input type="text" value="${cat.name}" placeholder="分类名"></div>
    `;
    div.appendChild(rowName);

    // 分类规则
    const rowRules = document.createElement("div");
    rowRules.className = "form-row";
    rowRules.innerHTML = `
      <label>规则（每行一条）：</label>
      <div class="field"><textarea>${cat.rules.join("\n")}</textarea></div>
    `;
    div.appendChild(rowRules);

    // 删除按钮
    const rowDelete = document.createElement("div");
    rowDelete.className = "form-row";
    const btn = document.createElement("button");
    btn.textContent = "删除分类";
    btn.onclick = () => {
      delete categoriesCache[key];
      renderCategories(categoriesCache);
    };
    const field = document.createElement("div");
    field.className = "field";
    field.appendChild(btn);
    rowDelete.appendChild(document.createElement("label")); // 占位
    rowDelete.appendChild(field);
    div.appendChild(rowDelete);

    // 保存 DOM 引用
    div.dataset.key = key;
    div.nameInput = rowName.querySelector("input");
    div.rulesInput = rowRules.querySelector("textarea");

    container.appendChild(div);
  }
}

function collectCategories() {
  const container = document.getElementById("categoryList");
  const categories = { all: { name: "全部", rules: [] } };

  container.querySelectorAll(".category").forEach((div) => {
    const key = div.dataset.key || ("cat" + Date.now());
    categories[key] = {
      name: div.nameInput.value.trim() || "未命名",
      rules: div.rulesInput.value.split("\n").map(r => r.trim()).filter(r => r),
    };
  });

  return categories;
}

// ================= 状态提示 =================
function showStatus(msg) {
  let status = document.getElementById("statusMsg");
  status.textContent = msg;
  status.style.display = "block";
  setTimeout(() => { status.style.display = "none"; }, 2000);
}

// ================= 初始化 =================
async function loadOptions() {
  const defaults = {
    categories: { all: { name: "全部", rules: [] } },
    keepRecentCount: 5,
    inactiveThreshold: 30,
    confirmDangerousOps: true,
    enableUndo: true,
    keepPinned: true,
    keepAudible: true,
    whitelistDomains: [],
    duplicateMode: "url",
    categoryPriority: ["domain", "path", "title", "regex", "other"]
  };

  const saved = await chrome.storage.sync.get(defaults);

  categoriesCache = saved.categories;
  settingsCache = saved;

  renderCategories(categoriesCache);

  // 基础设置
  document.getElementById("keepRecentCount").value = saved.keepRecentCount;
  document.getElementById("inactiveThreshold").value = saved.inactiveThreshold;

  // 高级设置
  document.getElementById("confirmDangerousOps").checked = saved.confirmDangerousOps;
  document.getElementById("enableUndo").checked = saved.enableUndo;
  document.getElementById("keepPinned").checked = saved.keepPinned;
  document.getElementById("keepAudible").checked = saved.keepAudible;
  document.getElementById("whitelistDomains").value = (saved.whitelistDomains || []).join("\n");
  document.getElementById("duplicateMode").value = saved.duplicateMode;

  // 分类优先级
  const list = document.getElementById("priorityList");
  const current = Array.from(list.querySelectorAll("li"));
  saved.categoryPriority.forEach(type => {
    const li = current.find(item => item.dataset.type === type);
    if (li) list.appendChild(li); // 重新排序
  });
}

// ================= 保存 =================
async function saveOptions() {
  const categories = collectCategories();
  const keepRecentCount = parseInt(document.getElementById("keepRecentCount").value, 10) || 5;
  const inactiveThreshold = parseInt(document.getElementById("inactiveThreshold").value, 10) || 30;

  const categoryPriority = Array.from(document.querySelectorAll("#priorityList li"))
    .map(li => li.dataset.type);

  const newSettings = {
    categories,
    keepRecentCount,
    inactiveThreshold,
    confirmDangerousOps: document.getElementById("confirmDangerousOps").checked,
    enableUndo: document.getElementById("enableUndo").checked,
    keepPinned: document.getElementById("keepPinned").checked,
    keepAudible: document.getElementById("keepAudible").checked,
    whitelistDomains: document.getElementById("whitelistDomains").value.split("\n").map(s => s.trim()).filter(Boolean),
    duplicateMode: document.getElementById("duplicateMode").value,
    categoryPriority
  };

  await chrome.storage.sync.set(newSettings);
  categoriesCache = categories;
  settingsCache = newSettings;

  showStatus("✅ 设置已保存");
}

// ================= 恢复默认 =================
async function resetOptions() {
  const defaults = {
    categories: { all: { name: "全部", rules: [] } },
    keepRecentCount: 5,
    inactiveThreshold: 30,
    confirmDangerousOps: true,
    enableUndo: true,
    keepPinned: true,
    keepAudible: true,
    whitelistDomains: [],
    duplicateMode: "url",
    categoryPriority: ["domain", "path", "title", "regex", "other"]
  };
  await chrome.storage.sync.set(defaults);
  categoriesCache = defaults.categories;
  settingsCache = defaults;
  await loadOptions();
  showStatus("已恢复默认设置");
}

// ================= 事件绑定 =================
document.getElementById("addCategory").addEventListener("click", () => {
  const newKey = "cat" + Date.now();
  categoriesCache[newKey] = { name: "新分类", rules: [] };
  renderCategories(categoriesCache);
});

document.getElementById("save").addEventListener("click", saveOptions);
document.getElementById("reset").addEventListener("click", resetOptions);

document.addEventListener("DOMContentLoaded", loadOptions);

// 拖拽排序
const list = document.getElementById("priorityList");
let dragItem = null;

list.addEventListener("dragstart", (e) => {
  if (e.target.tagName === "LI" && e.target.dataset.type !== "other") {
    dragItem = e.target;
    e.dataTransfer.effectAllowed = "move";
  }
});

list.addEventListener("dragover", (e) => {
  e.preventDefault();
  const target = e.target.closest("li");
  if (target && target !== dragItem && target.dataset.type !== "other") {
    list.insertBefore(dragItem, target.nextSibling);
  }
});

list.addEventListener("dragend", () => {
  dragItem = null;
});

// 导出配置与会话
document.getElementById("exportConfig").addEventListener("click", async () => {
  // 配置 (sync) + 会话 (local)
  const [config, sessions] = await Promise.all([
    chrome.storage.sync.get(null),
    chrome.storage.local.get("sessions")
  ]);

  const exportData = {
    config,
    sessions: sessions.sessions || {}
  };

  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = "tab-manager-backup.json";
  a.click();

  URL.revokeObjectURL(url);
});

// 导入配置与会话
document.getElementById("importConfigBtn").addEventListener("click", () => {
  document.getElementById("importConfig").click();
});

document.getElementById("importConfig").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const text = await file.text();
  try {
    const data = JSON.parse(text);

    if (data.config) {
      await chrome.storage.sync.set(data.config);
    }
    if (data.sessions) {
      await chrome.storage.local.set({ sessions: data.sessions });
    }

    alert("✅ 配置与会话已导入成功！");
    await loadOptions(); // 刷新 UI
  } catch (err) {
    alert("❌ 导入失败：文件格式不正确");
    console.error(err);
  }
});
