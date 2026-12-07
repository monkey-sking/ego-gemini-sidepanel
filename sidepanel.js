const GEMINI_ORIGIN = 'https://gemini.google.com';
const STORAGE_KEY_ACCOUNT = 'activeAccountIndex';
const STORAGE_KEY_AUTO_LINK = 'autoLinkActiveTab';
const STORAGE_KEY_PROFILES = 'accountProfiles';
const STORAGE_KEY_PER_TAB_CHAT = 'perTabChatIsolation';
const STORAGE_KEY_KEEP_VISIBLE = 'keepVisibleOnTabSwitch';
const STORAGE_KEY_TAB_CHATS = 'tabChatMap';
const STORAGE_KEY_URL_CHATS = 'urlChatMap';
const STORAGE_KEY_LAST_CHAT = 'lastChatByAccount';
const MAX_STORED_CHAT_ENTRIES = 150;

const ACCOUNTS = {
  '1': { defaultTier: 'Ultra', defaultInitial: 'U', url: `${GEMINI_ORIGIN}/u/1/app` },
  '0': { defaultTier: 'Pro', defaultInitial: 'P', url: `${GEMINI_ORIGIN}/u/0/app` },
};

const QUICK_PROMPTS = {
  summarize: '请用中文提炼这份内容的核心要点、关键结论与值得注意的细节。',
  compare: '请综合对比这几份资料的核心异同、优缺点，并用清晰的对比表格总结结论。',
};

const frameHost = document.getElementById('frame-host');
const frameLoader = document.getElementById('frame-loader');
const tabPillWrap = document.getElementById('tab-pill-wrap');
const btnTabPill = document.getElementById('btn-tab-pill');
const tabFavicon = document.getElementById('tab-favicon');
const tabKindBadge = document.getElementById('tab-kind-badge');
const tabTitleEl = document.getElementById('tab-title');
const btnTabsMenu = document.getElementById('btn-tabs-menu');
const btnScreenshot = document.getElementById('btn-screenshot');
const btnAgentMode = document.getElementById('btn-agent-mode');
const btnPinTop = document.getElementById('btn-pin-top');
const btnRedock = document.getElementById('btn-redock');
const btnNewChat = document.getElementById('btn-new-chat');
const agentBar = document.getElementById('agent-bar');
const agentStatusText = document.getElementById('agent-status-text');
const chkAgentAutoRun = document.getElementById('chk-agent-autorun');
const btnAgentClose = document.getElementById('btn-agent-close');
const agentActionRow = document.getElementById('agent-action-row');
const agentActionBadge = document.getElementById('agent-action-badge');
const agentActionDesc = document.getElementById('agent-action-desc');
const btnAgentRun = document.getElementById('btn-agent-run');
const btnAgentSkip = document.getElementById('btn-agent-skip');
const btnAgentStop = document.getElementById('btn-agent-stop');
const btnAcc1 = document.getElementById('btn-acc-1');
const btnAcc0 = document.getElementById('btn-acc-0');
const popover = document.getElementById('context-popover');
const btnQuickSummarize = document.getElementById('btn-quick-summarize');
const btnQuickAttach = document.getElementById('btn-quick-attach');
const btnQuickFullshot = document.getElementById('btn-quick-fullshot');
const chkPerTabChat = document.getElementById('chk-per-tab-chat');
const btnResumeTabChat = document.getElementById('btn-resume-tab-chat');
const tabsListEl = document.getElementById('tabs-list');
const multiCountLabel = document.getElementById('multi-count-label');
const btnMultiAttach = document.getElementById('btn-multi-attach');
const btnMultiCompare = document.getElementById('btn-multi-compare');
const toastEl = document.getElementById('toast');

const frames = new Map();
const selectedTabIds = new Set();
let activeAccount = '1';
let autoLinkEnabled = true;
let agentModeEnabled = false;
let agentAutoRunSafe = false;
let agentTargetTabId = null;
let agentTargetOrigin = '';
let agentMetaMap = {};
let pendingAgentAction = null;
let agentAutoTimer = null;
let agentAutoStepCount = 0;
const MAX_AGENT_AUTO_STEPS = 8;
const RISKY_ACTION_RE =
  /支付|付款|下单|购买|结算|转账|删除|移除|清空|注销|退出|发布|发送|提交|确认|pay|checkout|purchase|buy|delete|remove|submit|publish|send|transfer|order|logout|sign\s*out/i;
const SENSITIVE_FIELD_RE = /password|passcode|otp|cvv|card|验证码|密码|卡号|银行卡/i;
let perTabChatEnabled = false;
let keepVisibleOnTabSwitch = true;
let currentTab = null;
let hostWindowId = null;
let accountProfiles = {};
let tabChatMap = {};
let urlChatMap = {};
let lastChatByAccount = {};
const currentFrameUrlByAccount = {};
const suppressChatSaveUntil = {};
let tabSwitchTimer = null;
let toastTimer = null;

function showToast(message, durationMs = 2300) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, durationMs);
}

function setPopoverOpen(open) {
  popover.hidden = !open;
  btnTabsMenu.setAttribute('aria-expanded', String(open));
  if (open) {
    renderResumeChatButton();
    loadWindowTabsIntoPopover();
  }
}

function getTabChatKey(tabId, accountIndex = activeAccount) {
  return `${tabId}:${accountIndex}`;
}

function normalizePageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return rawUrl.split('#')[0];
  }
}

function getUrlChatKey(url, accountIndex = activeAccount) {
  const norm = normalizePageUrl(url);
  return norm ? `${norm}::${accountIndex}` : '';
}

function trimMapEntries(map, maxEntries = MAX_STORED_CHAT_ENTRIES) {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    delete map[keys[i]];
  }
}

function getSavedChatForTab(tab, accountIndex = activeAccount) {
  if (!tab) return '';
  if (tab.id) {
    const byTab = tabChatMap[getTabChatKey(tab.id, accountIndex)];
    if (byTab) return byTab;
  }
  if (tab.url) {
    const byUrl = urlChatMap[getUrlChatKey(tab.url, accountIndex)];
    if (byUrl) return byUrl;
  }
  return '';
}

