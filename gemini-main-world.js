(() => {
  // Only activate in the direct Gemini child iframe of our Companion/Side Panel
  if (window.top === window.self || window.parent !== window.top) return;
  if (location.pathname.startsWith('/_/')) return;
  const parentOrigin = location.ancestorOrigins?.[0] || '';
  if (!parentOrigin.startsWith('chrome-extension://')) return;

  const ATTACH_EVENT = 'ego-gemini-attach-files';
  const DONE_EVENT = 'ego-gemini-file-upload-done';

  // Ensure reloading the extension can never register duplicate MAIN-world listeners
  if (typeof window.__egoGeminiMainAttachListener === 'function') {
    window.removeEventListener(ATTACH_EVENT, window.__egoGeminiMainAttachListener);
  }

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function buildFileObjects(detail) {
    const specs =
      Array.isArray(detail.files) && detail.files.length > 0
        ? detail.files
        : [
            {
              filename: detail.filename,
              mimeType: detail.mimeType,
              content: detail.content,
              base64: detail.base64,
            },
          ];

    return specs
      .filter((s) => s && s.filename && (typeof s.content === 'string' || typeof s.base64 === 'string'))
      .map((s) => {
        const body = typeof s.base64 === 'string' ? [base64ToUint8Array(s.base64)] : [s.content];
        return new File(body, s.filename, {
          type: s.mimeType || 'text/markdown',
          lastModified: Date.now(),
        });
      });
  }

  function findEditor() {
    const selectors = [
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
      '[contenteditable="true"][aria-label*="Gemini"]',
      '[contenteditable="true"][aria-label*="提示"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function pickHiddenFileInput(filesToAttach) {
    const all = [...document.querySelectorAll('input[type="file"]')];
    if (all.length === 0) return null;

    const allImages = filesToAttach.every((f) => /^image\//i.test(f.type));
    const uploaderInputs = all.filter((inp) => inp.closest('uploader'));
    const pool = uploaderInputs.length > 0 ? uploaderInputs : all;

    if (allImages) {
      return (
        pool.find((i) => /image\//i.test(i.accept || '')) ||
        pool[pool.length - 1]
      );
    }
    return (
      pool.find((i) => /\.md\b|\.pdf\b|\.txt\b/i.test(i.accept || '')) ||
      pool[pool.length - 1]
    );
  }

  function buildDataTransfer(filesToAttach, limit = filesToAttach.length) {
    const dt = new DataTransfer();
    const count = Math.min(limit, filesToAttach.length);
    for (let i = 0; i < count; i++) {
      dt.items.add(filesToAttach[i]);
    }
    return dt;
  }

  function emitDone(requestId, extra) {
    window.dispatchEvent(
      new CustomEvent(DONE_EVENT, {
        detail: { requestId, ...extra },
      })
    );
  }

  const onAttachFiles = (ev) => {
    const detail = ev?.detail;
    if (!detail?.requestId) return;

    const filesToAttach = buildFileObjects(detail);
    if (filesToAttach.length === 0) {
      emitDone(detail.requestId, { ok: false, consumed: false, error: 'no_files' });
      return;
    }

    const method = detail.method || 'paste';
    try {
      if (method === 'paste') {
        const editor = findEditor();
        if (!editor) {
          emitDone(detail.requestId, { ok: false, consumed: false, error: 'editor_not_found' });
          return;
        }
        editor.focus();
        const dt = buildDataTransfer(filesToAttach);
        const pasteEv = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        const notCanceled = editor.dispatchEvent(pasteEv);
        const consumed = !notCanceled || pasteEv.defaultPrevented === true;
        emitDone(detail.requestId, {
          ok: true,
          consumed,
          method: 'paste',
          count: dt.files.length,
        });
        return;
      }

      if (method === 'input') {
        const input = pickHiddenFileInput(filesToAttach);
        if (!input) {
          emitDone(detail.requestId, { ok: false, consumed: false, error: 'input_not_found' });
          return;
        }
        const limit = input.multiple === false ? 1 : filesToAttach.length;
        const dt = buildDataTransfer(filesToAttach, limit);
        const nativeSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'files'
        )?.set;
        if (nativeSetter) {
          nativeSetter.call(input, dt.files);
        } else {
          input.files = dt.files;
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        emitDone(detail.requestId, {
          ok: true,
          consumed: true,
          method: 'input',
          count: dt.files.length,
        });
        return;
      }

      emitDone(detail.requestId, { ok: false, consumed: false, error: `unknown_method:${method}` });
    } catch (err) {
      emitDone(detail.requestId, { ok: false, consumed: false, error: String(err) });
    }
  };

  window.__egoGeminiMainAttachListener = onAttachFiles;
  window.addEventListener(ATTACH_EVENT, onAttachFiles);
})();
