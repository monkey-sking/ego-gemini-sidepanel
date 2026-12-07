const MENU_SUMMARIZE_PAGE = 'ego-gemini-summarize-page';
const MENU_ATTACH_PAGE = 'ego-gemini-attach-page';
const MENU_SCREENSHOT = 'ego-gemini-screenshot';
const MENU_TRANSLATE_SEL = 'ego-gemini-translate-selection';
const MENU_EXPLAIN_SEL = 'ego-gemini-explain-selection';
const MENU_SEND_SEL = 'ego-gemini-send-selection';

const MAX_PAGE_CHARS = 42000;
const MAX_MULTI_TAB_CHARS_EACH = 14000;
const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB safety guard
const SESSION_KEY_COMPANION = 'companionWindowState';
const SESSION_KEY_SCREEN = 'screenBounds';
const STORAGE_KEY_KEEP_VISIBLE = 'keepVisibleOnTabSwitch';
const PANEL_DEFAULT_WIDTH = 440;
const PANEL_MIN_WIDTH = 360;
const HOST_MIN_WIDTH = 620;

const QUICK_PROMPTS = {
  summarize: '请用中文提炼这份内容的核心要点、关键结论与值得注意的细节。',
  translate: '请将以下内容自然准确地翻译为中文（如果原文已是中文，则翻译为地道英文）：',
  explain: '请清晰解释以下内容的核心原理、逻辑与关键点：',
};

let pendingScreenshotCapture = null;
let companionOpQueue = Promise.resolve();
let lastFocusedWindowId = null;
let lastCompanionBlurTs = 0;
let tabRaiseTimer = null;

function runCompanionOp(fn) {
  const next = companionOpQueue.then(fn, fn);
  companionOpQueue = next.catch(() => {});
  return next;
}

async function loadCompanionState() {
  try {
    const res = await chrome.storage.session.get([SESSION_KEY_COMPANION]);
    const st = res?.[SESSION_KEY_COMPANION];
    if (st && typeof st === 'object') {
      return {
        companionWindowId: st.companionWindowId ?? null,
        hostWindowId: st.hostWindowId ?? null,
        savedHostBounds: st.savedHostBounds ?? null,
      };
    }
  } catch {}
  return { companionWindowId: null, hostWindowId: null, savedHostBounds: null };
}

async function saveCompanionState(state) {
  try {
    await chrome.storage.session.set({
      [SESSION_KEY_COMPANION]: {
        companionWindowId: state.companionWindowId ?? null,
        hostWindowId: state.hostWindowId ?? null,
        savedHostBounds: state.savedHostBounds ?? null,
      },
    });
  } catch {}
}

async function findExistingCompanionWindow(stateOverride = null) {
  const state = stateOverride || (await loadCompanionState());
  if (state.companionWindowId) {
    const win = await chrome.windows.get(state.companionWindowId).catch(() => null);
    if (win) return win;
  }
  const panelPrefix = chrome.runtime.getURL('sidepanel.html');
  const all = await chrome.windows.getAll({ populate: true }).catch(() => []);
  const found = all.find(
    (w) =>
      w.type === 'popup' &&
      Array.isArray(w.tabs) &&
      w.tabs.some((t) => (t.url || '').startsWith(panelPrefix))
  );
  if (found && found.id !== state.companionWindowId) {
    state.companionWindowId = found.id;
    await saveCompanionState(state);
  }
  return found || null;
}

async function getBestHostWindow(preferredWindowId = null, stateOverride = null) {
  const state = stateOverride || (await loadCompanionState());
  const wins = await chrome.windows.getAll({ populate: false }).catch(() => []);
  const normals = wins.filter((w) => w.type === 'normal' && w.id !== state.companionWindowId);
  if (normals.length === 0) return null;
  if (preferredWindowId) {
    const exact = normals.find((w) => w.id === preferredWindowId);
    if (exact) return exact;
  }
  if (state.hostWindowId) {
    const tracked = normals.find((w) => w.id === state.hostWindowId);
    if (tracked) return tracked;
  }
  return normals.find((w) => w.focused) || normals[0];
}

async function resolveHostWindowId(preferredWindowId = null) {
  const state = await loadCompanionState();
  if (preferredWindowId && preferredWindowId !== state.companionWindowId) {
    const w = await chrome.windows.get(preferredWindowId).catch(() => null);
    if (w && w.type === 'normal') return w.id;
  }
  const best = await getBestHostWindow(null, state);
  return best?.id || null;
}

async function restoreHostBoundsIfSaved(state) {
  const saved = state?.savedHostBounds;
  if (!saved?.windowId) return;
  try {
    const hostWin = await chrome.windows.get(saved.windowId).catch(() => null);
    if (!hostWin || hostWin.state !== 'normal') return;
    if (Math.abs((hostWin.width || 0) - saved.shrunkWidth) <= 100) {
      if (saved.wasMaximized) {
        await chrome.windows.update(hostWin.id, { state: 'maximized' });
      } else {
        await chrome.windows.update(hostWin.id, {
          left: saved.left,
          width: saved.width,
        });
      }
    }
  } catch {}
}