function persistChatMaps() {
  trimMapEntries(tabChatMap);
  trimMapEntries(urlChatMap);
  chrome.storage.local
    .set({
      [STORAGE_KEY_TAB_CHATS]: tabChatMap,
      [STORAGE_KEY_URL_CHATS]: urlChatMap,
      [STORAGE_KEY_LAST_CHAT]: lastChatByAccount,
    })
    .catch(() => {});
}

function saveChatForTab(tab, accountIndex, chatUrl) {
  if (!chatUrl) return;
  lastChatByAccount[accountIndex] = chatUrl;
  if (tab?.id && tab.readable) {
    const tk = getTabChatKey(tab.id, accountIndex);
    delete tabChatMap[tk];
    tabChatMap[tk] = chatUrl;
  }
  if (tab?.url && tab.readable) {
    const uk = getUrlChatKey(tab.url, accountIndex);
    if (uk) {
      delete urlChatMap[uk];
      urlChatMap[uk] = chatUrl;
    }
  }
  persistChatMaps();
}

function clearChatForTab(tab, accountIndex) {
  delete lastChatByAccount[accountIndex];
  if (tab?.id) {
    delete tabChatMap[getTabChatKey(tab.id, accountIndex)];
  }
  if (tab?.url) {
    const uk = getUrlChatKey(tab.url, accountIndex);
    if (uk) delete urlChatMap[uk];
  }
  persistChatMaps();
}

function getInitialUrlForAccount(accountIndex) {
  const savedForTab = getSavedChatForTab(currentTab, accountIndex);
  if (savedForTab) return savedForTab;
  if (!perTabChatEnabled && lastChatByAccount[accountIndex]) {
    return lastChatByAccount[accountIndex];
  }
  return ACCOUNTS[accountIndex].url;
}

function renderResumeChatButton() {
  if (!currentTab?.id) {
    btnResumeTabChat.hidden = true;
    return;
  }
  const savedUrl = getSavedChatForTab(currentTab, activeAccount);
  const curUrl = currentFrameUrlByAccount[activeAccount] || ACCOUNTS[activeAccount].url;
  btnResumeTabChat.hidden = !savedUrl || savedUrl === curUrl;
}

function navigateActiveFrameTo(url, toastMsg = null) {
  const iframe = getOrCreateFrame(activeAccount);
  const curUrl = currentFrameUrlByAccount[activeAccount] || iframe.src;
  if (curUrl === url) return;
  iframe.dataset.loaded = '0';
  setFrameLoaderVisible(true, '正在切换对话...');
  iframe.src = url;
  currentFrameUrlByAccount[activeAccount] = url;
  renderResumeChatButton();
  if (toastMsg) showToast(toastMsg, 1800);
}

function schedulePerTabChatSync(tab) {
  // Never interrupt an active Web Agent session or pending action by hard-reloading the iframe
  if (!perTabChatEnabled || agentModeEnabled || pendingAgentAction || !tab?.id || !tab.readable) {
    return;
  }
  clearTimeout(tabSwitchTimer);
  tabSwitchTimer = setTimeout(() => {
    if (agentModeEnabled || pendingAgentAction) return;
    const savedUrl = getSavedChatForTab(tab, activeAccount);
    const curUrl = currentFrameUrlByAccount[activeAccount] || ACCOUNTS[activeAccount].url;
    if (savedUrl && savedUrl !== curUrl) {
      navigateActiveFrameTo(savedUrl, '已切回本页上次对话');
    } else if (!savedUrl && curUrl !== ACCOUNTS[activeAccount].url) {
      navigateActiveFrameTo(ACCOUNTS[activeAccount].url);
    }
  }, 450);
}

function renderAccountButton(idx) {
  const btn = idx === '1' ? btnAcc1 : btnAcc0;
  const avatarEl = btn.querySelector('.acc-avatar');
  const tierEl = btn.querySelector('.acc-tier');
  const meta = ACCOUNTS[idx];
  const prof = accountProfiles[idx] || {};

  const tier = prof.tier || meta.defaultTier;
  tierEl.textContent = tier;

  if (prof.avatarUrl) {
    avatarEl.innerHTML = '';
    const img = document.createElement('img');
    img.src = prof.avatarUrl;
    img.alt = prof.name || tier;
    img.referrerPolicy = 'no-referrer';
    avatarEl.appendChild(img);
  } else {
    const initial = (prof.name || prof.email || meta.defaultInitial)
      .trim()
      .charAt(0)
      .toUpperCase();
    avatarEl.textContent = initial || meta.defaultInitial;
  }

  const labelParts = [prof.name, prof.email ? `(${prof.email})` : '', tier].filter(Boolean);
  btn.title = `切换到 ${labelParts.join(' ')}`;
}

function renderTabPill() {
  tabPillWrap.classList.toggle('active', autoLinkEnabled);

  if (!currentTab || !currentTab.readable) {
    tabPillWrap.classList.add('unreadable');
    tabFavicon.hidden = true;
    tabKindBadge.hidden = true;
    tabTitleEl.textContent = currentTab?.isGeminiSelf
      ? '当前页为 Gemini'
      : '当前页不支持读取';
    btnTabPill.title = '切换到普通网页、PDF 或视频标签页后会自动关联';
    return;
  }

  tabPillWrap.classList.remove('unreadable');

  if (currentTab.isPdf) {
    tabKindBadge.textContent = 'PDF';
    tabKindBadge.className = 'tab-kind-badge pdf';
    tabKindBadge.hidden = false;
    tabFavicon.hidden = true;
  } else if (currentTab.isVideo) {
    tabKindBadge.textContent = '视频';
    tabKindBadge.className = 'tab-kind-badge';
    tabKindBadge.hidden = false;
    tabFavicon.hidden = true;
  } else {
    tabKindBadge.hidden = true;
    if (currentTab.favIconUrl && /^https?:\/\//i.test(currentTab.favIconUrl)) {
      tabFavicon.src = currentTab.favIconUrl;
      tabFavicon.hidden = false;
    } else {
      tabFavicon.hidden = true;
    }
  }

  tabTitleEl.textContent = autoLinkEnabled
    ? currentTab.title
    : `已暂停 · ${currentTab.title}`;
  const kindHint = currentTab.isPdf
    ? 'PDF 原文件'
    : currentTab.isVideo
      ? '视频字幕 (.md)'
      : 'Markdown 网页正文 (.md)';
  btnTabPill.title = autoLinkEnabled
    ? `已自动关联「${currentTab.title}」：发送时自动附入${kindHint}（点击暂停）`
    : `已暂停自动关联「${currentTab.title}」（点击恢复）`;
}

