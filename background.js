// ===========================================
//          background.js (Streamlined)
// ===========================================

import { debounce } from './utils.js';

// ================= 角标更新 =================
async function updateBadge() {
  try {
    const tabs = await chrome.tabs.query({});
    chrome.action.setBadgeText({ text: String(tabs.length) });
    chrome.action.setBadgeBackgroundColor({ color: "#4CAF50" });
  } catch (e) {
    console.error("Failed to update badge:", e);
  }
}

const debouncedUpdateBadge = debounce(updateBadge, 500);

// ================= 快捷键 (侧边栏) =================
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-popup") {
    try {
      // 切换侧边栏的打开/关闭状态
      const currentWindow = await chrome.windows.getLastFocused();
      await chrome.sidePanel.open({ windowId: currentWindow.id });
    } catch (e) {
      console.error("Failed to open side panel:", e);
    }
  }
});

// ================= 事件监听 (用于角标) =================
chrome.tabs.onCreated.addListener(updateBadge);
chrome.tabs.onRemoved.addListener(updateBadge);
chrome.tabs.onUpdated.addListener(debouncedUpdateBadge);
chrome.tabs.onActivated.addListener(updateBadge);

// ================= 初始化 =================
chrome.runtime.onStartup.addListener(async () => {
  updateBadge();
});

chrome.runtime.onInstalled.addListener(async () => {
  updateBadge();
  
  // 告诉 Chrome 点击图标时自动打开/关闭侧边栏
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (e) {
    console.error("Failed to set panel behavior:", e);
  }
});