async function dockCompanionWithHost(hostWin, existingCompanion = null, { focusCompanion = true } = {}) {
  const state = await loadCompanionState();
  const freshHost = hostWin?.id
    ? await chrome.windows.get(hostWin.id).catch(() => hostWin)
    : null;

  let panelLeft;
  let panelTop;
  let panelWidth = PANEL_DEFAULT_WIDTH;
  let panelHeight = 860;

  if (freshHost) {
    const curW = freshHost.width || 1440;
    const curH = freshHost.height || 860;
    const curL = typeof freshHost.left === 'number' ? freshHost.left : 0;
    const curT = typeof freshHost.top === 'number' ? freshHost.top : 40;

    const alreadyShrunk =
      state.savedHostBounds &&
      state.savedHostBounds.windowId === freshHost.id &&
      freshHost.state === 'normal' &&
      Math.abs(curW - state.savedHostBounds.shrunkWidth) <= 90;

    if (alreadyShrunk) {
      panelWidth = Math.min(
        520,
        Math.max(PANEL_MIN_WIDTH, state.savedHostBounds.width - curW)
      );
      panelLeft = curL + curW;
      panelTop = curT;
      panelHeight = curH;
    } else if (
      (freshHost.state === 'normal' || freshHost.state === 'maximized') &&
      curW >= HOST_MIN_WIDTH + PANEL_MIN_WIDTH
    ) {
      panelWidth = Math.min(
        PANEL_DEFAULT_WIDTH,
        Math.max(PANEL_MIN_WIDTH, Math.floor(curW * 0.34))
      );
      const shrunkWidth = curW - panelWidth;
      const origWidth = curW;
      try {
        if (freshHost.state !== 'normal') {
          await chrome.windows.update(freshHost.id, { state: 'normal' });
        }
        await chrome.windows.update(freshHost.id, {
          left: Math.round(curL),
          top: Math.round(curT),
          width: Math.round(shrunkWidth),
          height: Math.round(curH),
        });
      } catch (err) {
        console.warn('[Gemini Side Panel] host resize failed:', err);
      }
      const afterHost = await chrome.windows.get(freshHost.id).catch(() => freshHost);
      const actuallyShrunk =
        afterHost &&
        afterHost.state === 'normal' &&
        origWidth - (afterHost.width || origWidth) >= 100;

      if (actuallyShrunk) {
        state.savedHostBounds = {
          windowId: freshHost.id,
          left: curL,
          top: curT,
          width: origWidth,
          height: curH,
          shrunkWidth: afterHost.width,
          wasMaximized: freshHost.state === 'maximized',
        };
        panelLeft = (afterHost.left ?? curL) + afterHost.width;
        panelTop = afterHost.top ?? curT;
        panelHeight = afterHost.height || curH;
      } else {
        // Host browser ignored normal-window resize (e.g. Ego Lite custom frame):
        // if free desktop space exists to the right of host, dock OUTSIDE with 0 overlap!
        state.savedHostBounds = null;
        let placedOutside = false;
        try {
          const scr = (await chrome.storage.session.get([SESSION_KEY_SCREEN]))?.[SESSION_KEY_SCREEN];
          if (scr && Number.isFinite(scr.availWidth)) {
            const screenRight = (scr.availLeft || 0) + scr.availWidth;
            const freeRight = screenRight - (curL + origWidth);
            if (freeRight >= PANEL_MIN_WIDTH) {
              panelWidth = Math.min(PANEL_DEFAULT_WIDTH, Math.floor(freeRight));
              panelLeft = curL + origWidth;
              placedOutside = true;
            }
          }
        } catch {}
        if (!placedOutside) {
          panelLeft = curL + origWidth - panelWidth;
        }
        panelTop = curT;
        panelHeight = curH;
      }
    } else {
      // Fullscreen or already-narrow host window: place beside host if narrow, else flush right
      panelWidth = PANEL_DEFAULT_WIDTH;
      panelHeight = Math.min(920, Math.max(640, curH));
      panelLeft =
        freshHost.state === 'normal' && curW < HOST_MIN_WIDTH + PANEL_MIN_WIDTH
          ? curL + curW
          : Math.max(0, curL + curW - panelWidth);
      panelTop = curT;
    }
  }

  let companionWin = existingCompanion;
  if (companionWin) {
    const wasMinimized = companionWin.state === 'minimized';
    if (companionWin.state && companionWin.state !== 'normal') {
      companionWin = await chrome.windows
        .update(companionWin.id, { state: 'normal', focused: focusCompanion })
        .catch(() => companionWin);
    }
    const targetLeft = typeof panelLeft === 'number' ? Math.round(panelLeft) : companionWin.left;
    const targetTop = typeof panelTop === 'number' ? Math.round(panelTop) : companionWin.top;
    const targetWidth = Math.round(panelWidth);
    const targetHeight = Math.round(panelHeight);
    const boundsMoved =
      Math.abs((companionWin.left ?? 0) - (targetLeft ?? 0)) > 12 ||
      Math.abs((companionWin.top ?? 0) - (targetTop ?? 0)) > 12 ||
      Math.abs((companionWin.width ?? 0) - targetWidth) > 12 ||
      Math.abs((companionWin.height ?? 0) - targetHeight) > 12;

    if (wasMinimized) {
      if (boundsMoved) {
        await new Promise((r) => setTimeout(r, 220));
        companionWin = await chrome.windows
          .update(companionWin.id, {
            left: targetLeft,
            top: targetTop,
            width: targetWidth,
            height: targetHeight,
            focused: focusCompanion,
          })
          .catch(() => companionWin);
      }
    } else {
      const updateOpts = { focused: focusCompanion };
      if (boundsMoved) {
        updateOpts.left = targetLeft;
        updateOpts.top = targetTop;
        updateOpts.width = targetWidth;
        updateOpts.height = targetHeight;
      }
      companionWin = await chrome.windows.update(companionWin.id, updateOpts).catch(() => companionWin);
    }
  } else {
    const url = freshHost?.id
      ? `${chrome.runtime.getURL('sidepanel.html')}?hostWindowId=${freshHost.id}`
      : chrome.runtime.getURL('sidepanel.html');
    const createOpts = {
      url,
      type: 'popup',
      width: Math.round(panelWidth),
      height: Math.round(panelHeight),
      focused: focusCompanion,
    };
    if (typeof panelLeft === 'number') createOpts.left = Math.round(panelLeft);
    if (typeof panelTop === 'number') createOpts.top = Math.round(panelTop);
    companionWin = await chrome.windows.create(createOpts);
  }

  state.companionWindowId = companionWin?.id ?? null;
  if (freshHost?.id) state.hostWindowId = freshHost.id;
  await saveCompanionState(state);

  if (freshHost?.id) {
    chrome.runtime
      .sendMessage({ type: 'HOST_WINDOW_CHANGED', windowId: freshHost.id })
      .catch(() => {});
  }
  return companionWin;
}