function setFrameLoaderVisible(visible, text = '正在连接 Gemini...') {
  if (!frameLoader) return;
  const textEl = frameLoader.querySelector('.frame-loader-text');
  if (textEl && text) textEl.textContent = text;
  frameLoader.classList.toggle('hidden', !visible);
}

function markFrameReadyBySource(sourceWin) {
  for (const [idx, iframe] of frames.entries()) {
    if (iframe.contentWindow === sourceWin) {
      iframe.dataset.loaded = '1';
      if (idx === activeAccount) setFrameLoaderVisible(false);
      return iframe;
    }
  }
  return null;
}

function syncFlagsToWindow(targetWin) {
  if (!targetWin) return;
  try {
    targetWin.postMessage(
      { type: 'EGO_GEMINI_SET_AUTO_LINK', enabled: autoLinkEnabled },
      GEMINI_ORIGIN
    );
    targetWin.postMessage(
      { type: 'EGO_GEMINI_SET_AGENT_MODE', enabled: agentModeEnabled },
      GEMINI_ORIGIN
    );
  } catch {}
}

function syncAutoLinkToFrames() {
  for (const iframe of frames.values()) {
    if (iframe.dataset.loaded !== '1') continue;
    syncFlagsToWindow(iframe.contentWindow);
  }
}

function clearPendingAgentAction({ clearHighlight = true } = {}) {
  clearTimeout(agentAutoTimer);
  agentAutoTimer = null;
  pendingAgentAction = null;
  agentActionRow.hidden = true;
  agentBar.classList.remove('risky');
  if (clearHighlight && agentTargetTabId) {
    chrome.runtime
      .sendMessage({ type: 'AGENT_CLEAR_HIGHLIGHT', tabId: agentTargetTabId })
      .catch(() => {});
  }
}

function setAgentBarState(statusText, { busy = false, risky = false } = {}) {
  agentStatusText.textContent = statusText;
  agentBar.classList.toggle('busy', busy);
  agentBar.classList.toggle('risky', risky);
}

function setAgentMode(enabled, { notify = true } = {}) {
  agentModeEnabled = enabled === true;
  btnAgentMode.classList.toggle('active', agentModeEnabled);
  btnAgentMode.setAttribute('aria-pressed', String(agentModeEnabled));
  agentBar.hidden = !agentModeEnabled;
  if (!agentModeEnabled) {
    clearPendingAgentAction({ clearHighlight: true });
    agentTargetTabId = null;
    agentTargetOrigin = '';
    agentMetaMap = {};
    agentAutoStepCount = 0;
  } else {
    agentAutoStepCount = 0;
    setAgentBarState('网页操作已开启 · 发任务即可操控（选 4 Hydrogen/Neon 更快）');
  }
  syncAutoLinkToFrames();
  if (notify) {
    showToast(
      agentModeEnabled
        ? '已开启网页操作模式：在下方发任务即可操控当前页'
        : '已关闭网页操作模式',
      2000
    );
  }
}

function formatAgentActionLabel(action) {
  const kind = String(action?.action || '').toLowerCase();
  const meta = action?.id !== undefined ? agentMetaMap[action.id] : null;
  const elName = meta?.label ? `「${meta.label.slice(0, 22)}」` : action?.id ? `[${action.id}]` : '';
  if (kind === 'click') return `点击 [${action.id}] ${elName}`.trim();
  if (kind === 'type') {
    const snippet = String(action.text || '').slice(0, 20);
    return `输入 "${snippet}" → [${action.id}] ${elName}${action.pressEnter ? ' (回车)' : ''}`.trim();
  }
  if (kind === 'select') return `选择 [${action.id}] → ${action.value || ''}`.trim();
  if (kind === 'scroll') return `滚动页面 (${action.direction || 'down'})`;
  if (kind === 'press') return `按键 ${action.key || 'Enter'}${elName ? ` @ ${elName}` : ''}`;
  if (kind === 'navigate') return `跳转 ${String(action.url || '').slice(0, 38)}`;
  if (kind === 'wait') return `等待 ${action.ms || 1000}ms`;
  if (kind === 'done') return `完成：${action.summary || '任务已结束'}`;
  return kind;
}

function classifyActionRisk(action) {
  const kind = String(action?.action || '').toLowerCase();
  const meta = action?.id !== undefined ? agentMetaMap[action.id] : null;
  const combined = [meta?.label, meta?.name, meta?.type, action?.reason].filter(Boolean).join(' ');

  if (kind === 'type') {
    if (
      meta?.type === 'password' ||
      SENSITIVE_FIELD_RE.test(`${meta?.autocomplete || ''} ${meta?.name || ''} ${meta?.label || ''}`)
    ) {
      return { risky: true, reason: '敏感字段输入' };
    }
    if (action.pressEnter && RISKY_ACTION_RE.test(combined)) {
      return { risky: true, reason: '涉及提交/发送操作' };
    }
  }

  if (kind === 'click' || (kind === 'press' && String(action.key || '').toLowerCase() === 'enter')) {
    if (meta?.type === 'submit' || RISKY_ACTION_RE.test(combined)) {
      return { risky: true, reason: '可能触发提交/删除/支付' };
    }
  }

  if (kind === 'navigate') {
    try {
      const targetOrigin = new URL(action.url).origin;
      if (agentTargetOrigin && targetOrigin !== agentTargetOrigin) {
        return { risky: true, reason: '跨站点页面跳转' };
      }
    } catch {
      return { risky: true, reason: '跳转链接需确认' };
    }
  }

  return { risky: false, reason: '' };
}

