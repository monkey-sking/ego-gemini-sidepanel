(() => {
  // Only activate in the direct Gemini child iframe of our Side Panel
  // (skip top-level tabs and Gemini's own nested sub-iframes like /_/bscframe)
  if (window.top === window.self || window.parent !== window.top) return;
  if (location.pathname.startsWith('/_/')) return;

  const ALLOWED_ORIGIN = `chrome-extension://${chrome.runtime.id}`;
  const parentOrigin = location.ancestorOrigins?.[0] || '';
  if (parentOrigin !== ALLOWED_ORIGIN) return;
  if (window.__egoGeminiBridgeInstalled) return;
  window.__egoGeminiBridgeInstalled = true;
  const ATTACH_EVENT = 'ego-gemini-attach-files';
  const DONE_EVENT = 'ego-gemini-file-upload-done';
  const HIDE_MENU_STYLE_ID = '__ego_gemini_stealth_menu';
  const UI_CLEANUP_STYLE_ID = '__ego_gemini_iframe_cleanup';

  let autoLinkEnabled = true;
  let agentModeEnabled = false;
  let bypassNextSend = false;
  let sendInProgress = false;
  let attachInFlight = null;
  let lastKnownChatKey = location.pathname;
  let agentWatchToken = 0;
  let lastDispatchedActionSig = '';
  const attachedKeysInChat = new Set();
  const pendingPageRequests = new Map();
  const VALID_AGENT_ACTIONS = new Set([
    'click',
    'type',
    'select',
    'scroll',
    'press',
    'navigate',
    'wait',
    'done',
  ]);

  // Hide duplicate Google Account avatar & Google Apps grid inside Side Panel iframe
  function injectIframeCleanupCss() {
    if (document.getElementById(UI_CLEANUP_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = UI_CLEANUP_STYLE_ID;
    style.textContent = `
      a[aria-label*="Google 账号"],
      button[aria-label*="Google 账号"],
      a[aria-label*="Google Account"],
      button[aria-label*="Google Account"],
      a[aria-label*="Google 应用"],
      button[aria-label*="Google 应用"],
      a[aria-label*="Google apps"],
      button[aria-label*="Google apps"] {
        display: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function getAccountIndexFromUrl() {
    const m = location.pathname.match(/^\/u\/(\d+)\b/);
    return m ? m[1] : '0';
  }

  function readAccountInfo() {
    const accountIndex = getAccountIndexFromUrl();
    const accEl = [...document.querySelectorAll('a, button')].find((el) =>
      /Google 账号|Google Account/i.test(el.getAttribute('aria-label') || '')
    );
    const aria = accEl?.getAttribute('aria-label') || '';
    const emailMatch = aria.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
    const email = emailMatch ? emailMatch[1] : '';

    let name = '';
    if (aria) {
      const cleaned = aria
        .replace(/^Google\s*(账号|Account)\s*[：:]\s*/i, '')
        .replace(/\([^)]*@[^)]*\)/g, '')
        .replace(/,\s*Google One.*$/i, '')
        .trim();
      name = cleaned.split('\n')[0].trim();
    }

    let avatarUrl = '';
    if (accEl) {
      const imgs = [...accEl.querySelectorAll('img')];
      const realPhoto = imgs.find(
        (img) =>
          img.src &&
          /googleusercontent\.com/i.test(img.src) &&
          !/\/ring\//i.test(img.src)
      );
      avatarUrl = realPhoto?.src || '';
    }

    // Read subscription tier strictly from explicit Google AI tier phrases (never bare "Pro" from chat text)
    const safeHead = (document.body?.innerText || '')
      .slice(0, 1200)
      .replace(/(升级|Upgrade|解锁|Unlock|试用|Try)[^\n]{0,36}(Ultra|Pro|Carbon)/gi, '');
    const hasUnlockDialog = Boolean(
      document.querySelector('[role="dialog"]') &&
        /解锁|Upgrade|升级/i.test(document.querySelector('[role="dialog"]')?.innerText || '')
    );
    const modeAria =
      document
        .querySelector('button[aria-label^="打开模式选择器"], button[aria-label*="mode"]')
        ?.getAttribute('aria-label') || '';
    let tier = '';
    if (!hasUnlockDialog && (/\bGoogle AI Ultra\b/i.test(safeHead) || /\bCarbon\b/i.test(modeAria))) {
      tier = 'Ultra';
    } else if (/\bGoogle AI Pro\b/i.test(safeHead)) {
      tier = 'Pro';
    }

    return { accountIndex, name, email, avatarUrl, tier };
  }

  function reportAccountInfo() {
    const info = readAccountInfo();
    if (!info.email && !info.name && !info.tier) return false;
    window.parent.postMessage({ type: 'EGO_GEMINI_ACCOUNT_INFO', info }, ALLOWED_ORIGIN);
    return true;
  }

  function findEditor() {
    const selectors = [
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
      '[contenteditable="true"][aria-label*="Gemini"]',
      '[contenteditable="true"][aria-label*="prompt"]',
      '[contenteditable="true"][aria-label*="提示"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function findSendButton() {
    const selectors = [
      'button[aria-label="发送"]',
      'button[aria-label="Send"]',
      'button[aria-label="Send message"]',
      'button.send-button',
    ];
    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn) return btn;
    }
    return null;
  }

  function findUploadMenuTrigger() {
    const selectors = [
      'button[aria-label="上传和工具"]',
      'button[aria-label*="Upload"]',
      'button[aria-label*="Add files"]',
      'button[aria-label*="添加文件"]',
      'button[aria-label*="上传"]',
    ];
    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn) return btn;
    }
    return null;
  }

  function countAttachmentChips() {
    return document.querySelectorAll(
      [
        'button[aria-label^="close "]',
        'button[aria-label="移除附件"]',
        'button[aria-label="Remove attachment"]',
        'button[aria-label*="移除文件"]',
        'button[aria-label*="Remove file"]',
      ].join(', ')
    ).length;
  }

  function setStealthOverlay(hidden) {
    const existing = document.getElementById(HIDE_MENU_STYLE_ID);
    if (hidden) {
      if (existing) return;
      const style = document.createElement('style');
      style.id = HIDE_MENU_STYLE_ID;
      style.textContent = `
        .cdk-overlay-container {
          opacity: 0 !important;
          pointer-events: auto !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    } else if (existing) {
      existing.remove();
    }
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function sanitizeFilename(raw, ext) {
    const base =
      String(raw || 'file')
        .replace(/\.[^.\/\\]{1,5}$/, '')
        .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 44) || 'file';
    return `${base}.${ext}`;
  }

  function buildMarkdown(payload) {
    const lines = [];
    if (payload.title) lines.push(`# ${payload.title}`);
    if (payload.url) lines.push(`URL: ${payload.url}`);
    if (payload.meta) lines.push(payload.meta);
    lines.push('', payload.text || '', '');
    return lines.join('\n');
  }

  function buildInlineText(payload) {
    const label = payload.kind === 'selection' ? '网页选中内容' : '当前网页上下文';
    const metaLine = payload.meta ? `\n${payload.meta}` : '';
    return `[${label}]\n标题: ${payload.title || '(无标题)'}\n链接: ${payload.url || ''}${metaLine}\n\n${payload.text || ''}`;
  }

  function buildUploadSpecsFromPayload(payload) {
    // Explicit array of prepared file specs (e.g. multi-tab bundle with PDFs + MD)
    if (Array.isArray(payload.files) && payload.files.length > 0) {
      return payload.files;
    }
    // Single binary file (PDF or PNG screenshot)
    if (payload.kind === 'binary_file' && payload.base64) {
      const ext = payload.mimeType === 'application/pdf' ? 'pdf' : 'png';
      return [
        {
          filename: payload.filename || sanitizeFilename(payload.title || 'attachment', ext),
          mimeType: payload.mimeType || 'application/octet-stream',
          base64: payload.base64,
        },
      ];
    }
    // Text / Markdown webpage, transcript, or selection
    return [
      {
        filename: payload.filename || sanitizeFilename(payload.title || 'webpage', 'md'),
        mimeType: 'text/markdown',
        content: buildMarkdown(payload),
      },
    ];
  }

  function insertTextIntoEditor(editor, text, { replace = false } = {}) {
    const beforeLen = (editor.innerText || '').trim().length;
    editor.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      if (!replace) range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, text);
    } catch {}
    const afterLen = (editor.innerText || '').trim().length;
    if (!ok || (replace && afterLen < Math.min(text.trim().length, 20)) || (!replace && afterLen <= beforeLen)) {
      // Fallback: build Quill-friendly <p> paragraphs directly so Angular MutationObserver picks up every line
      const lines = (replace ? text : `${editor.innerText || ''}${text}`).split('\n');
      editor.innerHTML = '';
      for (const line of lines) {
        const p = document.createElement('p');
        if (line) p.textContent = line;
        else p.appendChild(document.createElement('br'));
        editor.appendChild(p);
      }
      editor.classList.remove('ql-blank');
    }
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return true;
  }

  function hasUploadingChipSpinner() {
    const spinners = document.querySelectorAll(
      'uploader-file-preview mat-spinner, uploader-file-preview mat-progress-spinner, file-preview mat-spinner, file-preview mat-progress-spinner, [class*="file-preview"] mat-spinner, [class*="file-preview"] mat-progress-spinner, [class*="file-preview"] [role="progressbar"], [aria-label*="正在上传"], [aria-label*="Uploading"]'
    );
    for (const el of spinners) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
    }
    return false;
  }

  async function waitForUploadsSettled(maxMs = 12000) {
    const deadline = Date.now() + maxMs;
    await wait(120);
    while (Date.now() < deadline) {
      if (!hasUploadingChipSpinner()) return true;
      await wait(160);
    }
    return true;
  }

  function hasMatchingChipAlready(fileSpecs) {
    if (!Array.isArray(fileSpecs) || fileSpecs.length !== 1) return false;
    const stem = (fileSpecs[0].filename || '').replace(/\.[^.]+$/, '').trim();
    if (stem.length < 4) return false;
    const prefix = stem.slice(0, 14).toLowerCase();
    const btns = document.querySelectorAll('button[aria-label^="close "]');
    for (const btn of btns) {
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      if (aria.includes(prefix)) return true;
    }
    return false;
  }

  function dispatchMainAttach(method, fileSpecs) {
    const requestId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener(DONE_EVENT, onDone);
        resolve({ ok: false, consumed: false });
      }, 1800);
      function onDone(ev) {
        if (ev?.detail?.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener(DONE_EVENT, onDone);
        resolve({
          ok: ev.detail.ok === true,
          consumed: ev.detail.consumed === true,
        });
      }
      window.addEventListener(DONE_EVENT, onDone);
      window.dispatchEvent(
        new CustomEvent(ATTACH_EVENT, {
          detail: { requestId, method, files: fileSpecs },
        })
      );
    });
  }

  async function waitForChipsMounted(beforeChips, fileSpecs, maxChecks = 18) {
    const expectedTotal = beforeChips + fileSpecs.length;
    const firstStem = (fileSpecs[0].filename || '').replace(/\.[^.]+$/, '').slice(0, 14);
    let sawAtLeastOne = false;
    for (let i = 0; i < maxChecks; i++) {
      await wait(140);
      const nowChips = countAttachmentChips();
      if (nowChips >= expectedTotal) {
        await waitForUploadsSettled();
        return true;
      }
      if (nowChips > beforeChips) {
        sawAtLeastOne = true;
        if (fileSpecs.length === 1) {
          await waitForUploadsSettled();
          return true;
        }
      }
      if (fileSpecs.length === 1 && firstStem && (document.body?.innerText || '').includes(firstStem)) {
        await waitForUploadsSettled();
        return true;
      }
    }
    if (sawAtLeastOne) {
      await waitForUploadsSettled();
    }
    return sawAtLeastOne;
  }

  // Silently attach 1..N files (MD, PDF, PNG) via MAIN-world ClipboardEvent paste
  // with direct uploader hidden-file-input fallback (strictly no duplicate uploads!)
  async function attachFilesSilently(fileSpecs) {
    if (!fileSpecs || fileSpecs.length === 0) return false;
    if (attachInFlight) {
      try {
        await attachInFlight;
      } catch {}
    }
    if (hasMatchingChipAlready(fileSpecs)) {
      await waitForUploadsSettled();
      return true;
    }

    const run = (async () => {
      const beforeChips = countAttachmentChips();
      const isPdf = fileSpecs.some((f) => f.mimeType === 'application/pdf');

      // Fast path 1: MAIN-world ClipboardEvent('paste') directly on editor (no menu open)
      const pasted = await dispatchMainAttach('paste', fileSpecs);
      if (pasted.ok) {
        // If Gemini consumed the paste event (defaultPrevented === true), the upload is already
        // in flight on Google's backend — wait patiently and NEVER trigger fallback path 2!
        const waitChecks = pasted.consumed ? (isPdf ? 120 : 85) : (isPdf ? 40 : 28);
        const mounted = await waitForChipsMounted(beforeChips, fileSpecs, waitChecks);
        if (mounted) return true;
        if (pasted.consumed || countAttachmentChips() > beforeChips || hasUploadingChipSpinner()) {
          return countAttachmentChips() > beforeChips;
        }
      }

      // Fallback path 2: ONLY if paste was NOT consumed and no upload/chip started
      if (countAttachmentChips() > beforeChips || hasUploadingChipSpinner()) {
        await waitForUploadsSettled();
        return true;
      }
      const trigger = findUploadMenuTrigger();
      if (!trigger) return false;

      setStealthOverlay(true);
      try {
        trigger.click();
        for (let i = 0; i < 10; i++) {
          await wait(60);
          if (document.querySelector('uploader input[type="file"], input[type="file"].hidden-file-input')) {
            break;
          }
        }
        const injected = await dispatchMainAttach('input', fileSpecs);
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (!injected.ok) return false;
        return await waitForChipsMounted(beforeChips, fileSpecs, isPdf ? 60 : 40);
      } finally {
        setTimeout(() => setStealthOverlay(false), 120);
      }
    })();

    attachInFlight = run;
    try {
      return await run;
    } finally {
      if (attachInFlight === run) attachInFlight = null;
    }
  }

  function syncChatChange() {
    if (location.pathname !== lastKnownChatKey) {
      const prevWasNew = /^(\/u\/\d+)?\/app\/?$/.test(lastKnownChatKey);
      const nowIsSaved = /^(\/u\/\d+)?\/app\/[A-Za-z0-9_-]{6,}/.test(location.pathname);
      lastKnownChatKey = location.pathname;
      // Only reset per-chat attachment cache on new chat or switching between different saved chats
      if (!(prevWasNew && nowIsSaved)) {
        attachedKeysInChat.clear();
      }
      notifyChatUrlIfSaved();
    }
  }

  let lastReportedChatState = '';
  function notifyChatUrlIfSaved() {
    const isSavedChat = /^(\/u\/\d+)?\/app\/[A-Za-z0-9_-]{6,}/.test(location.pathname);
    const chatUrl = isSavedChat ? `${location.origin}${location.pathname}` : '';
    const stateKey = `${getAccountIndexFromUrl()}:${chatUrl}`;
    if (stateKey === lastReportedChatState) return;
    lastReportedChatState = stateKey;
    try {
      window.parent.postMessage(
        {
          type: 'EGO_GEMINI_CHAT_URL_CHANGED',
          accountIndex: getAccountIndexFromUrl(),
          chatUrl,
        },
        ALLOWED_ORIGIN
      );
    } catch {}
  }

  function makeContextKey(payload) {
    if (!payload) return '';
    if (payload.kind === 'binary_file') {
      return `bin:${payload.url || payload.filename}`;
    }
    if (payload.kind === 'selection') {
      return `sel:${payload.url}:${payload.text.length}:${payload.text.slice(0, 48)}`;
    }
    return `page:${payload.url}`;
  }

  function requestActivePageFromParent(forAgent = false) {
    return new Promise((resolve) => {
      const requestId = `pg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = setTimeout(() => {
        pendingPageRequests.delete(requestId);
        resolve(null);
      }, 9000); // PDF fetch or transcript fetch may take a few seconds
      pendingPageRequests.set(requestId, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      window.parent.postMessage(
        {
          type: forAgent ? 'EGO_GEMINI_REQUEST_AGENT_SNAPSHOT' : 'EGO_GEMINI_REQUEST_ACTIVE_PAGE',
          requestId,
        },
        ALLOWED_ORIGIN
      );
    });
  }

  function getModelResponses() {
    return [...document.querySelectorAll('model-response')];
  }

  function getResponseBodyEl(respEl) {
    if (!respEl) return null;
    const contents = respEl.querySelectorAll('message-content');
    if (contents.length > 0) {
      return contents[contents.length - 1];
    }
    return null;
  }

  function getResponseBodyText(respEl) {
    const bodyEl = getResponseBodyEl(respEl);
    if (bodyEl) return (bodyEl.innerText || '').trim();
    if (!respEl) return '';
    // Fallback if Gemini DOM omits <message-content>: clone without model-thoughts
    const clone = respEl.cloneNode(true);
    for (const t of clone.querySelectorAll(
      'model-thoughts, .thoughts-container, [class*="thought-header"], [class*="thoughts-header"]'
    )) {
      t.remove();
    }
    return (clone.innerText || '').trim();
  }

  function isElementVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
  }

  function isGeminiStreaming(latestResp = null) {
    const btns = document.querySelectorAll(
      'button[aria-label*="停止"], button[aria-label*="Stop generating"], button[aria-label*="Stop response"], button[aria-label="Stop"], button.stop'
    );
    for (const btn of btns) {
      if (isElementVisible(btn)) return true;
    }
    if (latestResp) {
      const footer = latestResp.querySelector('.response-footer');
      if (footer && !footer.classList.contains('complete')) {
        const spin = latestResp.querySelector('mat-spinner, mat-progress-spinner, mat-progress-bar');
        if (isElementVisible(spin)) return true;
      }
    }
    return false;
  }

  function hasResponseFinishedToolbar(respEl) {
    if (!respEl) return false;
    if (respEl.querySelector('.response-footer.complete')) return true;
    const footerBtns = respEl.querySelectorAll(
      [
        'message-actions button[aria-label="答得好"]',
        'message-actions button[aria-label="答得不好"]',
        'message-actions button[aria-label="重做"]',
        'message-actions button[aria-label="复制"]',
        'message-actions button[aria-label="Good response"]',
        'message-actions button[aria-label="Bad response"]',
        'message-actions button[aria-label="Redo"]',
        'message-actions button[aria-label="Copy"]',
        'response-container-footer button[aria-label="答得好"]',
        'response-container-footer button[aria-label="Good response"]',
      ].join(', ')
    );
    for (const btn of footerBtns) {
      if (isElementVisible(btn)) return true;
    }
    return false;
  }

  const ACTION_ALIASES = {
    click: 'click',
    tap: 'click',
    press_button: 'click',
    type: 'type',
    input: 'type',
    fill: 'type',
    enter_text: 'type',
    select: 'select',
    choose: 'select',
    scroll: 'scroll',
    press: 'press',
    key: 'press',
    hotkey: 'press',
    navigate: 'navigate',
    goto: 'navigate',
    open: 'navigate',
    open_url: 'navigate',
    wait: 'wait',
    sleep: 'wait',
    done: 'done',
    finish: 'done',
    complete: 'done',
    stop: 'done',
  };

  function normalizeParsedAction(rawObj) {
    if (!rawObj) return null;
    if (Array.isArray(rawObj)) {
      for (const item of rawObj) {
        const norm = normalizeParsedAction(item);
        if (norm) return norm;
      }
      return null;
    }
    if (typeof rawObj !== 'object') return null;
    const rawAct = String(rawObj.action || rawObj.type || rawObj.tool || '').toLowerCase().trim();
    const mapped = ACTION_ALIASES[rawAct];
    if (!mapped || !VALID_AGENT_ACTIONS.has(mapped)) return null;

    const out = { ...rawObj, action: mapped };
    const rawId = out.id ?? out.element_id ?? out.elementId ?? out.target_id ?? out.target ?? out.index;
    if (rawId !== undefined && rawId !== null && rawId !== '') {
      const n = Number(String(rawId).replace(/^\[|\]$/g, ''));
      if (Number.isFinite(n)) out.id = n;
    }
    if (mapped === 'type' && out.text === undefined) {
      out.text = out.value ?? out.content ?? out.query ?? '';
    }
    if (mapped === 'navigate' && !out.url) {
      out.url = out.href ?? out.link ?? '';
    }
    if (mapped === 'done' && !out.summary) {
      out.summary = out.message ?? out.result ?? out.reason ?? '任务已完成';
    }
    return out;
  }

  function safeJsonParseRelaxed(str) {
    try {
      return JSON.parse(str);
    } catch {}
    // Strip single-line comments & trailing commas commonly emitted by LLMs
    const relaxed = str
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,\s*([}\]])/g, '$1')
      .trim();
    try {
      return JSON.parse(relaxed);
    } catch {
      return null;
    }
  }

  function tryParseActionJson(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const cleaned = rawText
      .replace(/^```(?:ego-action|json|javascript|js)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/^(?:ego-action|json)\s*\n/i, '')
      .trim();
    if (!/["'](?:action|type|tool)["']\s*:/.test(cleaned)) return null;

    // 1) Direct parse (object or array)
    const direct = normalizeParsedAction(safeJsonParseRelaxed(cleaned));
    if (direct) return direct;

    // 2) Scan balanced JSON objects from the end (handles prose before/after JSON)
    const candidates = [];
    for (let i = 0; i < cleaned.length; i++) {
      if (cleaned[i] !== '{') continue;
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let j = i; j < cleaned.length; j++) {
        const ch = cleaned[j];
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\' && inStr) {
          esc = true;
          continue;
        }
        if (ch === '"') inStr = !inStr;
        if (!inStr) {
          if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              candidates.push(cleaned.slice(i, j + 1));
              i = j;
              break;
            }
          }
        }
      }
    }

    for (let k = candidates.length - 1; k >= 0; k--) {
      const parsed = normalizeParsedAction(safeJsonParseRelaxed(candidates[k]));
      if (parsed) return parsed;
    }
    return null;
  }

  function extractActionFromResponseEl(respEl) {
    if (!respEl) return null;
    // Strictly prefer final <message-content>, never draft JSON inside <model-thoughts>
    const bodyEl = getResponseBodyEl(respEl);
    const scope = bodyEl || respEl;
    const codeNodes = [...scope.querySelectorAll('pre code, code-block code, pre, code')].filter(
      (n) => !n.closest('model-thoughts, .thoughts-container')
    );
    for (let i = codeNodes.length - 1; i >= 0; i--) {
      const parsed = tryParseActionJson(codeNodes[i].innerText || codeNodes[i].textContent || '');
      if (parsed) return parsed;
    }
    return tryParseActionJson(getResponseBodyText(respEl));
  }

  async function watchForAgentAction(prevCount, prevLastText) {
    const token = ++agentWatchToken;
    lastDispatchedActionSig = '';
    window.parent.postMessage({ type: 'EGO_GEMINI_AGENT_THINKING' }, ALLOWED_ORIGIN);

    const deadline = Date.now() + 120000;
    let seenNewResponse = false;
    let lastText = '';
    let stableTicks = 0;

    while (token === agentWatchToken && agentModeEnabled && Date.now() < deadline) {
      await wait(380);
      if (token !== agentWatchToken || !agentModeEnabled) return;

      const list = getModelResponses();
      const latest = list[list.length - 1];
      const bodyText = getResponseBodyText(latest);

      if (list.length > prevCount || (latest && bodyText && bodyText !== prevLastText)) {
        seenNewResponse = true;
      }
      if (!seenNewResponse || !latest) continue;

      const streaming = isGeminiStreaming(latest);
      const hasFinishBar = hasResponseFinishedToolbar(latest);

      // Never treat empty <message-content> (model still thinking in <model-thoughts>) as complete!
      if (!bodyText) {
        stableTicks = 0;
        continue;
      }

      if (!streaming && bodyText === lastText) {
        stableTicks++;
      } else {
        stableTicks = 0;
        lastText = bodyText;
      }

      const parsedNow = !streaming && stableTicks >= 2 ? extractActionFromResponseEl(latest) : null;
      // Complete when:
      // - footer explicitly marked .complete / visible action bar + 2 stable ticks, OR
      // - valid action JSON parsed from <message-content> and stable >= 2 ticks, OR
      // - non-empty final body settled for ~6s with no active streaming
      const isComplete =
        !streaming &&
        ((hasFinishBar && stableTicks >= 2) || Boolean(parsedNow) || stableTicks >= 16);

      if (isComplete) {
        const action = parsedNow || extractActionFromResponseEl(latest);
        if (action) {
          const sig = `${list.length}:${JSON.stringify(action)}`;
          if (sig !== lastDispatchedActionSig) {
            lastDispatchedActionSig = sig;
            window.parent.postMessage(
              { type: 'EGO_GEMINI_AGENT_ACTION_PROPOSED', action },
              ALLOWED_ORIGIN
            );
          }
        } else {
          window.parent.postMessage({ type: 'EGO_GEMINI_AGENT_NO_ACTION' }, ALLOWED_ORIGIN);
        }
        return;
      }
    }

    if (token === agentWatchToken && agentModeEnabled) {
      window.parent.postMessage({ type: 'EGO_GEMINI_AGENT_WATCH_TIMEOUT' }, ALLOWED_ORIGIN);
    }
  }

  async function waitForSendReadyAndClick() {
    for (let i = 0; i < 35; i++) {
      if (!hasUploadingChipSpinner()) {
        const btn = findSendButton();
        if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
          bypassNextSend = true;
          btn.click();
          setTimeout(() => {
            bypassNextSend = false;
          }, 450);
          return true;
        }
      }
      await wait(140);
    }
    const editor = findEditor();
    if (editor) {
      bypassNextSend = true;
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        })
      );
      setTimeout(() => {
        bypassNextSend = false;
      }, 450);
    }
    return false;
  }

  async function runAutoAttachAndSend() {
    if (sendInProgress) return;
    sendInProgress = true;
    try {
      syncChatChange();
      const forAgent = agentModeEnabled;
      const prevResponses = getModelResponses();
      const prevCount = prevResponses.length;
      const prevLastText = prevResponses.length
        ? getResponseBodyText(prevResponses[prevResponses.length - 1])
        : '';

      const payload = await requestActivePageFromParent(forAgent);
      if (!payload || (!payload.text && !payload.base64 && !payload.files?.length)) {
        await waitForSendReadyAndClick();
        return;
      }

      if (!forAgent) {
        const key = makeContextKey(payload);
        if (attachedKeysInChat.has(key)) {
          await waitForSendReadyAndClick();
          return;
        }
      }

      window.parent.postMessage(
        {
          type: 'EGO_GEMINI_AUTO_ATTACH_START',
          kind: payload.kind,
          mimeType: payload.mimeType || 'text/markdown',
        },
        ALLOWED_ORIGIN
      );

      // Fast inline path: normal text webpages & agent snapshots skip Google's 9-second
      // backend file-ingestion queue and send in ~100ms!
      // Binary files (PDF/PNG), multi-tab bundles, and huge docs still upload as files.
      const isBinaryOrMulti =
        payload.kind !== 'agent_snapshot' &&
        Boolean(payload.base64 || (Array.isArray(payload.files) && payload.files.length > 0));
      const inlineLimit = forAgent ? 14000 : 12000;
      const useFastInline =
        !isBinaryOrMulti && typeof payload.text === 'string' && payload.text.length <= inlineLimit;

      if (useFastInline) {
        const editor = findEditor();
        if (editor) {
          const userPrompt = (editor.innerText || '').trim();
          let combinedText;
          if (forAgent && payload.text.includes('{{USER_GOAL_LINE}}')) {
            combinedText = payload.text.replace('{{USER_GOAL_LINE}}', `用户目标：「${userPrompt}」`);
          } else if (forAgent) {
            combinedText = `${payload.text}\n\n用户目标：「${userPrompt}」`;
          } else {
            combinedText = `${userPrompt}\n\n---\n${buildInlineText(payload)}`;
          }
          insertTextIntoEditor(editor, combinedText, { replace: true });
          // Let Quill's MutationObserver + Angular FormControl flush before clicking Send
          await wait(240);
        }
        if (!forAgent) attachedKeysInChat.add(makeContextKey(payload));
        window.parent.postMessage(
          {
            type: 'EGO_GEMINI_AUTO_ATTACH_DONE',
            ok: true,
            usedMode: forAgent ? 'agent' : 'text',
            title: payload.title,
          },
          ALLOWED_ORIGIN
        );
      } else {
        const specs = buildUploadSpecsFromPayload(payload);
        const ok = await attachFilesSilently(specs);
        if (ok) {
          if (!forAgent) attachedKeysInChat.add(makeContextKey(payload));
          if (forAgent) {
            const editor = findEditor();
            if (editor && !(editor.innerText || '').includes('"action"')) {
              insertTextIntoEditor(editor, '\n（请按附件 page-elements.md 输出下一步 JSON 指令块）');
            }
          }
          window.parent.postMessage(
            {
              type: 'EGO_GEMINI_AUTO_ATTACH_DONE',
              ok: true,
              usedMode: forAgent ? 'agent' : payload.mimeType === 'application/pdf' ? 'pdf' : 'file',
              title: payload.title,
            },
            ALLOWED_ORIGIN
          );
        } else if (payload.text) {
          const editor = findEditor();
          if (editor) {
            if (forAgent) {
              const existing = (editor.innerText || '').trim();
              insertTextIntoEditor(editor, `${existing}\n\n${payload.text}`, { replace: true });
            } else {
              insertTextIntoEditor(editor, buildInlineText(payload));
            }
          }
          if (!forAgent) attachedKeysInChat.add(makeContextKey(payload));
          window.parent.postMessage(
            {
              type: 'EGO_GEMINI_AUTO_ATTACH_DONE',
              ok: true,
              usedMode: forAgent ? 'agent' : 'text',
              title: payload.title,
            },
            ALLOWED_ORIGIN
          );
        }
      }

      await waitForSendReadyAndClick();
      if (forAgent) {
        watchForAgentAction(prevCount, prevLastText);
      }
    } finally {
      sendInProgress = false;
    }
  }

  // Capture Enter / Cmd+Enter in Gemini editor when Auto-Link or Agent Mode is ON (strictly IME-safe!)
  // Always suppress duplicate Enter while sendInProgress so impatient retries never leak unattached prompts.
  window.addEventListener(
    'keydown',
    (e) => {
      if ((!autoLinkEnabled && !agentModeEnabled) || bypassNextSend) return;
      if (e.key !== 'Enter' || e.shiftKey || e.altKey) return;
      if (e.isComposing || e.keyCode === 229) return;

      const editor = findEditor();
      if (!editor || !editor.contains(e.target)) return;
      if (!(editor.innerText || '').trim()) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      if (!sendInProgress) {
        runAutoAttachAndSend();
      }
    },
    true
  );

  // Capture Send button click when Auto-Link or Agent Mode is ON
  window.addEventListener(
    'click',
    (e) => {
      if ((!autoLinkEnabled && !agentModeEnabled) || bypassNextSend) return;
      const sendBtn = e.target?.closest?.(
        'button[aria-label="发送"], button[aria-label="Send"], button[aria-label="Send message"], button.send-button'
      );
      if (!sendBtn || sendBtn.disabled) return;

      const editor = findEditor();
      if (!editor || !(editor.innerText || '').trim()) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      if (!sendInProgress) {
        runAutoAttachAndSend();
      }
    },
    true
  );

  // Listen for commands from sidepanel.js
  window.addEventListener('message', async (event) => {
    if (event.origin !== ALLOWED_ORIGIN) return;
    const data = event.data;
    if (!data) return;

    if (data.type === 'EGO_GEMINI_SET_AUTO_LINK') {
      autoLinkEnabled = data.enabled === true;
      return;
    }

    if (data.type === 'EGO_GEMINI_SET_AGENT_MODE') {
      agentModeEnabled = data.enabled === true;
      if (!agentModeEnabled) {
        agentWatchToken++;
      }
      return;
    }

    if (data.type === 'EGO_GEMINI_AGENT_STOP_WATCH') {
      agentWatchToken++;
      return;
    }

    if (data.type === 'EGO_GEMINI_AGENT_SEND_OBSERVATION' && data.payload) {
      if (!agentModeEnabled) return;
      const editor = findEditor();
      if (!editor) return;
      const prevResponses = getModelResponses();
      const prevCount = prevResponses.length;
      const prevLastText = prevResponses.length
        ? getResponseBodyText(prevResponses[prevResponses.length - 1])
        : '';

      sendInProgress = true;
      try {
        const obsPrompt =
          data.prompt ||
          '上一步动作已在本地执行完成，请根据最新页面元素清单输出下一步 JSON 指令块；若任务已完成请输出 done。';
        const useInlineObs = data.payload.text && data.payload.text.length <= 14000;
        if (useInlineObs) {
          const obsText = data.payload.text.includes('{{USER_GOAL_LINE}}')
            ? data.payload.text.replace('{{USER_GOAL_LINE}}', `当前步骤反馈：${obsPrompt}`)
            : `${obsPrompt}\n\n${data.payload.text}`;
          insertTextIntoEditor(editor, obsText, { replace: true });
        } else {
          const specs = buildUploadSpecsFromPayload(data.payload);
          const attached = await attachFilesSilently(specs);
          if (attached) {
            insertTextIntoEditor(editor, obsPrompt, { replace: true });
          } else if (data.payload.text) {
            insertTextIntoEditor(editor, `${obsPrompt}\n\n${data.payload.text}`, { replace: true });
          } else {
            insertTextIntoEditor(editor, obsPrompt, { replace: true });
          }
        }
        await wait(240);
        await waitForSendReadyAndClick();
      } finally {
        sendInProgress = false;
      }
      watchForAgentAction(prevCount, prevLastText);
      return;
    }

    if (data.type === 'EGO_GEMINI_ACTIVE_PAGE_RESPONSE') {
      const resolver = pendingPageRequests.get(data.requestId);
      if (resolver) {
        pendingPageRequests.delete(data.requestId);
        resolver(data.payload || null);
      }
      return;
    }

    if (data.type === 'EGO_GEMINI_RELOAD') {
      location.reload();
      return;
    }

    if (data.type === 'EGO_GEMINI_PING_ACCOUNT') {
      reportAccountInfo();
      return;
    }

    if (data.type === 'EGO_GEMINI_INJECT' && data.payload) {
      const reply = (res) => {
        event.source?.postMessage(
          { type: 'EGO_GEMINI_INJECT_RESULT', requestId: data.requestId, ...res },
          ALLOWED_ORIGIN
        );
      };

      const editor = findEditor();
      if (!editor) {
        reply({ ok: false, error: 'Gemini 正在加载，请稍等片刻' });
        return;
      }

      syncChatChange();
      const payload = data.payload;
      const isBinary = payload.kind === 'binary_file' || Array.isArray(payload.files);
      const isFastAutoSendText =
        Boolean(data.autoSendPrompt) &&
        !isBinary &&
        typeof payload.text === 'string' &&
        payload.text.length <= 12000;
      const wantFile =
        isBinary ||
        (!isFastAutoSendText &&
          (data.mode === 'file' ||
            (data.mode !== 'text' &&
              (payload.kind !== 'selection' || (payload.text || '').length > 600))));

      let usedMode = 'text';
      let attached = false;
      let attachedCount = 0;

      if (wantFile) {
        const specs = buildUploadSpecsFromPayload(payload);
        attached = await attachFilesSilently(specs);
        if (attached) {
          attachedCount = specs.length;
          if (payload.mimeType === 'application/pdf') usedMode = 'pdf';
          else if (payload.mimeType === 'image/png') usedMode = 'image';
          else usedMode = 'file';
          if (payload.url) attachedKeysInChat.add(makeContextKey(payload));
        } else if (isBinary) {
          reply({ ok: false, error: '文件上传失败，请稍后重试' });
          return;
        }
      }

      if (!attached && payload.text) {
        insertTextIntoEditor(editor, buildInlineText(payload));
        if (payload.url) attachedKeysInChat.add(makeContextKey(payload));
        usedMode = 'text';
      }

      if (data.autoSendPrompt) {
        const prefix = usedMode === 'text' ? `${data.autoSendPrompt}\n\n` : data.autoSendPrompt;
        if (usedMode === 'text') {
          const existing = editor.innerText || '';
          insertTextIntoEditor(editor, `${data.autoSendPrompt}\n\n${existing}`, { replace: true });
        } else {
          insertTextIntoEditor(editor, prefix);
        }
        reply({
          ok: true,
          usedMode,
          attachedCount,
          autoSent: true,
          truncated: payload.truncated === true,
        });
        await wait(240);
        await waitForSendReadyAndClick();
        return;
      }

      editor.focus();
      reply({
        ok: true,
        usedMode,
        attachedCount,
        truncated: payload.truncated === true,
      });
    }
  });

  injectIframeCleanupCss();
  try {
    window.parent.postMessage(
      { type: 'EGO_GEMINI_BRIDGE_READY', accountIndex: getAccountIndexFromUrl() },
      ALLOWED_ORIGIN
    );
  } catch {}
  let tries = 0;
  const infoTimer = setInterval(() => {
    tries++;
    if (reportAccountInfo() || tries >= 20) {
      clearInterval(infoTimer);
    }
  }, 600);

  // Track Gemini SPA navigation to report saved conversation URLs for per-tab memory
  window.addEventListener('popstate', () => syncChatChange());
  setInterval(() => {
    if (location.pathname !== lastKnownChatKey) {
      syncChatChange();
    } else {
      notifyChatUrlIfSaved();
    }
  }, 800);
})();
