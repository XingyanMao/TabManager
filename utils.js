// ===========================================
//          utils.js (New File)
// ===========================================

/**
 * 转义用于 RegExp 的字符串
 * @param {string} str 
 * @returns {string}
 */
export function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  
  /**
   * 检查 URL 是否匹配规则
   * @param {string} url 
   * @param {string} rule 
   * @returns {boolean}
   */
  export function matchRule(url, rule) {
    if (!rule || !url) return false;
    try {
      if (rule.startsWith("/") && rule.endsWith("/")) {
        const regex = new RegExp(rule.slice(1, -1));
        return regex.test(url);
      }
      if (rule.includes("*")) {
        const regexStr = "^" + rule.split("*").map(s => escapeRegex(s)).join(".*") + "$";
        const regex = new RegExp(regexStr);
        return regex.test(url);
      }
      return url.includes(rule);
    } catch (e) {
      console.warn("规则错误:", rule, e);
      return false;
    }
  }
  
  /**
   * 过滤受保护的标签 (固定, 播放, 白名单)
   * @param {chrome.tabs.Tab[]} tabs 
   * @param {object} settings 
   * @returns {chrome.tabs.Tab[]}
   */
  export function filterProtected(tabs, settings) {
    return tabs.filter(tab => {
      if (settings.keepPinned && tab.pinned) return false;
      if (settings.keepAudible && tab.audible) return false;
      if (settings.whitelistDomains?.some(domain => tab.url.includes(domain))) return false;
      return true;
    });
  }
  
  /**
   * 获取用于去重的 Key
   * @param {chrome.tabs.Tab} tab 
   * @param {object} settings 
   * @returns {string | null}
   */
  export function getDuplicateKey(tab, settings) {
    if (!tab || !tab.url) return null;
    try {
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
    } catch (e) {
      return tab.url; // URL 格式错误时 (e.g. chrome://)
    }
  }
  
  /**
   * 防抖函数
   * @param {Function} fn 
   * @param {number} delay 
   * @returns {Function}
   */
  export function debounce(fn, delay) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), delay);
    };
  }