async function handleProposedAgentAction(action) {
  if (!agentModeEnabled || !action) return;
  clearPendingAgentAction({ clearHighlight: true });

  if (action.action === 'done') {
    agentAutoStepCount = 0;
    const summary = action.summary || '任务已完成';
    setAgentBarState(`已完成：${summary}`);
    showToast(`网页操作完成：${summary}`, 3000);
    return;
  }

  const label = formatAgentActionLabel(action);
  const risk = classifyActionRisk(action);
  pendingAgentAction = { action, label, risk };

  if (action.id !== undefined && agentTargetTabId) {
    const caption = `${risk.risky ? '⚠️ 需确认：' : '即将执行：'}${label}`;
    chrome.runtime
      .sendMessage({
        type: 'AGENT_HIGHLIGHT_ELEMENT',
        tabId: agentTargetTabId,
        elementId: action.id,
        caption,
        risky: risk.risky,
      })
      .catch(() => {});
  }

  agentActionBadge.textContent = risk.risky ? '⚠️ 需确认' : '下一步';
  agentActionDesc.textContent = action.reason ? `${label} · ${action.reason}` : label;
  agentActionDesc.title = agentActionDesc.textContent;
  btnAgentRun.textContent = risk.risky ? '确认执行' : '执行';
  agentActionRow.hidden = false;

  if (risk.risky) {
    agentAutoStepCount = 0;
    setAgentBarState(`高风险动作已暂停（${risk.reason}）`, { risky: true });
    return;
  }

  if (agentAutoRunSafe && agentAutoStepCount < MAX_AGENT_AUTO_STEPS) {
    setAgentBarState(`即将自动执行（${agentAutoStepCount + 1}/${MAX_AGENT_AUTO_STEPS}）…`, {
      busy: true,
    });
    agentAutoTimer = setTimeout(() => {
      agentAutoStepCount++;
      executePendingAgentAction();
    }, 750);
  } else {
    setAgentBarState('等待确认执行（高亮位置见左侧网页）');
  }
}

async function executePendingAgentAction() {
  const current = pendingAgentAction;
  if (!current || !agentModeEnabled) return;
  clearPendingAgentAction({ clearHighlight: false });
  setAgentBarState(`正在执行：${current.label}...`, { busy: true });

  try {
    const execRes = await chrome.runtime.sendMessage({
      type: 'AGENT_EXECUTE_ACTION',
      tabId: agentTargetTabId,
      action: current.action,
    });
    if (!execRes?.ok) {
      const errMsg = execRes?.error || '页面动作执行失败';
      setAgentBarState(`执行失败（${errMsg}），正在重新读取页面让 Gemini 调整方案...`, {
        busy: true,
      });
      const retrySnap = await chrome.runtime
        .sendMessage({ type: 'AGENT_SNAPSHOT_TAB', tabId: agentTargetTabId, windowId: hostWindowId })
        .catch(() => null);
      const iframe = getOrCreateFrame(activeAccount);
      if (retrySnap?.ok && iframe?.contentWindow) {
        agentTargetTabId = retrySnap.tabId;
        agentMetaMap = retrySnap.metaMap || {};
        iframe.contentWindow.postMessage(
          {
            type: 'EGO_GEMINI_AGENT_SEND_OBSERVATION',
            payload: retrySnap.payload,
            prompt: `上一步动作执行失败（原因：${errMsg}）。页面元素编号可能已更新，请根据下方最新页面元素重新输出下一步单个 JSON 指令块。`,
          },
          GEMINI_ORIGIN
        );
      } else {
        setAgentBarState(`执行失败：${errMsg}`);
        showToast(errMsg, 2600);
      }
      return;
    }

    agentTargetTabId = execRes.tabId || agentTargetTabId;
    if (execRes.url) {
      try {
        agentTargetOrigin = new URL(execRes.url).origin;
      } catch {}
    }

    // Re-snapshot updated webpage and send observation back to Gemini
    setAgentBarState('动作已执行，正在读取最新页面并回传 Gemini...', { busy: true });
    const snapRes = await chrome.runtime.sendMessage({
      type: 'AGENT_SNAPSHOT_TAB',
      tabId: agentTargetTabId,
    });
    if (!snapRes?.ok) {
      setAgentBarState(`已完成动作，但读取新页面失败：${snapRes?.error || ''}`);
      return;
    }

    agentTargetTabId = snapRes.tabId;
    agentMetaMap = snapRes.metaMap || {};
    try {
      agentTargetOrigin = new URL(snapRes.url).origin;
    } catch {}

    const iframe = getOrCreateFrame(activeAccount);
    if (!iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      {
        type: 'EGO_GEMINI_AGENT_SEND_OBSERVATION',
        payload: snapRes.payload,
        prompt: `本地已执行上一步：${execRes.summary}（当前网址：${snapRes.url}）。请根据下方最新页面元素输出下一步 JSON 指令块；若目标已完成请输出 done。`,
      },
      GEMINI_ORIGIN
    );
  } catch (err) {
    setAgentBarState(`执行异常：${err?.message || '未知错误'}`);
  }
}

function getOrCreateFrame(accountIndex) {
  if (frames.has(accountIndex)) {
    return frames.get(accountIndex);
  }
  const iframe = document.createElement('iframe');
  iframe.className = 'gemini-frame';
  iframe.allow = 'clipboard-read; clipboard-write; microphone';
  const initialUrl = getInitialUrlForAccount(accountIndex);
  iframe.dataset.loaded = '0';
  iframe.src = initialUrl;
  currentFrameUrlByAccount[accountIndex] = initialUrl;
  iframe.addEventListener('load', () => {
    iframe.dataset.loaded = '1';
    if (activeAccount === accountIndex) setFrameLoaderVisible(false);
    syncAutoLinkToFrames();
    try {
      iframe.contentWindow?.postMessage({ type: 'EGO_GEMINI_PING_ACCOUNT' }, GEMINI_ORIGIN);
    } catch {}
  });
  frameHost.appendChild(iframe);
  frames.set(accountIndex, iframe);
  return iframe;
}

