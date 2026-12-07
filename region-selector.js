(() => {
  // Shadow-DOM screenshot selector supporting both instant single-box capture
  // and Chrome-Glic-style multi-region capture (hold Shift or toggle "多框").
  const HOST_ID = '__ego_gemini_region_selector_host';
  document.getElementById(HOST_ID)?.remove();

  const MAX_REGIONS = 6;
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;pointer-events:auto;user-select:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 18, 24, 0.28);
        cursor: crosshair;
      }
      .active-box {
        position: fixed;
        border: 2px solid #4c8df6;
        background: rgba(76, 141, 246, 0.14);
        display: none;
        pointer-events: none;
        z-index: 2;
      }
      .saved-box {
        position: fixed;
        border: 2px solid #34a853;
        background: rgba(52, 168, 83, 0.12);
        z-index: 2;
        pointer-events: none;
      }
      .box-badge {
        position: absolute;
        top: -11px;
        left: -2px;
        background: #34a853;
        color: #fff;
        font: 700 10px/1 -apple-system, BlinkMacSystemFont, sans-serif;
        padding: 3px 6px;
        border-radius: 999px;
      }
      .box-del {
        position: absolute;
        top: -11px;
        right: -2px;
        width: 18px;
        height: 18px;
        border: none;
        border-radius: 50%;
        background: rgba(24, 26, 30, 0.9);
        color: #fff;
        font: 700 11px/1 sans-serif;
        cursor: pointer;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      .size-tag {
        position: absolute;
        bottom: -22px;
        right: 0;
        background: rgba(20, 22, 26, 0.88);
        color: #fff;
        font: 500 11px/1 -apple-system, BlinkMacSystemFont, sans-serif;
        padding: 3px 6px;
        border-radius: 4px;
        white-space: nowrap;
      }
      .bar {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 12px;
        border-radius: 999px;
        background: rgba(24, 26, 30, 0.94);
        color: #f3f4f6;
        font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.34);
        backdrop-filter: blur(8px);
        z-index: 4;
        white-space: nowrap;
      }
      .bar button {
        border: 1px solid rgba(255,255,255,0.22);
        background: rgba(255,255,255,0.1);
        color: #fff;
        font: inherit;
        font-size: 11px;
        padding: 4px 9px;
        border-radius: 999px;
        cursor: pointer;
      }
      .bar button.active {
        background: #34a853;
        border-color: transparent;
      }
      .bar button.primary {
        background: #1a73e8;
        border-color: transparent;
      }
      .bar button:hover {
        filter: brightness(1.12);
      }
    </style>
    <div class="backdrop" id="backdrop"></div>
    <div id="saved-layer"></div>
    <div class="active-box" id="active-box"><span class="size-tag" id="size-tag"></span></div>
    <div class="bar" id="bar">
      <span id="hint-text">拖拽框选（按住 Shift 可连选多框）</span>
      <button type="button" id="btn-multi">多框模式</button>
      <button type="button" class="primary" id="btn-confirm">截整屏 (Enter)</button>
      <button type="button" id="btn-cancel">取消 (Esc)</button>
    </div>
  `;

  document.documentElement.appendChild(host);

  const backdrop = shadow.getElementById('backdrop');
  const savedLayer = shadow.getElementById('saved-layer');
  const activeBox = shadow.getElementById('active-box');
  const sizeTag = shadow.getElementById('size-tag');
  const hintText = shadow.getElementById('hint-text');
  const btnMulti = shadow.getElementById('btn-multi');
  const btnConfirm = shadow.getElementById('btn-confirm');
  const btnCancel = shadow.getElementById('btn-cancel');

  let multiMode = false;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let finished = false;
  const savedRects = [];

  function renderSaved() {
    savedLayer.innerHTML = '';
    savedRects.forEach((r, idx) => {
      const el = document.createElement('div');
      el.className = 'saved-box';
      el.style.left = `${r.x}px`;
      el.style.top = `${r.y}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;

      const badge = document.createElement('span');
      badge.className = 'box-badge';
      badge.textContent = `#${idx + 1}`;
      el.appendChild(badge);

      const del = document.createElement('button');
      del.className = 'box-del';
      del.type = 'button';
      del.textContent = '×';
      del.title = '删除此框';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        savedRects.splice(idx, 1);
        renderSaved();
      });
      el.appendChild(del);

      savedLayer.appendChild(el);
    });

    btnMulti.classList.toggle('active', multiMode);
    if (savedRects.length > 0) {
      hintText.textContent = `已框选 ${savedRects.length} 个区域（可继续拖拽）`;
      btnConfirm.textContent = `附入 ${savedRects.length} 张 (Enter)`;
    } else {
      hintText.textContent = multiMode
        ? '多框模式：连续拖拽框选多个区域'
        : '拖拽框选（按住 Shift 可连选多框）';
      btnConfirm.textContent = '截整屏 (Enter)';
    }
  }

  function finish(result) {
    if (finished) return;
    finished = true;
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    host.remove();
    chrome.runtime.sendMessage({ type: 'REGION_SCREENSHOT_RESULT', result }).catch(() => {});
  }

  function updateActiveBox(curX, curY) {
    const x = Math.min(startX, curX);
    const y = Math.min(startY, curY);
    const w = Math.abs(curX - startX);
    const h = Math.abs(curY - startY);
    activeBox.style.display = 'block';
    activeBox.style.left = `${x}px`;
    activeBox.style.top = `${y}px`;
    activeBox.style.width = `${w}px`;
    activeBox.style.height = `${h}px`;
    sizeTag.textContent = `${Math.round(w)} × ${Math.round(h)}`;
    return { x, y, width: w, height: h };
  }

  backdrop.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.shiftKey) {
      multiMode = true;
      renderSaved();
    }
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    updateActiveBox(startX, startY);
  });

  function onMouseMove(e) {
    if (!dragging) return;
    updateActiveBox(e.clientX, e.clientY);
  }

  function onMouseUp(e) {
    if (!dragging) return;
    dragging = false;
    const rect = updateActiveBox(e.clientX, e.clientY);
    activeBox.style.display = 'none';

    if (rect.width < 12 || rect.height < 12) return;

    const keepAdding = multiMode || e.shiftKey || savedRects.length > 0;
    if (!keepAdding) {
      finish({ mode: 'crop', rects: [rect], dpr: window.devicePixelRatio || 1 });
      return;
    }

    if (savedRects.length < MAX_REGIONS) {
      savedRects.push(rect);
    }
    multiMode = true;
    renderSaved();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish({ mode: 'cancel' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (savedRects.length > 0) {
        finish({ mode: 'crop', rects: savedRects, dpr: window.devicePixelRatio || 1 });
      } else {
        finish({ mode: 'full' });
      }
    }
  }

  btnMulti.addEventListener('click', (e) => {
    e.stopPropagation();
    multiMode = !multiMode;
    renderSaved();
  });

  btnConfirm.addEventListener('click', (e) => {
    e.stopPropagation();
    if (savedRects.length > 0) {
      finish({ mode: 'crop', rects: savedRects, dpr: window.devicePixelRatio || 1 });
    } else {
      finish({ mode: 'full' });
    }
  });

  btnCancel.addEventListener('click', (e) => {
    e.stopPropagation();
    finish({ mode: 'cancel' });
  });

  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('keydown', onKeyDown, true);
})();