async function ensureCompanionOpen(preferredHostWindowId = null, { focus = false } = {}) {
  return runCompanionOp(async () => {
    const state = await loadCompanionState();
    const existing = await findExistingCompanionWindow(state);
    const hostWin = await getBestHostWindow(preferredHostWindowId, state);

    if (existing) {
      if (hostWin?.id && hostWin.id !== state.hostWindowId) {
        state.hostWindowId = hostWin.id;
        await saveCompanionState(state);
        chrome.runtime
          .sendMessage({ type: 'HOST_WINDOW_CHANGED', windowId: hostWin.id })
          .catch(() => {});
      }
      if (existing.state === 'minimized') {
        await dockCompanionWithHost(hostWin, existing, { focusCompanion: true });
      } else if (focus) {
        await chrome.windows.update(existing.id, { focused: true }).catch(() => {});
      }
      return existing;
    }

    return await dockCompanionWithHost(hostWin, null, { focusCompanion: focus });
  });
}

async function toggleCompanionWindow(clickedWindowId = null) {
  return runCompanionOp(async () => {
    const state = await loadCompanionState();
    const existing = await findExistingCompanionWindow(state);
    const hostWin = await getBestHostWindow(clickedWindowId, state);

    if (existing) {
      if (existing.state === 'minimized') {
        await dockCompanionWithHost(hostWin, existing, { focusCompanion: true });
        await broadcastActiveTab();
        return { action: 'restored', windowId: existing.id };
      }
      const wasJustFocused = existing.focused || Date.now() - lastCompanionBlurTs < 550;
      if (wasJustFocused) {
        // Minimize instead of destroying so next Alt+G / icon click wakes up in <100ms with 0 reload!
        await chrome.windows.update(existing.id, { state: 'minimized' }).catch(() => {});
        await restoreHostBoundsIfSaved(state);
        state.savedHostBounds = null;
        await saveCompanionState(state);
        if (hostWin?.id) {
          await chrome.windows.update(hostWin.id, { focused: true }).catch(() => {});
        }
        return { action: 'minimized', windowId: existing.id };
      }
      // Companion is open in the background behind the browser: bring it straight to front (<50ms)!
      await dockCompanionWithHost(hostWin, existing, { focusCompanion: true });
      await broadcastActiveTab();
      return { action: 'focused', windowId: existing.id };
    }

    const created = await dockCompanionWithHost(hostWin, null, { focusCompanion: true });
    return { action: 'opened', windowId: created?.id || null };
  });
}

function isPdfUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (/\.pdf([?#].*)?$/i.test(url)) return true;
  if (/^https?:\/\/(arxiv\.org|openreview\.net|aclanthology\.org)\/pdf\b/i.test(url)) return true;
  return false;
}

function isVideoUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\/((www\.|m\.)?youtube\.com\/(watch|shorts\/)|youtu\.be\/|(www\.|m\.)?bilibili\.com\/video\/)/i.test(
    url
  );
}

function isLocalReadableFileUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^file:\/\/\/.*\.(pdf|md|markdown|txt|html?|json|csv)$/i.test(url);
}

function isReadableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (isLocalReadableFileUrl(url)) return true;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'gemini.google.com') return false;
  } catch {
    return false;
  }
  return true;
}

// Show a brief, Chrome-Glic-style subtle inset glow on the page being read (1.2s, non-blocking)
function flashPageReadGlow(tabId) {
  if (!tabId) return;
  chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => {
        const ID = '__ego_gemini_read_glow';
        document.getElementById(ID)?.remove();
        const el = document.createElement('div');
        el.id = ID;
        el.style.cssText = [
          'position:fixed',
          'inset:0',
          'z-index:2147483646',
          'pointer-events:none',
          'border-radius:4px',
          'box-shadow:inset 0 0 0 2.5px rgba(66,133,244,0.85), inset 0 0 28px rgba(155,114,203,0.42)',
          'opacity:0',
          'transition:opacity 0.22s ease',
        ].join(';');
        document.documentElement.appendChild(el);
        requestAnimationFrame(() => {
          el.style.opacity = '1';
        });
        setTimeout(() => {
          el.style.opacity = '0';
          setTimeout(() => el.remove(), 260);
        }, 900);
      },
    })
    .catch(() => {});
}