function setActiveAccount(accountIndex, persist = true) {
  if (!ACCOUNTS[accountIndex]) accountIndex = '1';
  activeAccount = accountIndex;

  for (const [idx, el] of frames.entries()) {
    el.classList.toggle('active', idx === accountIndex);
  }
  const activeFrame = getOrCreateFrame(accountIndex);
  activeFrame.classList.add('active');
  setFrameLoaderVisible(activeFrame.dataset.loaded !== '1');

  btnAcc1.classList.toggle('active', accountIndex === '1');
  btnAcc1.setAttribute('aria-selected', String(accountIndex === '1'));
  btnAcc0.classList.toggle('active', accountIndex === '0');
  btnAcc0.setAttribute('aria-selected', String(accountIndex === '0'));

  syncAutoLinkToFrames();

  if (persist) {
    chrome.storage.local.set({ [STORAGE_KEY_ACCOUNT]: accountIndex }).catch(() => {});
  }
}

function sendContextToActiveFrame(payload, { mode = 'file', autoSendPrompt = null } = {}) {
  const iframe = getOrCreateFrame(activeAccount);
  if (!iframe.contentWindow) {
    showToast('Gemini 正在加载，请稍等片刻');
    return;
  }
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  iframe.contentWindow.postMessage(
    { type: 'EGO_GEMINI_INJECT', requestId, mode, autoSendPrompt, payload },
    GEMINI_ORIGIN
  );
}

function cropDataUrlToBase64(dataUrl, rect, dpr = 1) {
  return new Promise((resolve, reject) => {
    if (!rect) {
      const idx = dataUrl.indexOf(',');
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const sx = Math.max(0, Math.round(rect.x * dpr));
      const sy = Math.max(0, Math.round(rect.y * dpr));
      const sw = Math.min(img.width - sx, Math.max(1, Math.round(rect.width * dpr)));
      const sh = Math.min(img.height - sy, Math.max(1, Math.round(rect.height * dpr)));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const outUrl = canvas.toDataURL('image/png');
      const idx = outUrl.indexOf(',');
      resolve(idx >= 0 ? outUrl.slice(idx + 1) : outUrl);
    };
    img.onerror = () => reject(new Error('截图裁剪失败'));
    img.src = dataUrl;
  });
}

async function handleScreenshotReady(msg) {
  try {
    const rects = Array.isArray(msg.rects) && msg.rects.length > 0
      ? msg.rects
      : msg.rect
        ? [msg.rect]
        : null;
    const count = rects ? rects.length : 1;
    showToast(count > 1 ? `正在上传 ${count} 张框选截图...` : '正在上传截图...', 2200);

    const stem =
      (msg.title || 'screenshot')
        .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
        .trim()
        .slice(0, 32) || 'screenshot';

    if (rects && rects.length > 1) {
      const files = [];
      for (let i = 0; i < rects.length; i++) {
        const base64 = await cropDataUrlToBase64(msg.dataUrl, rects[i], msg.dpr || 1);
        files.push({
          filename: `${stem}-${i + 1}.png`,
          mimeType: 'image/png',
          base64,
        });
      }
      sendContextToActiveFrame(
        {
          kind: 'multi_image',
          title: `${msg.title || 'Screenshot'} (${files.length} 张)`,
          url: msg.url || '',
          mimeType: 'image/png',
          files,
        },
        { mode: 'file' }
      );
      return;
    }

    const base64 = await cropDataUrlToBase64(msg.dataUrl, rects ? rects[0] : null, msg.dpr || 1);
    sendContextToActiveFrame(
      {
        kind: 'binary_file',
        title: msg.title || 'Screenshot',
        url: msg.url || '',
        filename: `${stem}.png`,
        mimeType: 'image/png',
        base64,
      },
      { mode: 'file' }
    );
  } catch (err) {
    showToast(err?.message || '截图处理失败');
  }
}

function updateMultiTabButtons() {
  const count = selectedTabIds.size;
  multiCountLabel.textContent = `${count} 已选`;
  btnMultiAttach.disabled = count === 0;
  btnMultiCompare.disabled = count === 0;
  btnMultiAttach.textContent = count > 0 ? `附入所选 (${count})` : '附入所选';
}

async function loadWindowTabsIntoPopover() {
  tabsListEl.innerHTML = '<div class="tab-row-empty">正在读取当前窗口标签页...</div>';
  selectedTabIds.clear();
  updateMultiTabButtons();

  try {
    const res = await chrome.runtime.sendMessage({ type: 'LIST_WINDOW_TABS', windowId: hostWindowId });
    const tabs = res?.ok ? res.tabs || [] : [];
    tabsListEl.innerHTML = '';

    if (tabs.length === 0) {
      tabsListEl.innerHTML = '<div class="tab-row-empty">当前窗口没有可读取的网页标签页</div>';
      return;
    }

    for (const tab of tabs) {
      const label = document.createElement('label');
      label.className = 'tab-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = tab.active;
      if (tab.active) selectedTabIds.add(tab.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selectedTabIds.add(tab.id);
        else selectedTabIds.delete(tab.id);
        updateMultiTabButtons();
      });
      label.appendChild(cb);

      if (tab.isPdf) {
        const b = document.createElement('span');
        b.className = 'tab-kind-badge pdf';
        b.textContent = 'PDF';
        label.appendChild(b);
      } else if (tab.isVideo) {
        const b = document.createElement('span');
        b.className = 'tab-kind-badge';
        b.textContent = '视频';
        label.appendChild(b);
      } else if (tab.favIconUrl && /^https?:\/\//i.test(tab.favIconUrl)) {
        const img = document.createElement('img');
        img.className = 'tab-row-icon';
        img.src = tab.favIconUrl;
        img.alt = '';
        label.appendChild(img);
      }

      const span = document.createElement('span');
      span.className = 'tab-row-title';
      span.textContent = tab.title;
      span.title = tab.url;
      label.appendChild(span);

      tabsListEl.appendChild(label);
    }
    updateMultiTabButtons();
  } catch {
    tabsListEl.innerHTML = '<div class="tab-row-empty">读取标签页列表失败</div>';
  }
}

