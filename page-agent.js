(() => {
  // In-page Web Agent helper (injected on-demand via chrome.scripting).
  // Inspired by alibaba/page-agent's dehydrated DOM indexing approach:
  // assigns compact numeric IDs [1..N] to visible interactive elements,
  // draws non-blocking target highlights, and executes verified DOM actions.

  const HIGHLIGHT_ID = '__ego_gemini_agent_highlight';
  const INTERACTIVE_TAGS = new Set([
    'A',
    'BUTTON',
    'INPUT',
    'TEXTAREA',
    'SELECT',
    'SUMMARY',
    'DETAILS',
  ]);
  const INTERACTIVE_ROLES = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'option',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'checkbox',
    'radio',
    'switch',
    'slider',
  ]);
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'HEAD',
    'META',
    'LINK',
    'IFRAME',
  ]);

  function cleanText(raw, maxLen = 72) {
    const s = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
  }

  function clearHighlight() {
    document.getElementById(HIGHLIGHT_ID)?.remove();
  }

  function isOwnOverlay(el) {
    const id = el.id || '';
    return id.startsWith('__ego_gemini_');
  }

  function isVisibleElement(el, rect) {
    if (!rect || rect.width < 6 || rect.height < 6) return false;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    // Focus on viewport + modest lookahead above/below
    if (rect.bottom < -120 || rect.top > vh + 240) return false;
    if (rect.right < -20 || rect.left > vw + 20) return false;

    const cs = window.getComputedStyle(el);
    if (!cs) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
      return false;
    }
    if (parseFloat(cs.opacity || '1') <= 0.05) return false;
    if (cs.pointerEvents === 'none' && !INTERACTIVE_TAGS.has(el.tagName)) return false;
    return true;
  }

  function isEditable(el) {
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      return !['hidden', 'button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image'].includes(
        t
      );
    }
    return el.isContentEditable === true;
  }

  function isInteractiveElement(el, rect) {
    const tag = el.tagName;
    if (tag === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') {
      return false;
    }
    if (tag === 'A' && !el.hasAttribute('href') && !el.getAttribute('role') && !el.onclick) {
      return false;
    }
    if (INTERACTIVE_TAGS.has(tag)) return true;

    const role = (el.getAttribute('role') || '').toLowerCase();
    if (INTERACTIVE_ROLES.has(role)) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute('onclick')) return true;

    const tabIndex = el.getAttribute('tabindex');
    if (tabIndex !== null && tabIndex !== '-1' && rect.width <= 640 && rect.height <= 180) {
      return true;
    }

    // Compact pointer-cursor controls (SPA clickable cards/chips/icons)
    if (rect.width <= 460 && rect.height <= 110) {
      const cs = window.getComputedStyle(el);
      if (cs?.cursor === 'pointer') {
        const hasInteractiveChild = el.querySelector(
          'a[href], button, input, textarea, select, [role="button"], [role="link"]'
        );
        if (!hasInteractiveChild) {
          const label = getElementLabel(el);
          if (label.length >= 1 && label.length <= 80) return true;
        }
      }
    }
    return false;
  }

  function getAssociatedLabel(el) {
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl?.innerText) return cleanText(lbl.innerText, 56);
      } catch {}
    }
    const parentLabel = el.closest?.('label');
    if (parentLabel && parentLabel !== el) {
      return cleanText(parentLabel.innerText, 56);
    }
    return '';
  }

  function getElementLabel(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return cleanText(aria, 64);

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText || '')
        .filter(Boolean);
      if (parts.length > 0) return cleanText(parts.join(' '), 64);
    }

    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const assoc = getAssociatedLabel(el);
      if (assoc) return assoc;
      const ph = el.getAttribute('placeholder');
      if (ph) return cleanText(ph, 64);
      const name = el.getAttribute('name');
      if (name) return cleanText(name, 48);
      if (el.tagName === 'INPUT' && el.value && ['submit', 'button'].includes((el.type || '').toLowerCase())) {
        return cleanText(el.value, 56);
      }
    }

    const title = el.getAttribute('title');
    const text = cleanText(el.innerText || el.textContent || '', 64);
    if (text) return text;
    if (title) return cleanText(title, 64);
    const imgAlt = el.querySelector?.('img[alt]')?.getAttribute('alt');
    if (imgAlt) return cleanText(imgAlt, 56);
    return '';
  }

  function collectElements(root, out, maxCount) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node && out.length < maxCount) {
      if (SKIP_TAGS.has(node.tagName) || isOwnOverlay(node)) {
        node = walker.nextNode();
        continue;
      }

      const rect = node.getBoundingClientRect();
      if (isVisibleElement(node, rect) && isInteractiveElement(node, rect)) {
        // Avoid duplicate nested interactive container with identical label & near-identical box
        const label = getElementLabel(node);
        const dup = out.some(
          (prev) =>
            prev.el.contains(node) &&
            prev.label === label &&
            Math.abs(prev.rect.left - rect.left) < 4 &&
            Math.abs(prev.rect.top - rect.top) < 4 &&
            Math.abs(prev.rect.width - rect.width) < 8
        );
        if (!dup && (label || isEditable(node) || node.tagName === 'SELECT' || node.tagName === 'INPUT')) {
          out.push({ el: node, rect, label });
        }
      }

      if (node.shadowRoot && out.length < maxCount) {
        collectElements(node.shadowRoot, out, maxCount);
      }
      node = walker.nextNode();
    }
  }

  function describeElement(item) {
    const { id, el, label } = item;
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
    const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';

    let kind = tag;
    if (tag === 'a') kind = 'link';
    else if (tag === 'input') kind = `input[${type}]`;
    else if (role && tag !== 'button' && tag !== 'select' && tag !== 'textarea') kind = role;

    const attrs = [];
    if (label) attrs.push(`"${label}"`);

    if (tag === 'input' || tag === 'textarea') {
      const ph = cleanText(el.getAttribute('placeholder') || '', 40);
      if (ph && ph !== label) attrs.push(`placeholder="${ph}"`);
      if (type === 'checkbox' || type === 'radio') {
        attrs.push(el.checked ? 'checked=true' : 'checked=false');
      } else if (type === 'password') {
        attrs.push(el.value ? 'value="***"' : 'value=""');
      } else if (el.value) {
        attrs.push(`value="${cleanText(el.value, 40)}"`);
      }
    } else if (el.isContentEditable) {
      const val = cleanText(el.innerText || '', 40);
      if (val) attrs.push(`value="${val}"`);
    } else if (tag === 'select') {
      const curOpt = el.options?.[el.selectedIndex];
      if (curOpt) attrs.push(`value="${cleanText(curOpt.text, 30)}"`);
      const opts = [...(el.options || [])]
        .slice(0, 10)
        .map((o) => cleanText(o.text, 24))
        .filter(Boolean);
      if (opts.length > 0) attrs.push(`options=[${opts.map((o) => `"${o}"`).join(', ')}]`);
    } else if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (href && !href.startsWith('javascript:') && href !== '#') {
        attrs.push(`href="${cleanText(href, 56)}"`);
      }
    }

    if (el.getAttribute('aria-expanded') === 'true') attrs.push('expanded');
    if (el.getAttribute('aria-selected') === 'true') attrs.push('selected');
    if (disabled) attrs.push('disabled');

    return `[${id}] ${kind} ${attrs.join(' ')}`.trim();
  }

  function extractVisibleTextSnippet(maxChars) {
    const raw = (document.body?.innerText || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return raw.slice(0, maxChars);
  }

  function getScrollInfo() {
    const se = document.scrollingElement || document.documentElement || document.body;
    const scrollTop = Math.round(se?.scrollTop || window.scrollY || 0);
    const scrollHeight = Math.round(se?.scrollHeight || document.body?.scrollHeight || 0);
    const clientHeight = Math.round(window.innerHeight || se?.clientHeight || 800);
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const scrollPct = maxScroll > 0 ? Math.min(100, Math.round((scrollTop / maxScroll) * 100)) : 100;
    return {
      scrollTop,
      scrollHeight,
      clientHeight,
      maxScroll,
      scrollPct,
      canScrollDown: scrollTop + 20 < maxScroll,
      canScrollUp: scrollTop > 20,
    };
  }

  function snapshotPage({ maxElements = 110, maxTextChars = 1400 } = {}) {
    clearHighlight();
    const collected = [];
    collectElements(document.body || document.documentElement, collected, maxElements);

    const items = collected.map((entry, idx) => ({
      id: idx + 1,
      el: entry.el,
      rect: {
        left: entry.rect.left,
        top: entry.rect.top,
        width: entry.rect.width,
        height: entry.rect.height,
      },
      label: entry.label,
      tag: entry.el.tagName,
      role: (entry.el.getAttribute('role') || '').toLowerCase(),
      name: entry.el.getAttribute('name') || '',
      href: entry.el.tagName === 'A' ? entry.el.getAttribute('href') || '' : '',
    }));

    globalThis.__egoGeminiAgentRegistry = {
      url: location.href,
      ts: Date.now(),
      items,
    };

    const lines = [];
    const metaMap = {};
    for (const item of items) {
      const el = item.el;
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute('role') || '').toLowerCase();
      const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
      const href = tag === 'a' ? el.href || '' : '';
      lines.push(describeElement(item));
      metaMap[item.id] = {
        tag,
        role,
        type,
        label: item.label || tag,
        href,
        name: el.getAttribute('name') || '',
        autocomplete: el.getAttribute('autocomplete') || '',
      };
    }

    const scroll = getScrollInfo();
    return {
      url: location.href,
      title: document.title || location.href,
      scroll,
      elementCount: items.length,
      elementsText: lines.join('\n'),
      textSnippet: extractVisibleTextSnippet(maxTextChars),
      metaMap,
    };
  }

  function lookupElement(id) {
    const reg = globalThis.__egoGeminiAgentRegistry;
    if (!reg || !Array.isArray(reg.items)) return null;
    const found = reg.items.find((item) => item.id === Number(id));
    if (!found) return null;
    if (found.el?.isConnected) return found;

    // Auto-heal SPA re-renders (React/X/YouTube): re-bind by tag/role/label/href closest to old rect
    const live = [];
    collectElements(document.body || document.documentElement, live, 140);
    let best = null;
    let bestScore = -1;
    for (const cand of live) {
      let score = 0;
      if (cand.el.tagName === found.tag) score += 3;
      if (found.role && (cand.el.getAttribute('role') || '').toLowerCase() === found.role) score += 2;
      if (found.href && cand.el.tagName === 'A' && cand.el.getAttribute('href') === found.href) score += 6;
      if (found.name && cand.el.getAttribute('name') === found.name) score += 5;
      if (found.label && cand.label === found.label) score += 6;
      else if (found.label && cand.label && cand.label.includes(found.label.slice(0, 12))) score += 3;
      if (score < 6) continue;
      const dist =
        Math.abs(cand.rect.left - (found.rect?.left || 0)) +
        Math.abs(cand.rect.top - (found.rect?.top || 0));
      const finalScore = score * 1000 - Math.min(dist, 900);
      if (finalScore > bestScore) {
        bestScore = finalScore;
        best = cand;
      }
    }
    if (best) {
      found.el = best.el;
      found.rect = best.rect;
      return found;
    }
    return null;
  }

  function highlightElement(id, caption = '', { risky = false } = {}) {
    clearHighlight();
    const found = lookupElement(id);
    if (!found) return { ok: false, error: `找不到编号 [${id}] 对应的元素` };

    const el = found.el;
    try {
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
    } catch {}

    const rect = el.getBoundingClientRect();
    const pad = 4;
    const color = risky ? '#e37400' : '#1a73e8';
    const bg = risky ? 'rgba(227, 116, 0, 0.14)' : 'rgba(26, 115, 232, 0.12)';

    const box = document.createElement('div');
    box.id = HIGHLIGHT_ID;
    box.style.cssText = [
      'position:fixed',
      `left:${Math.max(2, rect.left - pad)}px`,
      `top:${Math.max(2, rect.top - pad)}px`,
      `width:${Math.max(16, rect.width + pad * 2)}px`,
      `height:${Math.max(16, rect.height + pad * 2)}px`,
      `border:2.5px solid ${color}`,
      `background:${bg}`,
      'border-radius:7px',
      `box-shadow:0 0 0 4px ${risky ? 'rgba(227,116,0,0.2)' : 'rgba(26,115,232,0.18)'}`,
      'z-index:2147483647',
      'pointer-events:none',
      'transition:all 0.14s ease',
    ].join(';');

    if (caption) {
      const badge = document.createElement('div');
      const placeBelow = rect.top < 36;
      badge.textContent = caption;
      badge.style.cssText = [
        'position:absolute',
        placeBelow ? 'top:calc(100% + 6px)' : 'bottom:calc(100% + 6px)',
        'left:0',
        `background:${color}`,
        'color:#fff',
        'font:600 11px/1.3 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif',
        'padding:3px 8px',
        'border-radius:999px',
        'white-space:nowrap',
        'max-width:300px',
        'overflow:hidden',
        'text-overflow:ellipsis',
        'box-shadow:0 4px 12px rgba(0,0,0,0.22)',
      ].join(';');
      box.appendChild(badge);
    }

    document.documentElement.appendChild(box);
    return { ok: true };
  }

  function setNativeValue(el, value) {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
  }

  function dispatchKey(target, key) {
    const keyMap = {
      Enter: { code: 'Enter', keyCode: 13 },
      Escape: { code: 'Escape', keyCode: 27 },
      Tab: { code: 'Tab', keyCode: 9 },
      Backspace: { code: 'Backspace', keyCode: 8 },
      ArrowDown: { code: 'ArrowDown', keyCode: 40 },
      ArrowUp: { code: 'ArrowUp', keyCode: 38 },
    };
    const meta = keyMap[key] || { code: key, keyCode: key.length === 1 ? key.charCodeAt(0) : 0 };
    const opts = {
      key,
      code: meta.code,
      keyCode: meta.keyCode,
      which: meta.keyCode,
      bubbles: true,
      cancelable: true,
    };
    const kd = new KeyboardEvent('keydown', opts);
    const notCancelled = target.dispatchEvent(kd);
    if (key === 'Enter') {
      target.dispatchEvent(new KeyboardEvent('keypress', opts));
    }
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
    return notCancelled;
  }

  function findPrimaryScrollableContainer() {
    const se = document.scrollingElement || document.documentElement;
    if (se && se.scrollHeight - se.clientHeight > 40) return se;
    let best = se;
    let bestDelta = 0;
    const all = document.querySelectorAll('main, [role="main"], section, div');
    for (let i = 0; i < Math.min(all.length, 300); i++) {
      const el = all[i];
      const delta = el.scrollHeight - el.clientHeight;
      if (delta > bestDelta && el.clientHeight > 220) {
        const cs = window.getComputedStyle(el);
        if (cs && /(auto|scroll)/.test(cs.overflowY)) {
          best = el;
          bestDelta = delta;
        }
      }
    }
    return best;
  }

  async function executeAction(action) {
    clearHighlight();
    if (!action || typeof action.action !== 'string') {
      return { ok: false, error: '无效的动作格式' };
    }

    const kind = action.action.toLowerCase().trim();
    const prevUrl = location.href;

    if (kind === 'click') {
      const found = lookupElement(action.id);
      if (!found) {
        return { ok: false, error: `找不到编号 [${action.id}] 的元素（页面可能已刷新）` };
      }
      const el = found.el;
      try {
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      } catch {}
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const topAtPoint = document.elementFromPoint(cx, cy);
      const target = topAtPoint && el.contains(topAtPoint) ? topAtPoint : el;
      const pointerOpts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: cx,
        clientY: cy,
        button: 0,
        buttons: 1,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
      };
      const mouseOpts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: cx,
        clientY: cy,
        button: 0,
        buttons: 1,
      };

      try {
        el.focus?.({ preventScroll: true });
      } catch {}
      target.dispatchEvent(new PointerEvent('pointerdown', pointerOpts));
      target.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
      target.dispatchEvent(new PointerEvent('pointerup', { ...pointerOpts, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
      target.click();

      return {
        ok: true,
        summary: `已点击 [${found.id}] ${found.label || el.tagName.toLowerCase()}`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    if (kind === 'type') {
      const found = lookupElement(action.id);
      if (!found) {
        return { ok: false, error: `找不到编号 [${action.id}] 的输入框` };
      }
      const el = found.el;
      const text = String(action.text ?? '');
      const clear = action.clear !== false;

      try {
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        el.focus();
      } catch {}

      if (el.isContentEditable) {
        if (clear) {
          try {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            sel?.removeAllRanges();
            sel?.addRange(range);
            document.execCommand('delete', false);
          } catch {
            el.textContent = '';
          }
        }
        let inserted = false;
        try {
          inserted = document.execCommand('insertText', false, text);
        } catch {}
        if (!inserted) {
          el.textContent = clear ? text : (el.textContent || '') + text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        }
      } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        const nextVal = clear ? text : `${el.value || ''}${text}`;
        setNativeValue(el, nextVal);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        return { ok: false, error: `元素 [${action.id}] 不是可输入控件` };
      }

      if (action.pressEnter) {
        const notCancelled = dispatchKey(el, 'Enter');
        if (notCancelled && el.form) {
          try {
            if (typeof el.form.requestSubmit === 'function') {
              el.form.requestSubmit();
            } else {
              el.form.submit();
            }
          } catch {}
        }
      }

      return {
        ok: true,
        summary: `已在 [${found.id}] 输入 "${cleanText(text, 32)}"${action.pressEnter ? ' 并回车' : ''}`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    if (kind === 'select') {
      const found = lookupElement(action.id);
      if (!found || found.el.tagName !== 'SELECT') {
        return { ok: false, error: `找不到编号 [${action.id}] 的下拉选择框` };
      }
      const sel = found.el;
      const wanted = String(action.value ?? '').trim();
      const opts = [...sel.options];
      const match =
        opts.find((o) => o.value === wanted) ||
        opts.find((o) => o.text.trim() === wanted) ||
        opts.find((o) => o.text.toLowerCase().includes(wanted.toLowerCase()));
      if (!match) {
        return { ok: false, error: `下拉框 [${action.id}] 中没有选项 "${wanted}"` };
      }
      sel.focus();
      setNativeValue(sel, match.value);
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ok: true,
        summary: `已选择 [${found.id}] -> "${cleanText(match.text, 32)}"`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    if (kind === 'scroll') {
      const dir = String(action.direction || 'down').toLowerCase();
      const amount = Math.min(2400, Math.max(120, Number(action.amount) || Math.round(window.innerHeight * 0.72)));
      const container = findPrimaryScrollableContainer();
      const isDoc =
        container === document.scrollingElement ||
        container === document.documentElement ||
        container === document.body;

      if (dir === 'top') {
        if (isDoc) window.scrollTo({ top: 0, behavior: 'instant' });
        else container.scrollTop = 0;
      } else if (dir === 'bottom') {
        if (isDoc) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        else container.scrollTop = container.scrollHeight;
      } else {
        const delta = dir === 'up' ? -amount : amount;
        if (isDoc) window.scrollBy({ top: delta, behavior: 'instant' });
        else container.scrollTop += delta;
      }

      const scroll = getScrollInfo();
      return {
        ok: true,
        summary: `已滚动页面 (${dir}，当前进度 ${scroll.scrollPct}%)`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    if (kind === 'press') {
      let target = document.activeElement || document.body;
      if (action.id !== undefined && action.id !== null) {
        const found = lookupElement(action.id);
        if (found) {
          target = found.el;
          try {
            target.focus();
          } catch {}
        }
      }
      const key = String(action.key || 'Enter');
      dispatchKey(target, key);
      return {
        ok: true,
        summary: `已按下按键 ${key}`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    if (kind === 'wait') {
      const ms = Math.min(3500, Math.max(250, Number(action.ms) || 1000));
      await new Promise((r) => setTimeout(r, ms));
      return {
        ok: true,
        summary: `已等待 ${ms}ms`,
        prevUrl,
        afterUrl: location.href,
      };
    }

    return { ok: false, error: `不支持的动作类型: ${kind}` };
  }

  globalThis.__egoGeminiAgentSnapshot = snapshotPage;
  globalThis.__egoGeminiAgentHighlight = highlightElement;
  globalThis.__egoGeminiAgentClearHighlight = clearHighlight;
  globalThis.__egoGeminiAgentExecute = executeAction;
})();