async function fetchLocalFilePayload(tab) {
  const allowed = await chrome.extension.isAllowedFileSchemeAccess();
  if (!allowed) {
    throw new Error('读取本地文件需在 chrome://extensions 中开启本扩展的「允许访问文件网址」');
  }
  if (isPdfUrl(tab.url)) {
    const pdf = await fetchPdfTabPayload(tab);
    if (pdf) return pdf;
  }
  const resp = await fetch(tab.url);
  if (!resp.ok && resp.status !== 0) throw new Error(`读取本地文件失败 (${resp.status})`);
  const text = (await resp.text()).trim();
  if (!text) throw new Error('本地文件内容为空');
  return {
    kind: 'page',
    tabId: tab.id,
    title: tab.title || sanitizePdfFilename('', tab.url).replace(/\.pdf$/i, ''),
    url: tab.url,
    meta: 'Local File',
    text: text.slice(0, MAX_PAGE_CHARS),
    truncated: text.length > MAX_PAGE_CHARS,
  };
}

function summarizeTab(tab) {
  if (!tab) return null;
  const url = tab.url || '';
  return {
    id: tab.id,
    windowId: tab.windowId,
    active: tab.active === true,
    title: (tab.title || '').trim() || url,
    url,
    favIconUrl: tab.favIconUrl || '',
    readable: isReadableUrl(url),
    isPdf: isPdfUrl(url),
    isVideo: isVideoUrl(url),
    isGeminiSelf: /^https:\/\/gemini\.google\.com\//i.test(url),
  };
}

async function getCurrentActiveTab(preferredWindowId = null) {
  const targetWindowId = await resolveHostWindowId(preferredWindowId);
  if (targetWindowId) {
    const [tab] = await chrome.tabs.query({ active: true, windowId: targetWindowId });
    if (tab) return tab;
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

async function broadcastActiveTab(tabOverride = null) {
  try {
    const state = await loadCompanionState();
    const tab = tabOverride || (await getCurrentActiveTab(state.hostWindowId));
    if (!tab || (state.companionWindowId && tab.windowId === state.companionWindowId)) return;
    const summary = summarizeTab(tab);
    if (!summary) return;
    await chrome.runtime.sendMessage({ type: 'ACTIVE_TAB_CHANGED', tab: summary });
  } catch {
    // Companion panel is not open
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sanitizePdfFilename(title, url) {
  let raw = (title || '').trim();
  if (!raw || /^(https?|file):\/\//i.test(raw)) {
    try {
      const seg = new URL(url).pathname.split('/').filter(Boolean).pop() || 'document';
      raw = decodeURIComponent(seg);
    } catch {
      raw = 'document';
    }
  }
  const stem =
    raw
      .replace(/\.pdf$/i, '')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48) || 'document';
  return `${stem}.pdf`;
}

async function fetchPdfTabPayload(tab) {
  const isFile = /^file:\/\//i.test(tab.url || '');
  const resp = await fetch(tab.url, isFile ? undefined : { credentials: 'include' });
  if (!resp.ok && !(isFile && resp.status === 0)) {
    throw new Error(`拉取 PDF 失败 (HTTP ${resp.status})`);
  }
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  const buf = await resp.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new Error('PDF 文件为空');
  }
  if (buf.byteLength > MAX_PDF_BYTES) {
    throw new Error(`PDF 超过 20 MB (${(buf.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  }
  // Verify %PDF header or content-type
  const head = new TextDecoder().decode(buf.slice(0, 8));
  if (!ct.includes('pdf') && !head.startsWith('%PDF')) {
    return null; // Not actually a PDF (e.g. an HTML landing page)
  }
  return {
    kind: 'binary_file',
    tabId: tab.id,
    title: tab.title || sanitizePdfFilename('', tab.url),
    url: tab.url,
    filename: sanitizePdfFilename(tab.title, tab.url),
    mimeType: 'application/pdf',
    base64: arrayBufferToBase64(buf),
    sizeBytes: buf.byteLength,
  };
}

// Probe MAIN-world ytInitialPlayerResponse on YouTube tabs to get live captionTracks
async function probeYouTubeMainWorld(tabId) {
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        const pr =
          window.ytInitialPlayerResponse ||
          document.querySelector('ytd-app')?.data?.playerResponse ||
          null;
        if (!pr) return null;
        return {
          title: pr.videoDetails?.title || '',
          author: pr.videoDetails?.author || '',
          shortDescription: pr.videoDetails?.shortDescription || '',
          captionTracks: pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || [],
        };
      },
    });
    return res?.[0]?.result || null;
  } catch {
    return null;
  }
}

async function captureTab(
  tab,
  { forceFullPage = false, allowGeminiSelf = false, maxChars = MAX_PAGE_CHARS } = {}
) {
  if (!tab?.id) throw new Error('找不到当前标签页');
  const url = tab.url || '';

  // 0) Local file:// PDF or text/markdown file
  if (isLocalReadableFileUrl(url)) {
    return await fetchLocalFilePayload(tab);
  }

  if (!/^https?:\/\//i.test(url)) {
    throw new Error('当前页面不支持读取内容');
  }
  if (!allowGeminiSelf && /^https:\/\/gemini\.google\.com\//i.test(url)) {
    throw new Error('SKIP_GEMINI_SELF');
  }

  // Subtle Chrome-Glic-style inset border glow while reading the webpage
  flashPageReadGlow(tab.id);

  // 1) Direct PDF binary fetch
  if (isPdfUrl(url)) {
    const pdfPayload = await fetchPdfTabPayload(tab);
    if (pdfPayload) return pdfPayload;
  }

  // 2) Inject Defuddle + page-extractor on-demand
  let ytPlayerData = null;
  if (/^https?:\/\/((www\.|m\.)?youtube\.com|youtu\.be)\//i.test(url)) {
    ytPlayerData = await probeYouTubeMainWorld(tab.id);
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['vendor/defuddle.full.js', 'page-extractor.js'],
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (opts) => globalThis.__egoGeminiExtractPage(opts),
      args: [{ maxChars, forceFullPage, ytPlayerData }],
    });
    const payload = results?.[0]?.result;
    if (payload && payload.text) {
      return { ...payload, tabId: tab.id };
    }
  } catch (err) {
    // Some PDF URLs lack ".pdf" extension and open in Chrome's PDF viewer (blocking executeScript)
    try {
      const pdfFallback = await fetchPdfTabPayload(tab);
      if (pdfFallback) return pdfFallback;
    } catch {}
    throw new Error(err?.message || '无法读取当前页面内容');
  }

  throw new Error('当前页面没有可提取的文本内容');
}

async function captureMultipleTabs(tabIds) {
  const uniqueIds = [...new Set(tabIds)].slice(0, 10);
  const tabObjs = (
    await Promise.all(
      uniqueIds.map((id) => chrome.tabs.get(id).catch(() => null))
    )
  ).filter(Boolean);

  const settled = await Promise.allSettled(
    tabObjs.map((t) =>
      captureTab(t, {
        forceFullPage: true,
        allowGeminiSelf: false,
        maxChars: MAX_MULTI_TAB_CHARS_EACH,
      })
    )
  );

  const textSections = [];
  const binaryFiles = [];
  let okCount = 0;

  settled.forEach((item, idx) => {
    if (item.status !== 'fulfilled' || !item.value) return;
    const p = item.value;
    okCount++;
    if (p.kind === 'binary_file' && p.base64) {
      binaryFiles.push({
        filename: p.filename,
        mimeType: p.mimeType,
        base64: p.base64,
      });
    } else if (p.text) {
      textSections.push(
        `## [${idx + 1}] ${p.title || 'Untitled'}\nURL: ${p.url || ''}\n${p.meta ? `${p.meta}\n` : ''}\n${p.text}`
      );
    }
  });

  if (okCount === 0) {
    throw new Error('所选标签页均未能提取到有效内容');
  }

  const files = [...binaryFiles];
  if (textSections.length > 0) {
    const mdContent = [
      `# 多标签页上下文汇总（共 ${textSections.length} 个网页）`,
      '',
      textSections.join('\n\n---\n\n'),
      '',
    ].join('\n');
    files.unshift({
      filename: `tabs-context (${textSections.length} pages).md`,
      mimeType: 'text/markdown',
      content: mdContent,
    });
  }

  return {
    kind: 'multi_tab',
    count: okCount,
    title: `${okCount} 个标签页`,
    files,
  };
}