async function runSingleTabQuickAction({ autoSendPrompt = null } = {}) {
  setPopoverOpen(false);
  showToast('正在提取当前页面...', 2000);
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'CAPTURE_ACTIVE_TAB',
      windowId: hostWindowId,
      forceFullPage: Boolean(autoSendPrompt),
      allowGeminiSelf: !autoSendPrompt,
    });
    if (!res?.ok) {
      showToast(res?.error || '读取当前页面失败');
      return;
    }
    sendContextToActiveFrame(res.payload, { mode: 'file', autoSendPrompt });
  } catch (err) {
    showToast(err?.message || '读取当前页面失败');
  }
}

async function runMultiTabAction({ autoSendPrompt = null } = {}) {
  const ids = [...selectedTabIds];
  if (ids.length === 0) return;
  setPopoverOpen(false);
  showToast(`正在抓取 ${ids.length} 个标签页...`, 3500);
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'CAPTURE_MULTI_TABS',
      tabIds: ids,
    });
    if (!res?.ok) {
      showToast(res?.error || '批量抓取标签页失败');
      return;
    }
    sendContextToActiveFrame(res.payload, { mode: 'file', autoSendPrompt });
  } catch (err) {
    showToast(err?.message || '批量抓取标签页失败');
  }
}

async function triggerScreenshot(fullScreenOnly = false) {
  setPopoverOpen(false);
  btnScreenshot.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'START_SCREENSHOT',
      windowId: hostWindowId,
      fullScreenOnly,
    });
    if (!res?.ok) {
      showToast(res?.error || '截图失败');
    } else if (res.mode === 'selecting') {
      showToast('请在左侧网页拖拽框选区域（Enter 截整屏）', 2600);
    }
  } catch (err) {
    showToast(err?.message || '截图失败');
  } finally {
    btnScreenshot.disabled = false;
  }
}

window.addEventListener('message', async (event) => {
  if (event.origin !== GEMINI_ORIGIN) return;
  const data = event.data;
  if (!data) return;

  // Any message from gemini-bridge.js proves the iframe bridge is live (even before slow subresources fire iframe 'load')
  const matchedFrame = markFrameReadyBySource(event.source);
  if (data.type === 'EGO_GEMINI_BRIDGE_READY') {
    syncFlagsToWindow(event.source);
    return;
  }
  if (matchedFrame && agentModeEnabled) {
    syncFlagsToWindow(event.source);
  }

  if (data.type === 'EGO_GEMINI_ACCOUNT_INFO' && data.info?.accountIndex) {
    const idx = data.info.accountIndex;
    if (ACCOUNTS[idx]) {
      const merged = { ...(accountProfiles[idx] || {}) };
      for (const [k, v] of Object.entries(data.info)) {
        if (v) merged[k] = v;
      }
      accountProfiles[idx] = merged;
      renderAccountButton(idx);
      chrome.storage.local.set({ [STORAGE_KEY_PROFILES]: accountProfiles }).catch(() => {});
    }
    return;
  }

  if (data.type === 'EGO_GEMINI_CHAT_URL_CHANGED') {
    const idx = data.accountIndex || activeAccount;
    if (data.chatUrl) {
      if (Date.now() < (suppressChatSaveUntil[idx] || 0)) {
        return;
      }
      currentFrameUrlByAccount[idx] = data.chatUrl;
      saveChatForTab(currentTab, idx, data.chatUrl);
    } else if (ACCOUNTS[idx]) {
      suppressChatSaveUntil[idx] = 0;
      currentFrameUrlByAccount[idx] = ACCOUNTS[idx].url;
    }
    renderResumeChatButton();
    return;
  }

  if (data.type === 'EGO_GEMINI_REQUEST_ACTIVE_PAGE') {
    let payload = null;
    if (autoLinkEnabled) {
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'CAPTURE_ACTIVE_TAB',
          windowId: hostWindowId,
          forceFullPage: false,
          allowGeminiSelf: false,
        });
        if (res?.ok) payload = res.payload;
      } catch {}
    }
    event.source?.postMessage(
      { type: 'EGO_GEMINI_ACTIVE_PAGE_RESPONSE', requestId: data.requestId, payload },
      GEMINI_ORIGIN
    );
    return;
  }

  if (data.type === 'EGO_GEMINI_REQUEST_AGENT_SNAPSHOT') {
    let payload = null;
    agentAutoStepCount = 0;
    clearPendingAgentAction({ clearHighlight: true });
    setAgentBarState('正在提取当前页可交互元素...', { busy: true });
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'AGENT_SNAPSHOT_TAB',
        tabId: currentTab?.readable ? currentTab.id : agentTargetTabId,
        windowId: hostWindowId,
      });
      if (res?.ok) {
        agentTargetTabId = res.tabId;
        agentMetaMap = res.metaMap || {};
        try {
          agentTargetOrigin = new URL(res.url).origin;
        } catch {}
        payload = res.payload;
        setAgentBarState(`已读取 ${res.elementCount} 个可交互元素，正在发给 Gemini...`, {
          busy: true,
        });
      } else {
        setAgentBarState(res?.error || '当前页不支持操作');
        showToast(res?.error || '当前页不支持操作', 2500);
      }
    } catch (err) {
      setAgentBarState(err?.message || '读取可交互元素失败');
    }
    event.source?.postMessage(
      { type: 'EGO_GEMINI_ACTIVE_PAGE_RESPONSE', requestId: data.requestId, payload },
      GEMINI_ORIGIN
    );
    return;
  }

  if (data.type === 'EGO_GEMINI_AGENT_THINKING') {
    if (agentModeEnabled) {
      setAgentBarState('Gemini 正在规划下一步网页动作...', { busy: true });
    }
    return;
  }

  if (data.type === 'EGO_GEMINI_AGENT_ACTION_PROPOSED' && data.action) {
    await handleProposedAgentAction(data.action);
    return;
  }

  if (data.type === 'EGO_GEMINI_AGENT_NO_ACTION') {
    if (agentModeEnabled) {
      agentAutoStepCount = 0;
      setAgentBarState('本轮回复未包含动作指令 · 可继续对话指示操作');
    }
    return;
  }

  if (data.type === 'EGO_GEMINI_AGENT_WATCH_TIMEOUT') {
    if (agentModeEnabled) {
      setAgentBarState('等待 Gemini 回复超时 · 可重新发送指令');
    }
    return;
  }

  if (data.type === 'EGO_GEMINI_AUTO_ATTACH_START') {
    const label =
      data.kind === 'agent_snapshot'
        ? '正在附入可交互元素清单...'
        : data.mimeType === 'application/pdf'
          ? '正在附入 PDF 原文件...'
          : '正在附入当前网页...';
    showToast(label, 2200);
    return;
  }

  if (data.type === 'EGO_GEMINI_AUTO_ATTACH_DONE') {
    if (data.ok) {
      const label =
        data.usedMode === 'agent'
          ? '已附入页面可交互元素清单'
          : data.usedMode === 'pdf'
            ? '已自动附入 PDF 原文件'
            : data.usedMode === 'file'
              ? '已自动附入当前页 (.md)'
              : '已自动带入当前页';
      showToast(label);
    }
    return;
  }

  if (data.type === 'EGO_GEMINI_INJECT_RESULT') {
    if (data.ok) {
      const n = Number(data.attachedCount) || 1;
      const modeMap = {
        pdf: n > 1 ? `已附入 ${n} 个 PDF 文件` : '已附入 PDF 原文件',
        image: n > 1 ? `已附入 ${n} 张截图 (.png)` : '已附入截图 (.png)',
        file: n > 1 ? `已附入 ${n} 个附件` : '已作为 .md 附件挂入',
        text: '已插入输入框',
      };
      const base = modeMap[data.usedMode] || '已附入';
      const suffix = data.autoSent ? '并发送' : data.truncated ? '（超长已截断）' : '';
      showToast(`${base}${suffix}`);
    } else {
      showToast(data.error || '附入内容失败');
    }
  }
});

