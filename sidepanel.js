// [Import] 确保 utils.js 包含这些导出
import { 
  escapeRegex, 
  matchRule, 
  filterProtected, 
  getDuplicateKey, 
  debounce 
} from './utils.js';

(function() {
  const DEFAULT_FAVICON = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='%23bdc1c6' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='4' fill='%23f1f3f4'/%3E%3C/svg%3E";

  class SidePanelApp {
    constructor() {
      // --- 核心状态与默认设置 ---
      this.settings = {
        confirmDangerousOps: true,
        enableUndo: true,
        enableFocusMode: true,
        keepPinned: true,
        keepAudible: true,
        whitelistDomains: [],
        duplicateMode: "url",
        enableSuperContextMenu: true,
        contextMenuSettings: {}, // 将在 loadSettings 中填充
        keepRecentCount: 5,
        inactiveThreshold: 30,
      };
      this.categories = { all: { name: "全部", rules: [] } };
      this.currentVisibleTabs = [];
      /** * @type {Map<number, chrome.tabs.Tab>} */
      this.allTabs = new Map();
      
      /** * @type {Map<string, Set<number>>} */
      this.categorizedTabs = new Map();
      
      /** * @type {Map<number, HTMLElement>} */
      this.tabDomMap = new Map();
      
      this.activeCategory = 'all';
      this.activeTabId = -1;
      this.currentFocusGroup = null;
      this.contextTargetTab = null; // 右键菜单的目标 Tab

      // --- DOM 引用 ---
      this.dom = {
        app: document.getElementById("app"),
        controls: document.getElementById("controls"),
        tabSearch: document.getElementById("tabSearch"),
        bulkActions: document.getElementById("bulkActions"),
        sortTabs: document.getElementById("sortTabs"),
        openOptions: document.getElementById("openOptions"),
        
        // History Controls (可能隐藏)
        historyControls: document.getElementById("historyControls"),
        historySearch: document.getElementById("historySearch"),
        
        suggestionContainer: document.getElementById("suggestionCardContainer"),
        tabBar: document.getElementById("tabBar"),
        tabList: document.getElementById("tabList"),
        sessionControls: document.getElementById("sessionControls"),
        sessionHeader: document.getElementById("sessionHeader"),
        sessionList: document.getElementById("sessionList"),
        saveSessionBtn: document.getElementById("saveSession"),
        
        contextMenu: document.getElementById("contextMenu"),
        modalBackdrop: document.getElementById("modalBackdrop"),
        addRuleModal: document.getElementById("addRuleModal"),
        // Rule Modal Elements
        ruleDomainEl: document.getElementById("ruleDomain"),
        ruleCategoryList: document.getElementById("ruleCategoryList"),
        ruleSaveBtn: document.getElementById("ruleSave"),
        ruleCancelBtn: document.getElementById("ruleCancel"),
      };
    }

    async init() {
      try {
        await this.loadSettings();
        await this.loadInitialTabs();
        this.bindEvents();
        this.bindTabListeners();
        
        this.renderAll();
        
        // 初始高亮
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab) {
          this.handleTabActivated({ tabId: activeTab.id });
        }
        
      } catch (e) {
        console.error("App Init Error:", e);
        if(this.dom.tabList) {
            this.dom.tabList.innerHTML = "<div style='padding:20px;text-align:center;color:#999'>应用初始化失败，请刷新重试。</div>";
        }
      }
    }

    // ================= 状态管理 =================

    async loadSettings() {
      const savedSettings = await chrome.storage.local.get(Object.keys(this.settings));
      this.settings = { ...this.settings, ...savedSettings };
      
      const { categories } = await chrome.storage.local.get("categories");
      this.categories = categories || { all: { name: "全部", rules: [] } };
      
      chrome.storage.onChanged.addListener((changes) => {
        let needsRender = false;
        if (changes.categories) {
          this.categories = changes.categories.newValue;
          this.updateCategorizedTabs();
          needsRender = true;
        }
        
        // [FIX] 2. 关键修复：如果右键菜单开关变化，也必须重绘，否则事件无法绑定
        if (changes.enableSuperContextMenu) {
          needsRender = true;
        }

        // 3. 同步其他设置
        for (const key in changes) {
            if (key in this.settings) {
                this.settings[key] = changes[key].newValue;
            }
        }
        
        // 4. 执行重绘
        if (needsRender) this.renderAll();
      });
    }

    async loadInitialTabs() {
      const allTabs = await chrome.tabs.query({});
      this.allTabs.clear();
      for (const tab of allTabs) {
        this.allTabs.set(tab.id, tab);
      }
      this.updateCategorizedTabs();
    }

    // ================= 事件绑定 =================

    bindEvents() {
      this.dom.openOptions.onclick = () => chrome.runtime.openOptionsPage();
      
      // 搜索防抖
      this.dom.tabSearch.addEventListener("input", debounce(() => this.renderTabList(), 200));
      if(this.dom.historySearch) {
          this.dom.historySearch.addEventListener("input", debounce(() => this.renderHistoryView(), 300));
      }

      // 批量操作监听
      this.dom.bulkActions.addEventListener("change", async (e) => {
        const action = e.target.value;
        if (!action) return;
        await this.handleBulkAction(action);
        e.target.value = ""; // 重置下拉框
        this.renderAll(); 
      });

      this.dom.sortTabs.addEventListener("change", () => this.renderTabList());
      
      // 会话折叠
      this.dom.sessionHeader.onclick = () => {
        this.dom.sessionControls.classList.toggle("is-open");
      };
      
      this.dom.saveSessionBtn.onclick = (e) => {
        e.stopPropagation();
        this.saveSession();
      };
      
      // 模态框关闭
      if (this.dom.ruleCancelBtn) this.dom.ruleCancelBtn.onclick = () => this.closeAddRuleModal();
      if (this.dom.modalBackdrop) {
          this.dom.modalBackdrop.onclick = (e) => {
             if (e.target === this.dom.modalBackdrop) this.closeAddRuleModal();
          }
      }
      
      // 全局点击关闭右键菜单
      window.addEventListener("click", () => this.closeContextMenu());
    }

    bindTabListeners() {
      chrome.tabs.onCreated.addListener(this.handleTabCreated.bind(this));
      chrome.tabs.onRemoved.addListener(this.handleTabRemoved.bind(this));
      chrome.tabs.onUpdated.addListener(this.handleTabUpdated.bind(this));
      chrome.tabs.onActivated.addListener(this.handleTabActivated.bind(this));
      chrome.tabs.onMoved.addListener(this.handleTabMoved.bind(this));
      chrome.tabs.onAttached.addListener((id) => chrome.tabs.get(id, t => this.handleTabCreated(t)));
      chrome.tabs.onDetached.addListener((id) => this.handleTabRemoved(id));
    }

    // ================= Tab 生命周期 =================

    handleTabCreated(tab) {
      this.allTabs.set(tab.id, tab);
      this.updateCategorizedTabs();
      if (this.activeCategory !== 'history') {
        this.renderTabList(); // 增量更新较难，直接重绘列表
        this.renderSuggestionCard();
      }
    }

    handleTabRemoved(tabId) {
      if (!this.allTabs.has(tabId)) return;
      this.allTabs.delete(tabId);
      this.updateCategorizedTabs(); // 重新分类以防计数错误
      
      const dom = this.tabDomMap.get(tabId);
      if (dom) { dom.remove(); this.tabDomMap.delete(tabId); }
      
      if (this.activeCategory !== 'history') {
          this.renderSuggestionCard();
      }
    }
    
    handleTabUpdated(tabId, changeInfo, tab) {
      if (!this.allTabs.has(tabId)) return this.handleTabCreated(tab);
      this.allTabs.set(tabId, tab);
      
      if (changeInfo.url) {
        this.updateCategorizedTabs();
        if (this.activeCategory !== 'history') this.renderTabList();
      } else if (changeInfo.title || changeInfo.favIconUrl) {
        // 局部 DOM 更新优化
        const item = document.getElementById(`tab-${tabId}`);
        if (item) {
            item.querySelector(".title").textContent = tab.title;
            item.querySelector(".favicon").src = this.getFaviconUrl(tab.favIconUrl, tab.url);
        }
      }
    }
    
    handleTabActivated(activeInfo) {
      if (this.activeTabId && this.activeTabId !== activeInfo.tabId) {
        const old = document.getElementById(`tab-${this.activeTabId}`);
        if (old) old.classList.remove('active');
      }
      const curr = document.getElementById(`tab-${activeInfo.tabId}`);
      if (curr) {
        curr.classList.add('active');
        curr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      this.activeTabId = activeInfo.tabId;
    }
    
    handleTabMoved() {
        if (this.dom.sortTabs.value === 'lastUsed') return; // 默认排序不受位置影响
        this.renderTabList();
    }

    // ================= 分类与排序 =================

    updateCategorizedTabs() {
      this.categorizedTabs.clear();
      for (const key of Object.keys(this.categories)) {
        this.categorizedTabs.set(key, new Set());
      }
      if (!this.categorizedTabs.has('all')) this.categorizedTabs.set('all', new Set());
      
      for (const tab of this.allTabs.values()) {
        const key = this.categorizeTab(tab);
        this.categorizedTabs.get(key)?.add(tab.id);
        this.categorizedTabs.get('all').add(tab.id);
      }
    }

    categorizeTab(tab) {
      for (const [key, cat] of Object.entries(this.categories)) {
        if (key === "all") continue;
        if (cat.rules.some(rule => matchRule(tab.url, rule))) {
          return key; 
        }
      }
      return "all"; 
    }

    sortTabs(tabs) {
      const mode = this.dom.sortTabs.value || "lastUsed";
      return tabs.sort((a, b) => {
        switch (mode) {
          case "domain":
             try { return new URL(a.url).hostname.localeCompare(new URL(b.url).hostname); } catch { return 0; }
          case "title":
             return (a.title || "").localeCompare(b.title || "");
          case "lastUsed":
          default:
             return (b.lastAccessed || 0) - (a.lastAccessed || 0);
        }
      });
    }

    // ================= 渲染逻辑 =================

    renderAll() {
      this.renderCategoryTabs();
      this.renderSessionList();
      
      if (this.activeCategory === 'history') {
        this.renderHistoryView();
      } else {
        this.toggleViewMode('tabs');
        this.renderTabList();
        this.renderSuggestionCard();
      }
    }
    
    toggleViewMode(mode) {
        const isHistory = mode === 'history';
        this.dom.controls.style.display = isHistory ? 'none' : 'flex';
        this.dom.suggestionContainer.style.display = isHistory ? 'none' : 'block';
        this.dom.sessionControls.style.display = isHistory ? 'none' : 'block';
        if (this.dom.historyControls) {
            this.dom.historyControls.style.display = isHistory ? 'flex' : 'none';
        }
    }
    
    renderCategoryTabs() {
      this.dom.tabBar.innerHTML = ""; 
      
      // 历史按钮
      const historyBtn = document.createElement("button");
      historyBtn.textContent = "历史";
      historyBtn.className = this.activeCategory === "history" ? "active" : "";
      historyBtn.onclick = () => {
        this.activeCategory = "history";
        this.renderHistoryView();
        // 退出专注模式
        if(this.settings.enableFocusMode) this.setFocusMode('all');
        this.updateTabBarState();
      };
      this.dom.tabBar.appendChild(historyBtn);
      
      // 分类按钮
      Object.entries(this.categories).forEach(([key, cat]) => {
        const count = this.categorizedTabs.get(key)?.size || 0;
        const btn = document.createElement("button");
        btn.textContent = `${cat.name} (${count})`;
        btn.className = this.activeCategory === key ? "active" : "";
        btn.onclick = () => {
          this.activeCategory = key;
          this.renderAll();
          if (this.settings.enableFocusMode) {
            this.setFocusMode(key);
          }
        };
        this.dom.tabBar.appendChild(btn);
      });
    }
    
    updateTabBarState() {
        Array.from(this.dom.tabBar.children).forEach(btn => {
            // 简单的文字匹配或者添加 dataset 属性来匹配会更严谨
            const isHistory = btn.textContent === "历史";
            if(this.activeCategory === 'history') {
                btn.classList.toggle('active', isHistory);
            } else {
                // 这里为了简化，重新渲染是更安全的选择，上面 renderCategoryTabs 已经处理了 active 类
            }
        });
    }

    renderTabList() {
      this.dom.tabList.innerHTML = ""; 
      this.tabDomMap.clear(); 
      this.currentVisibleTabs = [];
      const tabIdSet = this.categorizedTabs.get(this.activeCategory);
      if (!tabIdSet || tabIdSet.size === 0) {
        this.dom.tabList.innerHTML = "<div class='empty-state'>此情境下没有标签</div>";
        return;
      }
      
      let tabs = [];
      tabIdSet.forEach(id => {
          const t = this.allTabs.get(id);
          if (t) tabs.push(t);
      });
      
      // 过滤
      const query = this.dom.tabSearch.value.toLowerCase().trim();
      if (query) {
        tabs = tabs.filter(tab => 
          (tab.title && tab.title.toLowerCase().includes(query)) ||
          (tab.url && tab.url.toLowerCase().includes(query))
        );
      }
      this.currentVisibleTabs = tabs;

      if (tabs.length === 0) {
         this.dom.tabList.innerHTML = "<div class='empty-state'>无匹配标签</div>";
         return;
      }
      
      tabs = this.sortTabs(tabs);
      
      const fragment = document.createDocumentFragment();
      for (const tab of tabs) {
        const el = this.renderOrUpdateTab(tab);
        fragment.appendChild(el); 
      }
      this.dom.tabList.appendChild(fragment);
    }

// [修复] sidepanel.js - renderOrUpdateTab (修复 insertBefore 报错)
    renderOrUpdateTab(tab) {
      const item = document.createElement("div");
      item.id = `tab-${tab.id}`;
      
      // 检查保护状态
      const isProtected = (
            (this.settings.keepPinned && tab.pinned) ||
            (this.settings.keepAudible && tab.audible) ||
            (this.settings.whitelistDomains?.some(d => tab.url.includes(d)))
      );

      item.className = `tab-item ${tab.id === this.activeTabId ? 'active' : ''} ${isProtected ? 'protected-tab' : ''}`;
      if (isProtected) item.title = "此标签受保护，批量关闭时会跳过"; 
      
      // 绑定右键菜单
      if (this.settings.enableSuperContextMenu) {
        item.oncontextmenu = (e) => {
          e.preventDefault(); 
          e.stopPropagation();
          this.contextTargetTab = tab;
          this.showContextMenu(e.clientX, e.clientY);
        };
      }
      
      // --- 1. 创建所有子元素 ---
      
      // Favicon
      const img = document.createElement("img");
      img.className = "favicon";
      img.src = this.getFaviconUrl(tab.favIconUrl, tab.url);
      
      // 标题
      const text = document.createElement("span");
      text.className = "title";
      text.textContent = tab.title || tab.url;
      text.title = tab.title; 
      
      // 关闭按钮
      const closeBtn = document.createElement("button");
      closeBtn.className = "close-btn";
      closeBtn.innerHTML = "✕";
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        chrome.tabs.remove(tab.id); 
      };

      // --- 2. 按顺序添加到父容器 (避免 insertBefore 报错) ---
      
      // 顺序：图标 -> [固定针] -> 标题 -> 关闭按钮
      item.appendChild(img);

      if (tab.pinned) {
          const pin = document.createElement("span");
          pin.textContent = "📌";
          pin.style.fontSize = "12px";
          pin.style.marginRight = "4px";
          // 直接 append，因为此时 img 已经在前面，text 还没加，位置刚好在中间
          item.appendChild(pin); 
      }

      item.appendChild(text);
      item.appendChild(closeBtn);
      
      // --- 3. 绑定点击事件 ---
      item.onclick = (e) => {
        if (e.metaKey || e.ctrlKey) {
            chrome.tabs.create({ url: tab.url, active: false });
        } else {
            chrome.tabs.update(tab.id, { active: true });
            chrome.windows.update(tab.windowId, { focused: true });
        }
      };
      
      this.tabDomMap.set(tab.id, item);
      return item;
    }

    // ================= [FIXED] 批量操作逻辑 =================

    async handleBulkAction(action) {
      // 1. 确定操作源：使用 currentVisibleTabs (如果搜索框有值) 或 当前分类所有 tabs
      let sourceTabs = [];
      if (this.dom.tabSearch.value.trim()) {
          sourceTabs = [...this.currentVisibleTabs];
      } else {
          const tabIdSet = this.categorizedTabs.get(this.activeCategory || 'all');
          if(tabIdSet) sourceTabs = Array.from(tabIdSet).map(id => this.allTabs.get(id)).filter(Boolean);
      }

      if (!sourceTabs.length) return;

      // 2. 危险操作确认
      if (this.settings.confirmDangerousOps && ["closeAll", "closeOthers", "closeOtherWindows"].includes(action)) {
        if (!confirm("确定要执行此操作吗？")) return;
      }
      
      // 3. [CRITICAL] 应用保护过滤器 (过滤掉固定、播放声音等标签)
      // 注意：closeUnpinned 等特定操作可能需要特定逻辑，但在通用层过滤更安全
      let tabsToProcess = filterProtected(sourceTabs, this.settings);
      
      // 特殊情况处理：如果是 "关闭未固定"，由于 filterProtected 可能已经保护了 pinned，
      // 这里主要依赖 filterProtected 的结果，但为了逻辑严谨，下面 switch 里会有微调。
      
      if (sourceTabs.length > 0 && tabsToProcess.length === 0) {
            this.showToast("操作已取消：所有目标标签均受保护");
            return;
      }

      // 4. 执行具体操作
      switch (action) {
        case "closeAll":
          await this.removeAndRefresh(tabsToProcess, action);
          break;
        
        case "closeOthers": {
          const current = tabsToProcess.find(t => t.active);
          if (current) {
            const others = tabsToProcess.filter(t => t.id !== current.id);
            await this.removeAndRefresh(others, action);
          }
          break;
        }
        
        case "closeDuplicates": {
          const seen = new Set();
          const dupes = [];
          for (const tab of tabsToProcess) {
            const key = getDuplicateKey(tab, this.settings);
            if (seen.has(key)) dupes.push(tab);
            else seen.add(key);
          }
          await this.removeAndRefresh(dupes, action);
          break;
        }
        
        case "closeInactive": {
          const threshold = this.settings.inactiveThreshold || 30;
          const cutoff = Date.now() - threshold * 60 * 1000;
          const inactiveTabs = tabsToProcess.filter(t => (t.lastAccessed || 0) < cutoff);
          await this.removeAndRefresh(inactiveTabs, action);
          break;
        }
        
        case "closeByDomain": {
          const current = tabsToProcess.find(t => t.active);
          if (current) {
            const domain = new URL(current.url).hostname;
            const toRemove = tabsToProcess.filter(t => new URL(t.url).hostname === domain && t.id !== current.id);
            await this.removeAndRefresh(toRemove, action);
          }
          break;
        }
        
        case "keepOnlyDomain": {
          const current = tabsToProcess.find(t => t.active);
          if (current) {
            const domain = new URL(current.url).hostname;
            const toRemove = tabsToProcess.filter(t => new URL(t.url).hostname !== domain);
            await this.removeAndRefresh(toRemove, action);
          }
          break;
        }
        
        case "closeByKeyword": {
          const keyword = prompt("请输入要关闭的关键词（匹配标题或 URL）：");
          if (keyword && keyword.trim()) {
            const lowerKey = keyword.toLowerCase();
            const toRemove = tabsToProcess.filter(
              t =>
                (t.title && t.title.toLowerCase().includes(lowerKey)) ||
                (t.url && t.url.toLowerCase().includes(lowerKey))
            );
            await this.removeAndRefresh(toRemove, action);
          }
          break;
        }
        
        case "closeUnpinned": {
          // 针对此操作，即便 keepPinned 为 true，用户意图也是关闭未固定的
          // tabsToProcess 已经是经过 filterProtected 的（即非白名单、非播放中）
          // 我们只需确保只关闭 !pinned 即可
          const toRemove = tabsToProcess.filter(t => !t.pinned);
          await this.removeAndRefresh(toRemove, action);
          break;
        }
        
        case "closeOtherWindows": {
          // 这个操作比较特殊，通常不作用于当前列表，而是全局
          const currentWin = await chrome.windows.getCurrent();
          const allWinTabs = await chrome.tabs.query({});
          // 重新过滤保护
          const candidates = allWinTabs.filter(t => t.windowId !== currentWin.id);
          const protectedSafe = filterProtected(candidates, this.settings);
          await this.removeAndRefresh(protectedSafe, action); 
          break;
        }
        
        default:
          console.warn("Unknown action:", action);
      }
    }

    // [新增] 提取出的移除并反馈逻辑
    async removeAndRefresh(tabsToRemove, actionType) {
        if (!tabsToRemove || tabsToRemove.length === 0) {
            this.showToast("没有符合条件的标签需要关闭");
            return;
        }
        
        const ids = tabsToRemove.map(t => t.id);
        try {
            await chrome.tabs.remove(ids);
            
            // 保存快照以便撤销
            if (this.settings.enableUndo) {
                await this.saveActionSnapshot(tabsToRemove, actionType);
                this.showToast(
                    `已关闭 ${tabsToRemove.length} 个标签`, 
                    "撤销", 
                    () => this.performUndo()
                );
            } else {
                this.showToast(`已关闭 ${tabsToRemove.length} 个标签`);
            }
        } catch (e) {
            console.error("批量关闭失败:", e);
            this.showToast("部分标签关闭失败");
        }
    }

    // [修复] 移到类方法层级的撤销逻辑
    async performUndo() {
        const { actionSnapshots } = await chrome.storage.local.get("actionSnapshots");
        if (!actionSnapshots || actionSnapshots.length === 0) {
            this.showToast("无可撤销的历史");
            return;
        }

        const lastSnap = actionSnapshots[0]; // 获取最近一个
        // 从存储中移除它，避免重复撤销
        await chrome.storage.local.set({ actionSnapshots: actionSnapshots.slice(1) });

        let restoredCount = 0;
        for (const tabInfo of lastSnap.tabs) {
            try {
                await chrome.tabs.create({
                    url: tabInfo.url,
                    active: false // 后台恢复
                });
                restoredCount++;
            } catch (e) { console.error(e); }
        }
        this.showToast(`已恢复 ${restoredCount} 个标签`);
    }

    // ================= [FIXED] 超级右键菜单逻辑 =================
    showContextMenu(x, y) {
      if (!this.dom.contextMenu) return;
      
      // 构建菜单内容
      this.buildContextMenu(); 
      
      // 视口边界检测，防止菜单超出屏幕
      const menu = this.dom.contextMenu;
      menu.classList.add("visible");
      const rect = menu.getBoundingClientRect();
      
      // [修正] 统一变量名为 winWidth 和 winHeight
      const winWidth = window.innerWidth;
      const winHeight = window.innerHeight;
      
      let finalX = x;
      // [修正] 这里使用 winWidth 而不是 winW
      if (x + rect.width > winWidth) finalX = winWidth - rect.width - 10;
      
      // 防止底部溢出
      let finalY = y;
      // [修正] 这里使用 winHeight 而不是 winH
      if (y + rect.height > winHeight) finalY = y - rect.height; // 向上弹
      
      menu.style.left = `${finalX}px`;
      menu.style.top = `${finalY}px`;
      
      // 显示动画
      requestAnimationFrame(() => {
          menu.classList.add("visible");
      });
    }
    
    closeContextMenu() {
      if (this.dom.contextMenu) {
        this.dom.contextMenu.classList.remove("visible");
        this.contextTargetTab = null;
      }
    }
    
    // ================= [FIXED] 修复后的右键菜单构建逻辑 =================
    buildContextMenu() {
      if (!this.contextTargetTab || !this.dom.contextMenu) return;
      const tab = this.contextTargetTab;
      const menuConfig = this.settings.contextMenuSettings || {};
      let domain = "N/A";
      try { domain = new URL(tab.url).hostname; } catch (e) {}
      
      this.dom.contextMenu.innerHTML = "";
      
      const addItem = (label, action, options = {}) => {
        const item = document.createElement("div");
        item.textContent = label;
        if (options.disabled) {
          item.className = "disabled";
        } else {
          item.onclick = async (e) => { // [Fix] 设为 async 以支持异步操作
            e.stopPropagation();
            this.closeContextMenu();
            await action(tab); // 等待操作完成
          };
        }
        this.dom.contextMenu.appendChild(item);
      };
      
      const addSeparator = () => {
        if (this.dom.contextMenu.children.length === 0) return;
        const lastChild = this.dom.contextMenu.lastElementChild;
        if (lastChild && !lastChild.classList.contains('separator')) {
            const item = document.createElement("div");
            item.className = "separator";
            this.dom.contextMenu.appendChild(item);
        }
      };
      
      // --- 基础菜单项 ---
      if (menuConfig.showReload) addItem(`刷新页面`, (t) => chrome.tabs.reload(t.id));
      if (menuConfig.showPin) addItem(tab.pinned ? "取消固定" : "固定标签", (t) => chrome.tabs.update(t.id, { pinned: !t.pinned }));
      if (menuConfig.showMute) addItem(tab.mutedInfo?.muted ? "取消静音" : "静音标签", (t) => chrome.tabs.update(t.id, { muted: !t.mutedInfo?.muted }));
      
      // --- 复制类 ---
      if (menuConfig.showCopyTitle || menuConfig.showCopyUrl || menuConfig.showCopyMarkdown) {
        addSeparator();
        if (menuConfig.showCopyTitle) addItem("复制标题", (t) => navigator.clipboard.writeText(t.title));
        if (menuConfig.showCopyUrl) addItem("复制链接", (t) => navigator.clipboard.writeText(t.url));
        if (menuConfig.showCopyMarkdown) addItem("复制为 Markdown", (t) => navigator.clipboard.writeText(`[${t.title}](${t.url})`));
      }
      
      // --- 移动类 ---
      if (menuConfig.showMoveNewWindow || menuConfig.showMoveNewGroup) {
        addSeparator();
        if (menuConfig.showMoveNewWindow) addItem("移动到新窗口", (t) => chrome.windows.create({ tabId: t.id }));
        if (menuConfig.showMoveNewGroup) addItem("移动到新分组", async (t) => {
          const groupId = await chrome.tabs.group({ tabIds: [t.id] });
          chrome.tabGroups.update(groupId, { title: "新分组" });
        });
      }
      
      // --- [重点修复] 管理类 ---
      if (menuConfig.showCloseDomain || menuConfig.showWhitelist || menuConfig.showCreateRule) {
        addSeparator();
        
        // 1. 关闭同类域名
        if (menuConfig.showCloseDomain) {
          addItem(`关闭所有来自 ${domain}`, (t) => {
            let domainToClose;
            try { domainToClose = new URL(t.url).hostname; } catch(e) { return this.showToast("无法解析当前域名"); }
            
            const tabsToClose = Array.from(this.allTabs.values()).filter(other => { 
                try { return new URL(other.url).hostname === domainToClose; } catch(e) { return false; } 
            });
            this.handleBulkActionClosure(tabsToClose, "closeByDomain"); 
          });
        }

        // 2. 添加到白名单 (修复：添加成功后立即刷新 UI)
        if (menuConfig.showWhitelist) {
          addItem(`将 ${domain} 加入白名单`, async (t) => {
            let d;
            try { d = new URL(t.url).hostname; } catch(e) { return this.showToast("无效的域名"); }

            let { whitelistDomains = [] } = await chrome.storage.local.get("whitelistDomains");
            if (!whitelistDomains.includes(d)) {
              whitelistDomains.push(d);
              await chrome.storage.local.set({ whitelistDomains });
              this.settings.whitelistDomains = whitelistDomains; 
              
              this.showToast(`✅ ${d} 已加入白名单`);
              this.renderTabList(); // [关键] 立即刷新列表以显示绿色保护条
            } else {
              this.showToast(`⚠️ ${d} 已经在白名单中了`);
            }
          });
        }

        // 3. 创建规则 (修复：依赖 CSS 显示模态框)
        if (menuConfig.showCreateRule) {
          addItem(`为此域名创建规则...`, (t) => {
              let d;
              try { d = new URL(t.url).hostname; } catch(e) { d = t.url; } // 降级处理
              this.showAddRuleModal(d);
          });
        }
      }
      
      if (this.dom.contextMenu.children.length === 0) {
        addItem("无可用操作", () => {}, { disabled: true });
      }
    }

    // [修复] 辅助：处理右键菜单触发的批量关闭 (使用 showToast 替代 alert)
    async handleBulkActionClosure(tabsToClose, actionType) {
        // 先过滤受保护的
        const protectedTabs = filterProtected(tabsToClose, this.settings);
        const ids = protectedTabs.map(t => t.id).filter(Boolean);
        
        if (ids.length === 0) {
          this.showToast("没有可关闭的标签（均受保护）");
          return;
        }
        
        // 使用原生 confirm，但在 SidePanel 中通常可行
        if (this.settings.confirmDangerousOps && !confirm(`确定要关闭 ${ids.length} 个标签吗？`)) {
            return;
        }
        
        try {
            await chrome.tabs.remove(ids); 
            if (this.settings.enableUndo) {
                await this.saveActionSnapshot(protectedTabs, actionType);
                this.showToast(`已关闭 ${ids.length} 个标签`, "撤销", () => this.performUndo());
            } else {
                this.showToast(`已关闭 ${ids.length} 个标签`);
            }
        } catch (e) {
            console.error(e);
            this.showToast("操作失败，部分标签可能已关闭");
        }
    }

    // ================= 辅助功能 =================
    showAddRuleModal(domain) {
      // [FIX] 改为检查 modalBackdrop，它是控制显示的关键
      if(!this.dom.modalBackdrop) {
          console.error("Missing modal elements");
          return;
      }
      
      this.dom.modalBackdrop.style.display = "flex";
      
      // 强制重绘一下 (有时候 display none -> flex 需要一点时间)
      requestAnimationFrame(() => {
         this.dom.modalBackdrop.style.opacity = "1";
      });

      if(this.dom.ruleDomainEl) this.dom.ruleDomainEl.textContent = domain;
      
      const list = this.dom.ruleCategoryList;
      if(list) {
          list.innerHTML = "";
          for (const [key, cat] of Object.entries(this.categories)) {
            if (key === "all") continue;
            const label = document.createElement("label");
            label.innerHTML = `<input type="radio" name="category" value="${key}"> ${cat.name}`;
            list.appendChild(label);
          }
      }
      
      if(this.dom.ruleSaveBtn) {
          // 解绑旧事件 (防止多次绑定) 并绑定新事件
          const newBtn = this.dom.ruleSaveBtn.cloneNode(true);
          this.dom.ruleSaveBtn.parentNode.replaceChild(newBtn, this.dom.ruleSaveBtn);
          this.dom.ruleSaveBtn = newBtn;
          
          this.dom.ruleSaveBtn.onclick = () => {
              const selected = list.querySelector("input[name='category']:checked");
              if (!selected) return alert("请选择一个分类"); // 这里可以用 alert，因为模态框在上面
              this.saveRuleFromModal(domain, selected.value);
          };
      }
    }
    
    closeAddRuleModal() {
        if(this.dom.modalBackdrop) this.dom.modalBackdrop.style.display = "none";
    }
    
    async saveRuleFromModal(domain, catKey) {
        const cats = JSON.parse(JSON.stringify(this.categories));
        if (cats[catKey] && !cats[catKey].rules.includes(domain)) {
            cats[catKey].rules.push(domain);
        }
        await chrome.storage.local.set({ categories: cats });
        this.closeAddRuleModal();
        this.showToast(`规则已添加至 ${cats[catKey].name}`);
    }
    
    async setFocusMode(categoryKey) {
      if (this.currentFocusGroup) {
        try {
          const group = await chrome.tabGroups.get(this.currentFocusGroup);
          const tabs = await chrome.tabs.query({ groupId: group.id });
          if (tabs.length > 0) await chrome.tabs.ungroup(tabs.map(t => t.id));
        } catch (e) {}
        this.currentFocusGroup = null;
      }

      if (categoryKey === "all" || categoryKey === "history" || !categoryKey) return;

      const focusSet = this.categorizedTabs.get(categoryKey);
      if (!focusSet) return;

      const allTabs = Array.from(this.allTabs.values());
      // 排除当前分类的
      const otherTabs = allTabs.filter(t => !focusSet.has(t.id));
      // 排除受保护的 (pinned, audible 等)
      const safeToHide = filterProtected(otherTabs, this.settings);
      const ids = safeToHide.map(t => t.id);

      if (ids.length === 0) return;

      try {
        const groupId = await chrome.tabs.group({ tabIds: ids });
        await chrome.tabGroups.update(groupId, { title: "Others (Focus)", collapsed: true });
        this.currentFocusGroup = groupId;
      } catch (e) { console.error(e); }
    }

    renderHistoryView() {
        this.toggleViewMode('history');
        this.dom.tabList.innerHTML = "";
        const query = this.dom.historySearch ? this.dom.historySearch.value : "";
        if (!query) {
             chrome.sessions.getRecentlyClosed({ maxResults: 20 }, (sessions) => {
                 if(!sessions.length) { this.dom.tabList.innerHTML = "<div class='empty-state'>无最近记录</div>"; return; }
                 const group = document.createElement('div');
                 group.className = 'history-group';
                 group.innerHTML = `<div class='history-group-title'>最近关闭</div>`;
                 sessions.forEach(sess => { if(sess.tab) group.appendChild(this.createHistoryItem(sess.tab, () => chrome.sessions.restore(sess.tab.sessionId))); });
                 this.dom.tabList.appendChild(group);
             });
        } else {
            chrome.history.search({ text: query, maxResults: 50 }, (items) => {
                if(!items.length) { this.dom.tabList.innerHTML = "<div class='empty-state'>无结果</div>"; return; }
                items.forEach(item => this.dom.tabList.appendChild(this.createHistoryItem(item, () => chrome.tabs.create({ url: item.url }))));
            });
        }
    }
    
    createHistoryItem(data, onClick) {
        const div = document.createElement('div'); div.className = 'history-item';
        const img = document.createElement('img'); img.className = 'favicon'; img.src = this.getFaviconUrl(data.favIconUrl, data.url);
        const title = document.createElement('div'); title.className = 'title'; title.textContent = data.title || data.url;
        div.append(img, title); div.onclick = onClick;
        return div;
    }

    // ... Session Management (上个版本已修复) ...
    async renderSessionList() { /* ...同上一个版本... */ 
      const container = this.dom.sessionList;
      if (!container) return;
      const { sessions = {} } = await chrome.storage.local.get("sessions");
      container.innerHTML = "";
      if (Object.keys(sessions).length === 0) return;
      const sorted = Object.entries(sessions).sort((a, b) => b[1].time - a[1].time);
      sorted.forEach(([name, sess]) => {
        const el = document.createElement("div");
        const info = document.createElement("div"); info.className = "session-info";
        const title = document.createElement("div"); title.className = "session-name"; title.textContent = name;
        const meta = document.createElement("div"); meta.className = "session-meta";
        meta.innerHTML = `<span>${sess.tabs.length} 标签</span><span class="meta-dot"></span><span>${new Date(sess.time).toLocaleDateString()}</span>`;
        info.append(title, meta);
        const delBtn = document.createElement("button"); delBtn.className = "delete-btn"; delBtn.innerHTML = "✕";
        delBtn.onclick = async (e) => {
          e.stopPropagation();
          if(confirm(`删除会话?`)) {
            const d = await chrome.storage.local.get("sessions"); delete d.sessions[name];
            await chrome.storage.local.set(d); this.renderSessionList();
          }
        };
        el.append(info, delBtn); el.onclick = () => this.restoreSession(sess);
        container.appendChild(el);
      });
    }
    async restoreSession(sess) { sess.tabs.forEach(t => chrome.tabs.create({ url: t.url, pinned: t.pinned })); this.showToast("会话已恢复"); }
    async saveSession() {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        if (!tabs.length) return;
        const name = prompt("会话名称：", `Session ${new Date().toLocaleDateString()}`);
        if (!name) return;
        const { sessions = {} } = await chrome.storage.local.get("sessions");
        sessions[name] = { tabs: tabs.map(t => ({ url: t.url, title: t.title, pinned: t.pinned })), time: Date.now() };
        await chrome.storage.local.set({ sessions });
        this.renderSessionList();
    }

    renderSuggestionCard() {
        const container = this.dom.suggestionContainer; container.innerHTML = "";
        const tabs = Array.from(this.allTabs.values());
        const dupes = getDuplicateKey ? tabs.filter((t, i, self) => self.findIndex(x => x.url === t.url) !== i) : [];
        if(dupes.length > 0) {
            const card = document.createElement("div"); card.className = "suggestion-card";
            card.innerHTML = `<span class="suggestion-text">${dupes.length} 个重复标签</span>`;
            const btn = document.createElement("button"); btn.textContent = "清理";
            btn.onclick = () => this.handleBulkAction('closeDuplicates');
            card.appendChild(btn); container.appendChild(card);
        }
    }

    getFaviconUrl(url, pageUrl) {
        // 1. 默认图标
        if (!pageUrl) return DEFAULT_FAVICON;
        
        // 2. 已经是有效图标 URL (如 data: 或 http)
        if (url && (url.startsWith("http") || url.startsWith("data:"))) return url;

        // 3. 忽略 chrome:// 等内部页面
        if (pageUrl.startsWith("chrome") || pageUrl.startsWith("edge")) return DEFAULT_FAVICON;

        // 4. 使用 Chrome 原生 Favicon API
        try {
            const u = new URL(pageUrl);
            // 构造 _favicon URL
            // size=32 适配高分屏，scaleFactor 根据需要调整
            return `_favicon/?pageUrl=${encodeURIComponent(u.origin)}&size=32`;
        } catch (e) {
            return DEFAULT_FAVICON;
        }
    }

    async saveActionSnapshot(tabsClosed, actionType) {
      if (!this.settings.enableUndo) return; 
      const snapshot = {
        id: `snap_${Date.now()}`, time: Date.now(), type: "snapshot", action: actionType,
        tabs: tabsClosed.map(t => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })),
      };
      let { actionSnapshots = [] } = await chrome.storage.local.get("actionSnapshots");
      actionSnapshots.unshift(snapshot); 
      if (actionSnapshots.length > 10) actionSnapshots = actionSnapshots.slice(0, 10);
      await chrome.storage.local.set({ actionSnapshots });
    }

    showToast(msg, actionText = null, actionCallback = null) {
      // 移除旧 toast
      const old = document.querySelector(".toast");
      if (old) old.remove();

      const t = document.createElement("div");
      t.className = "toast";
      
      const span = document.createElement("span");
      span.textContent = msg;
      t.appendChild(span);

      if (actionText && actionCallback) {
          const btn = document.createElement("button");
          btn.className = "toast-action";
          btn.textContent = actionText;
          btn.onclick = (e) => {
              e.stopPropagation();
              actionCallback();
              t.remove(); // 点击后关闭 toast
          };
          t.appendChild(btn);
      }

      document.body.appendChild(t);
      
      // 自动关闭
      setTimeout(() => {
          if (document.body.contains(t)) {
              t.style.opacity = "0";
              setTimeout(() => t.remove(), 300);
          }
      }, 4000); // 稍微延长一点时间给用户点击
    }

  } 

  document.addEventListener("DOMContentLoaded", () => { new SidePanelApp().init(); });
})();