async function deliverToSidePanel(message) {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    await chrome.storage.session.set({
      pendingSidePanelMessage: { message, ts: Date.now() },
    });
  }
}

async function startScreenshotFlow(tab, { fullScreenOnly = false } = {}) {
  if (!tab?.id || !tab.windowId) {
    throw new Error('找不到当前标签页');
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

  const canInjectOverlay =
    !fullScreenOnly &&
    /^https?:\/\//i.test(tab.url || '') &&
    !isPdfUrl(tab.url || '');

  if (!canInjectOverlay) {
    await deliverToSidePanel({
      type: 'SCREENSHOT_READY',
      dataUrl,
      rect: null,
      dpr: 1,
      title: tab.title || 'screenshot',
      url: tab.url || '',
    });
    return { mode: 'full' };
  }

  pendingScreenshotCapture = {
    dataUrl,
    title: tab.title || 'screenshot',
    url: tab.url || '',
    ts: Date.now(),
  };

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['region-selector.js'],
    });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return { mode: 'selecting' };
  } catch {
    // Built-in viewer / protected site fallback: send full viewport directly
    pendingScreenshotCapture = null;
    await deliverToSidePanel({
      type: 'SCREENSHOT_READY',
      dataUrl,
      rect: null,
      dpr: 1,
      title: tab.title || 'screenshot',
      url: tab.url || '',
    });
    return { mode: 'full' };
  }
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_SUMMARIZE_PAGE,
      title: '总结当前页 (Gemini)',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: MENU_ATTACH_PAGE,
      title: '作为文件附入 Gemini 侧边栏',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: MENU_SCREENSHOT,
      title: '框选截图发给 Gemini',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: MENU_TRANSLATE_SEL,
      title: '翻译选中内容 (Gemini)',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: MENU_EXPLAIN_SEL,
      title: '解释选中内容 / 代码 (Gemini)',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: MENU_SEND_SEL,
      title: '发送选中内容到 Gemini 侧边栏',
      contexts: ['selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.action.onClicked.addListener((tab) => {
  toggleCompanionWindow(tab?.windowId || null);
});