// UI events
btnTabPill.addEventListener('click', () => {
  autoLinkEnabled = !autoLinkEnabled;
  renderTabPill();
  syncAutoLinkToFrames();
  chrome.storage.local.set({ [STORAGE_KEY_AUTO_LINK]: autoLinkEnabled }).catch(() => {});
  showToast(autoLinkEnabled ? '已开启：发送时自动附入当前页' : '已暂停自动关联当前页', 1800);
});

btnTabsMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  setPopoverOpen(popover.hidden);
});

document.addEventListener('click', (e) => {
  if (!popover.hidden && !popover.contains(e.target) && !btnTabsMenu.contains(e.target)) {
    setPopoverOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !popover.hidden) {
    setPopoverOpen(false);
  }
});

btnScreenshot.addEventListener('click', (e) => triggerScreenshot(e.shiftKey));
btnAgentMode.addEventListener('click', () => setAgentMode(!agentModeEnabled));
btnAgentClose.addEventListener('click', () => setAgentMode(false));
chkAgentAutoRun.addEventListener('change', () => {
  agentAutoRunSafe = chkAgentAutoRun.checked;
  showToast(
    agentAutoRunSafe
      ? '已开启安全动作连跑（支付/提交/删除/密码仍会暂停确认）'
      : '已切回单步手动确认模式',
    2200
  );
});
btnAgentRun.addEventListener('click', () => executePendingAgentAction());
btnAgentSkip.addEventListener('click', () => {
  clearPendingAgentAction({ clearHighlight: true });
  setAgentBarState('已跳过该动作 · 可继续给 Gemini 发新指示');
});
btnAgentStop.addEventListener('click', () => {
  clearPendingAgentAction({ clearHighlight: true });
  agentAutoStepCount = 0;
  const iframe = getOrCreateFrame(activeAccount);
  try {
    iframe?.contentWindow?.postMessage({ type: 'EGO_GEMINI_AGENT_STOP_WATCH' }, GEMINI_ORIGIN);
  } catch {}
  setAgentBarState('已停止当前操作流程');
});
btnQuickSummarize.addEventListener('click', () =>
  runSingleTabQuickAction({ autoSendPrompt: QUICK_PROMPTS.summarize })
);
btnQuickAttach.addEventListener('click', () => runSingleTabQuickAction({ autoSendPrompt: null }));
btnQuickFullshot.addEventListener('click', () => triggerScreenshot(true));
btnMultiAttach.addEventListener('click', () => runMultiTabAction({ autoSendPrompt: null }));
btnMultiCompare.addEventListener('click', () =>
  runMultiTabAction({ autoSendPrompt: QUICK_PROMPTS.compare })
);

chkPerTabChat.addEventListener('change', () => {
  perTabChatEnabled = chkPerTabChat.checked;
  chrome.storage.local.set({ [STORAGE_KEY_PER_TAB_CHAT]: perTabChatEnabled }).catch(() => {});
  showToast(
    perTabChatEnabled ? '已开启：切标签页自动切回各自对话' : '已关闭按页隔离（跨页共用当前对话）',
    2000
  );
});

btnResumeTabChat.addEventListener('click', () => {
  if (!currentTab) return;
  const savedUrl = getSavedChatForTab(currentTab, activeAccount);
  if (savedUrl) {
    setPopoverOpen(false);
    navigateActiveFrameTo(savedUrl, '已切回本页上次对话');
  }
});

function renderPinButton() {
  if (!btnPinTop) return;
  btnPinTop.classList.toggle('active', keepVisibleOnTabSwitch);
  btnPinTop.setAttribute('aria-pressed', String(keepVisibleOnTabSwitch));
  btnPinTop.title = keepVisibleOnTabSwitch
    ? '已开启：切换标签页时保持面板可见（点击关闭）'
    : '已关闭切标签自动置顶（点击开启）';
}

btnPinTop?.addEventListener('click', () => {
  keepVisibleOnTabSwitch = !keepVisibleOnTabSwitch;
  renderPinButton();
  chrome.storage.local.set({ [STORAGE_KEY_KEEP_VISIBLE]: keepVisibleOnTabSwitch }).catch(() => {});
  showToast(
    keepVisibleOnTabSwitch ? '已开启：切标签时保持面板在前' : '已关闭切标签自动置顶',
    1800
  );
});

btnRedock?.addEventListener('click', async () => {
  setPopoverOpen(false);
  try {
    await chrome.runtime.sendMessage({ type: 'REDOCK_COMPANION', windowId: hostWindowId });
    showToast('已与主窗口并排贴边对齐', 1600);
  } catch {
    showToast('对齐失败，请重试');
  }
});

btnNewChat.addEventListener('click', () => {
  setPopoverOpen(false);
  clearPendingAgentAction({ clearHighlight: true });
  suppressChatSaveUntil[activeAccount] = Date.now() + 2500;
  const iframe = getOrCreateFrame(activeAccount);
  iframe.dataset.loaded = '0';
  setFrameLoaderVisible(true, '正在新建对话...');
  iframe.src = ACCOUNTS[activeAccount].url;
  currentFrameUrlByAccount[activeAccount] = ACCOUNTS[activeAccount].url;
  clearChatForTab(currentTab, activeAccount);
  renderResumeChatButton();
  const tier = accountProfiles[activeAccount]?.tier || ACCOUNTS[activeAccount].defaultTier;
  showToast(`已新建 ${tier} 对话`);
});

btnAcc1.addEventListener('click', () => {
  setActiveAccount('1');
  renderResumeChatButton();
});
btnAcc0.addEventListener('click', () => {
  setActiveAccount('0');
  renderResumeChatButton();
});

async function handleIncomingRuntimeMessage(msg) {
  if (!msg) return;
  if (msg.type === 'HOST_WINDOW_CHANGED' && msg.windowId) {
    hostWindowId = msg.windowId;
    return;
  }
  if (msg.type === 'ACTIVE_TAB_CHANGED') {
    if (hostWindowId && msg.tab?.windowId && msg.tab.windowId !== hostWindowId) {
      return;
    }
    const prevId = currentTab?.id;
    currentTab = msg.tab;
    renderTabPill();
    renderResumeChatButton();
    if (prevId && currentTab?.id && prevId !== currentTab.id) {
      schedulePerTabChatSync(currentTab);
    }
    return;
  }
  if (msg.type === 'SCREENSHOT_READY') {
    await handleScreenshotReady(msg);
    return;
  }
  if (msg.type === 'INJECT_CONTEXT' && msg.payload) {
    sendContextToActiveFrame(msg.payload, {
      mode: msg.mode || 'file',
      autoSendPrompt: msg.autoSendPrompt || null,
    });
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  handleIncomingRuntimeMessage(msg);
});

(async () => {
  try {
    const qsWinId = Number(new URLSearchParams(location.search).get('hostWindowId'));
    const hasQsHost = Number.isInteger(qsWinId) && qsWinId > 0;
    if (hasQsHost) hostWindowId = qsWinId;

    // Parallelize storage reads & active-tab lookup so iframe creation starts immediately
    const [stored, session, hostOrTabRes] = await Promise.all([
      chrome.storage.local.get([
        STORAGE_KEY_ACCOUNT,
        STORAGE_KEY_AUTO_LINK,
        STORAGE_KEY_PROFILES,
        STORAGE_KEY_PER_TAB_CHAT,
        STORAGE_KEY_KEEP_VISIBLE,
        STORAGE_KEY_TAB_CHATS,
        STORAGE_KEY_URL_CHATS,
        STORAGE_KEY_LAST_CHAT,
      ]),
      chrome.storage.session.get(['pendingSidePanelMessage', STORAGE_KEY_TAB_CHATS]),
      hasQsHost
        ? chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB', windowId: qsWinId }).catch(() => null)
        : chrome.runtime.sendMessage({ type: 'GET_HOST_WINDOW' }).catch(() => null),
    ]);

    accountProfiles = stored[STORAGE_KEY_PROFILES] || {};
    autoLinkEnabled = stored[STORAGE_KEY_AUTO_LINK] !== false;
    perTabChatEnabled = stored[STORAGE_KEY_PER_TAB_CHAT] === true;
    keepVisibleOnTabSwitch = stored[STORAGE_KEY_KEEP_VISIBLE] !== false;
    chkPerTabChat.checked = perTabChatEnabled;
    renderPinButton();
    chrome.runtime
      .sendMessage({
        type: 'REPORT_SCREEN_BOUNDS',
        availLeft: window.screen?.availLeft || 0,
        availWidth: window.screen?.availWidth || 0,
      })
      .catch(() => {});

    tabChatMap = { ...(session?.[STORAGE_KEY_TAB_CHATS] || {}), ...(stored[STORAGE_KEY_TAB_CHATS] || {}) };
    urlChatMap = stored[STORAGE_KEY_URL_CHATS] || {};
    lastChatByAccount = stored[STORAGE_KEY_LAST_CHAT] || {};

    if (hasQsHost) {
      if (hostOrTabRes?.ok) currentTab = hostOrTabRes.tab;
    } else {
      if (hostOrTabRes?.ok && hostOrTabRes.windowId) hostWindowId = hostOrTabRes.windowId;
      const tabRes = await chrome.runtime
        .sendMessage({ type: 'GET_ACTIVE_TAB', windowId: hostWindowId })
        .catch(() => null);
      if (tabRes?.ok) currentTab = tabRes.tab;
    }

    const initial = ACCOUNTS[stored[STORAGE_KEY_ACCOUNT]] ? stored[STORAGE_KEY_ACCOUNT] : '1';

    renderAccountButton('1');
    renderAccountButton('0');
    setActiveAccount(initial, false);
    renderTabPill();
    renderResumeChatButton();

    if (
      session?.pendingSidePanelMessage &&
      Date.now() - session.pendingSidePanelMessage.ts < 20000
    ) {
      await chrome.storage.session.remove(['pendingSidePanelMessage']);
      setTimeout(() => handleIncomingRuntimeMessage(session.pendingSidePanelMessage.message), 1200);
    }
  } catch {
    renderAccountButton('1');
    renderAccountButton('0');
    setActiveAccount('1', false);
    renderTabPill();
  }
})();