async function keepCompanionVisibleAfterTabSwitch(hostWinId) {
  clearTimeout(tabRaiseTimer);
  tabRaiseTimer = setTimeout(async () => {
    try {
      const pref = await chrome.storage.local.get([STORAGE_KEY_KEEP_VISIBLE]);
      if (pref[STORAGE_KEY_KEEP_VISIBLE] === false) return;

      const state = await loadCompanionState();
      if (!state.companionWindowId) return;
      const comp = await chrome.windows.get(state.companionWindowId).catch(() => null);
      if (!comp || comp.state !== 'normal' || comp.focused) return;

      const host = await chrome.windows.get(hostWinId).catch(() => null);
      if (!host) return;
      // Only raise if companion overlaps host (when side-by-side non-overlapping, it's already visible!)
      const hostRight = (host.left ?? 0) + (host.width || 0);
      const isOverlapping = (comp.left ?? 0) < hostRight - 16;
      if (!isOverlapping) return;

      await chrome.windows.update(comp.id, { focused: true }).catch(() => {});
    } catch {}
  }, 130);
}

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  try {
    const state = await loadCompanionState();
    if (state.companionWindowId && windowId === state.companionWindowId) return;
    const targetWinId = state.hostWindowId || (await resolveHostWindowId());
    if (targetWinId && targetWinId !== windowId) return;
    const tab = await chrome.tabs.get(tabId);
    await broadcastActiveTab(tab);
    keepCompanionVisibleAfterTabSwitch(windowId);
  } catch {}
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (
    changeInfo.status === 'complete' ||
    changeInfo.title ||
    changeInfo.url ||
    changeInfo.favIconUrl
  ) {
    const state = await loadCompanionState();
    if (state.companionWindowId && tab.windowId === state.companionWindowId) return;
    const targetWinId = state.hostWindowId || (await resolveHostWindowId());
    if (targetWinId && targetWinId !== tab.windowId) return;
    broadcastActiveTab(tab);
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  try {
    const state = await loadCompanionState();
    if (state.companionWindowId && lastFocusedWindowId === state.companionWindowId && windowId !== state.companionWindowId) {
      lastCompanionBlurTs = Date.now();
    }
    lastFocusedWindowId = windowId;
    if (windowId === chrome.windows.WINDOW_ID_NONE) return;
    if (state.companionWindowId && windowId === state.companionWindowId) return;
    const win = await chrome.windows.get(windowId).catch(() => null);
    if (!win || win.type !== 'normal') return;
    if (state.hostWindowId !== win.id) {
      state.hostWindowId = win.id;
      await saveCompanionState(state);
      chrome.runtime
        .sendMessage({ type: 'HOST_WINDOW_CHANGED', windowId: win.id })
        .catch(() => {});
    }
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (tab) await broadcastActiveTab(tab);
  } catch {}
});

chrome.windows.onRemoved.addListener(async (removedWindowId) => {
  await runCompanionOp(async () => {
    const state = await loadCompanionState();
    if (state.companionWindowId && removedWindowId === state.companionWindowId) {
      state.companionWindowId = null;
      await restoreHostBoundsIfSaved(state);
      state.savedHostBounds = null;
      await saveCompanionState(state);
      return;
    }
    if (state.hostWindowId === removedWindowId || state.savedHostBounds?.windowId === removedWindowId) {
      if (state.savedHostBounds?.windowId === removedWindowId) {
        state.savedHostBounds = null;
      }
      if (state.hostWindowId === removedWindowId) {
        state.hostWindowId = null;
        const nextHost = await getBestHostWindow(null, state);
        state.hostWindowId = nextHost?.id || null;
      }
      await saveCompanionState(state);
      if (state.hostWindowId) {
        chrome.runtime
          .sendMessage({ type: 'HOST_WINDOW_CHANGED', windowId: state.hostWindowId })
          .catch(() => {});
        await broadcastActiveTab();
      }
    }
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.windowId) return;
  try {
    await ensureCompanionOpen(tab.windowId, {
      focus: info.menuItemId !== MENU_SCREENSHOT,
    });
  } catch {}

  try {
    if (info.menuItemId === MENU_SCREENSHOT) {
      await startScreenshotFlow(tab);
      return;
    }

    if (
      info.menuItemId === MENU_SEND_SEL ||
      info.menuItemId === MENU_TRANSLATE_SEL ||
      info.menuItemId === MENU_EXPLAIN_SEL
    ) {
      const text = (info.selectionText || '').trim();
      if (!text) return;
      const autoSendPrompt =
        info.menuItemId === MENU_TRANSLATE_SEL
          ? QUICK_PROMPTS.translate
          : info.menuItemId === MENU_EXPLAIN_SEL
            ? QUICK_PROMPTS.explain
            : null;
      await deliverToSidePanel({
        type: 'INJECT_CONTEXT',
        mode: text.length > 600 ? 'file' : 'text',
        autoSendPrompt,
        payload: {
          kind: 'selection',
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
          text: text.slice(0, MAX_PAGE_CHARS),
          truncated: text.length > MAX_PAGE_CHARS,
        },
      });
      return;
    }

    if (info.menuItemId === MENU_SUMMARIZE_PAGE || info.menuItemId === MENU_ATTACH_PAGE) {
      const payload = await captureTab(tab, { forceFullPage: true, allowGeminiSelf: true });
      await deliverToSidePanel({
        type: 'INJECT_CONTEXT',
        mode: 'file',
        autoSendPrompt: info.menuItemId === MENU_SUMMARIZE_PAGE ? QUICK_PROMPTS.summarize : null,
        payload,
      });
    }
  } catch (err) {
    console.warn('[Gemini Side Panel] context menu action failed:', err);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getCurrentActiveTab();
  if (!tab?.windowId) return;
  try {
    await ensureCompanionOpen(tab.windowId, {
      focus: command !== 'screenshot-ask',
    });
  } catch {}

  try {
    if (command === 'screenshot-ask') {
      await startScreenshotFlow(tab);
    } else if (command === 'summarize-page') {
      const payload = await captureTab(tab, { forceFullPage: true, allowGeminiSelf: false });
      await deliverToSidePanel({
        type: 'INJECT_CONTEXT',
        mode: 'file',
        autoSendPrompt: QUICK_PROMPTS.summarize,
        payload,
      });
    }
  } catch (err) {
    console.warn('[Gemini Side Panel] command failed:', command, err);
  }
});

async function waitForTabReady(tabId, timeoutMs = 8000) {
  await new Promise((r) => setTimeout(r, 400));
  let tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return null;
  if (tab.status !== 'loading') {
    await new Promise((r) => setTimeout(r, 250));
    return tab;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    }, timeoutMs);
    function onUpd(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpd);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpd);
  });
  await new Promise((r) => setTimeout(r, 400));
  return await chrome.tabs.get(tabId).catch(() => null);
}

function buildAgentSnapshotMarkdown(snap) {
  const scrollHint = snap.scroll
    ? `${snap.scroll.scrollPct}%（${snap.scroll.canScrollDown ? '可向下滚动' : '已到底部'}${snap.scroll.canScrollUp ? '，可向上滚动' : ''}）`
    : '0%';
  return [
    '请作为纯文本 JSON 映射助手：你不需要亲自访问或操作任何网页，只需根据下方已提取的页面元素编号列表，选出与「用户目标」最匹配的下一步动作，并严格只输出 1 个 json 代码块（只含 1 个 JSON 对象，不要数组、不要注释，不要拒绝）。',
    '',
    '可用 JSON 格式（任选其一）：',
    '- 点击：{"action":"click","id":12,"reason":"..."}',
    '- 输入：{"action":"type","id":5,"text":"关键词","clear":true,"pressEnter":false,"reason":"..."}',
    '- 下拉选择：{"action":"select","id":8,"value":"选项文字","reason":"..."}',
    '- 滚动：{"action":"scroll","direction":"down|up|top|bottom","reason":"..."}',
    '- 按键：{"action":"press","key":"Enter|Escape|Tab|ArrowDown","id":5,"reason":"..."}',
    '- 跳转：{"action":"navigate","url":"https://...","reason":"..."}',
    '- 等待：{"action":"wait","ms":1500,"reason":"..."}',
    '- 完成：{"action":"done","summary":"已完成总结"}',
    '',
    `当前页面：${snap.title || '(无标题)'} | ${snap.url || ''} | 滚动：${scrollHint}`,
    '{{USER_GOAL_LINE}}',
    '',
    `已提取的可交互元素列表（共 ${snap.elementCount || 0} 个）：`,
    snap.elementsText || '(当前视口无交互元素，可输出 scroll 或 navigate)',
    '',
    '页面可见文字摘录：',
    snap.textSnippet || '(无)',
  ].join('\n');
}

async function resolveAgentTab(preferredTabId = null, preferredWindowId = null, { allowNonHttp = false } = {}) {
  if (preferredTabId) {
    const t = await chrome.tabs.get(preferredTabId).catch(() => null);
    if (
      t &&
      (allowNonHttp ||
        (/^https?:\/\//i.test(t.url || '') && !/^https:\/\/gemini\.google\.com\//i.test(t.url || '')))
    ) {
      return t;
    }
  }
  const active = await getCurrentActiveTab(preferredWindowId);
  if (!active?.id) throw new Error('找不到当前标签页');
  if (
    !allowNonHttp &&
    (!/^https?:\/\//i.test(active.url || '') || /^https:\/\/gemini\.google\.com\//i.test(active.url || ''))
  ) {
    throw new Error('网页操作模式仅支持普通 http/https 网页');
  }
  return active;
}

async function snapshotTabForAgent(preferredTabId = null, preferredWindowId = null) {
  const tab = await resolveAgentTab(preferredTabId, preferredWindowId);
  flashPageReadGlow(tab.id);
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['page-agent.js'],
  });
  const res = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => globalThis.__egoGeminiAgentSnapshot({ maxElements: 70, maxTextChars: 700 }),
  });
  const snap = res?.[0]?.result;
  if (!snap) throw new Error('提取页面可交互元素失败');
  const markdown = buildAgentSnapshotMarkdown(snap).slice(0, 11000);
  return {
    tabId: tab.id,
    url: snap.url || tab.url,
    title: snap.title || tab.title,
    elementCount: snap.elementCount || 0,
    metaMap: snap.metaMap || {},
    payload: {
      kind: 'agent_snapshot',
      tabId: tab.id,
      title: snap.title || tab.title,
      url: snap.url || tab.url,
      filename: 'page-elements.md',
      text: markdown,
    },
  };
}

async function highlightAgentElement(tabId, elementId, caption, risky = false) {
  if (!tabId || elementId === undefined || elementId === null) return { ok: false };
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: (id, cap, isRisky) =>
        typeof globalThis.__egoGeminiAgentHighlight === 'function'
          ? globalThis.__egoGeminiAgentHighlight(id, cap, { risky: isRisky })
          : { ok: false },
      args: [elementId, caption || '', Boolean(risky)],
    });
    return res?.[0]?.result || { ok: false };
  } catch {
    return { ok: false };
  }
}

async function clearAgentHighlight(tabId) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        if (typeof globalThis.__egoGeminiAgentClearHighlight === 'function') {
          globalThis.__egoGeminiAgentClearHighlight();
        }
      },
    });
  } catch {}
}

async function executeAgentActionOnTab(preferredTabId, action) {
  const kind = String(action?.action || '').toLowerCase().trim();
  const tab = await resolveAgentTab(preferredTabId, null, { allowNonHttp: kind === 'navigate' });

  if (kind === 'navigate') {
    const rawUrl = String(action?.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      throw new Error('出于安全限制，仅允许跳转到 http:// 或 https:// 网址');
    }
    await clearAgentHighlight(tab.id);
    await chrome.tabs.update(tab.id, { url: rawUrl });
    const settled = await waitForTabReady(tab.id, 9000);
    return {
      ok: true,
      tabId: tab.id,
      url: settled?.url || rawUrl,
      summary: `已跳转到 ${rawUrl}`,
    };
  }

  // Ensure page-agent.js is present (e.g. if page reloaded between turns)
  const check = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => typeof globalThis.__egoGeminiAgentExecute === 'function',
  });
  if (!check?.[0]?.result) {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['page-agent.js'],
    });
  }

  const execRes = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (act) => globalThis.__egoGeminiAgentExecute(act),
    args: [action],
  });
  const outcome = execRes?.[0]?.result;
  if (!outcome?.ok) {
    return {
      ok: false,
      tabId: tab.id,
      error: outcome?.error || '页面动作执行失败',
    };
  }

  // Follow newly opened active tab if clicking a target="_blank" link opened one
  await new Promise((r) => setTimeout(r, 420));
  let targetTabId = tab.id;
  try {
    const [activeNow] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (
      activeNow?.id &&
      activeNow.id !== tab.id &&
      /^https?:\/\//i.test(activeNow.url || '') &&
      !/^https:\/\/gemini\.google\.com\//i.test(activeNow.url || '')
    ) {
      targetTabId = activeNow.id;
    }
  } catch {}

  const settled = await waitForTabReady(targetTabId, 7000);
  return {
    ok: true,
    tabId: targetTabId,
    url: settled?.url || outcome.afterUrl || tab.url,
    summary: outcome.summary || `已执行 ${kind}`,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'AGENT_SNAPSHOT_TAB') {
    (async () => {
      try {
        const res = await snapshotTabForAgent(msg.tabId || null, msg.windowId || null);
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'AGENT_HIGHLIGHT_ELEMENT') {
    (async () => {
      const res = await highlightAgentElement(
        msg.tabId,
        msg.elementId,
        msg.caption,
        msg.risky === true
      );
      sendResponse(res);
    })();
    return true;
  }

  if (msg?.type === 'AGENT_CLEAR_HIGHLIGHT') {
    (async () => {
      await clearAgentHighlight(msg.tabId);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg?.type === 'AGENT_EXECUTE_ACTION') {
    (async () => {
      try {
        const res = await executeAgentActionOnTab(msg.tabId || null, msg.action);
        sendResponse(res);
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'REPORT_SCREEN_BOUNDS') {
    chrome.storage.session
      .set({
        [SESSION_KEY_SCREEN]: {
          availLeft: Number(msg.availLeft) || 0,
          availWidth: Number(msg.availWidth) || 0,
        },
      })
      .catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (msg?.type === 'GET_HOST_WINDOW') {
    (async () => {
      try {
        const windowId = await resolveHostWindowId(msg.windowId || null);
        sendResponse({ ok: true, windowId });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'REDOCK_COMPANION') {
    (async () => {
      try {
        let winId = null;
        await runCompanionOp(async () => {
          const state = await loadCompanionState();
          const existing = await findExistingCompanionWindow(state);
          const hostWin = await getBestHostWindow(msg.windowId || null, state);
          if (hostWin) {
            const w = await dockCompanionWithHost(hostWin, existing, {
              focusCompanion: msg.focus !== false,
            });
            winId = w?.id || null;
          }
        });
        sendResponse({ ok: true, windowId: winId });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'GET_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getCurrentActiveTab(msg.windowId || null);
        sendResponse({ ok: true, tab: summarizeTab(tab) });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'LIST_WINDOW_TABS') {
    (async () => {
      try {
        const targetWindowId = await resolveHostWindowId(msg.windowId || null);
        const query = targetWindowId ? { windowId: targetWindowId } : { lastFocusedWindow: true };
        const tabs = await chrome.tabs.query(query);
        const list = tabs.map(summarizeTab).filter((t) => t && t.readable);
        sendResponse({ ok: true, tabs: list });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'CAPTURE_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getCurrentActiveTab(msg.windowId || null);
        const payload = await captureTab(tab, {
          forceFullPage: msg.forceFullPage === true,
          allowGeminiSelf: msg.allowGeminiSelf === true,
        });
        sendResponse({ ok: true, payload });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'CAPTURE_MULTI_TABS') {
    (async () => {
      try {
        const payload = await captureMultipleTabs(msg.tabIds || []);
        sendResponse({ ok: true, payload });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'START_SCREENSHOT') {
    (async () => {
      try {
        const tab = await getCurrentActiveTab(msg.windowId || null);
        const res = await startScreenshotFlow(tab, { fullScreenOnly: msg.fullScreenOnly === true });
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'REGION_SCREENSHOT_RESULT') {
    (async () => {
      const cap = pendingScreenshotCapture;
      pendingScreenshotCapture = null;
      if (!cap || msg.result?.mode === 'cancel') return;
      const rects =
        msg.result?.mode === 'crop'
          ? (Array.isArray(msg.result.rects)
              ? msg.result.rects
              : msg.result.rect
                ? [msg.result.rect]
                : null)
          : null;
      await deliverToSidePanel({
        type: 'SCREENSHOT_READY',
        dataUrl: cap.dataUrl,
        rects,
        dpr: msg.result?.dpr || 1,
        title: cap.title,
        url: cap.url,
      });
      const existing = await findExistingCompanionWindow();
      if (existing?.id) {
        await chrome.windows.update(existing.id, { focused: true }).catch(() => {});
      }
    })();
    return false;
  }
});
