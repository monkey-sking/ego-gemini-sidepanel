(() => {
  // Injected on-demand alongside vendor/defuddle.full.js
  // Exposes globalThis.__egoGeminiExtractPage(options)

  function formatTimestamp(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function decodeHtmlEntities(str) {
    const el = document.createElement('textarea');
    el.innerHTML = str;
    return el.value;
  }

  function pickPreferredTrack(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const score = (t) => {
      const lang = String(t.languageCode || t.lan || '').toLowerCase();
      const auto = t.kind === 'asr' || lang.startsWith('ai-') ? 0 : 10;
      if (lang.includes('zh-hans') || lang === 'zh-cn') return 100 + auto;
      if (lang.includes('zh-hant') || lang === 'zh-tw' || lang === 'zh-hk') return 90 + auto;
      if (lang.startsWith('zh')) return 80 + auto;
      if (lang.startsWith('en')) return 60 + auto;
      return 20 + auto;
    };
    return [...tracks].sort((a, b) => score(b) - score(a))[0];
  }

  async function extractYouTubeVideo(maxChars, ytPlayerData) {
    const title =
      ytPlayerData?.title ||
      document.querySelector('h1.ytd-watch-metadata, h1.title')?.textContent?.trim() ||
      document.title.replace(/\s*-\s*YouTube$/i, '').trim();
    const author =
      ytPlayerData?.author ||
      document.querySelector('#owner #channel-name a, ytd-channel-name a')?.textContent?.trim() ||
      '';
    const description = (ytPlayerData?.shortDescription || '').trim();

    let transcriptLines = [];
    let trackLang = '';

    // 1) Try captionTracks from MAIN-world ytInitialPlayerResponse
    let tracks = ytPlayerData?.captionTracks || [];
    // Fallback: parse captionTracks from inline scripts if not passed
    if (tracks.length === 0) {
      for (const script of document.scripts) {
        const txt = script.textContent || '';
        if (!txt.includes('"captionTracks":')) continue;
        const m = txt.match(/"captionTracks":(\[[\s\S]*?\])(?:,"audioTracks"|,"translationLanguages"|\})/);
        if (m) {
          try {
            tracks = JSON.parse(m[1]);
            break;
          } catch {}
        }
      }
    }

    const bestTrack = pickPreferredTrack(tracks);
    if (bestTrack?.baseUrl) {
      trackLang = bestTrack.languageCode || '';
      try {
        const jsonUrl = bestTrack.baseUrl.includes('fmt=')
          ? bestTrack.baseUrl.replace(/fmt=[^&]+/, 'fmt=json3')
          : `${bestTrack.baseUrl}&fmt=json3`;
        const resp = await fetch(jsonUrl, { credentials: 'include' });
        if (resp.ok) {
          const ct = resp.headers.get('content-type') || '';
          const raw = await resp.text();
          if (ct.includes('json') || raw.trim().startsWith('{')) {
            const data = JSON.parse(raw);
            for (const ev of data.events || []) {
              const segText = (ev.segs || [])
                .map((s) => s.utf8 || '')
                .join('')
                .replace(/\s+/g, ' ')
                .trim();
              if (!segText) continue;
              transcriptLines.push(`[${formatTimestamp((ev.tStartMs || 0) / 1000)}] ${segText}`);
            }
          } else if (raw.includes('<text')) {
            const doc = new DOMParser().parseFromString(raw, 'text/xml');
            for (const node of doc.querySelectorAll('text')) {
              const segText = decodeHtmlEntities(node.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
              if (!segText) continue;
              transcriptLines.push(`[${formatTimestamp(node.getAttribute('start'))}] ${segText}`);
            }
          }
        }
      } catch {}
    }

    // 2) Fallback: read already-opened YouTube transcript panel in DOM
    if (transcriptLines.length === 0) {
      const segs = document.querySelectorAll('ytd-transcript-segment-renderer');
      for (const seg of segs) {
        const ts = seg.querySelector('.segment-timestamp')?.textContent?.trim() || '';
        const text = seg.querySelector('.segment-text')?.textContent?.trim() || '';
        if (text) transcriptLines.push(ts ? `[${ts}] ${text}` : text);
      }
    }

    const sections = [];
    if (author) sections.push(`频道: ${author}`);
    if (transcriptLines.length > 0) {
      sections.push(`## 视频字幕${trackLang ? ` (${trackLang})` : ''}\n${transcriptLines.join('\n')}`);
    } else {
      sections.push('> 注：该 YouTube 视频未提供可读取的 CC 字幕，以下为视频简介信息（Gemini 也可直接结合上方 YouTube 链接分析）。');
    }
    if (description) {
      sections.push(`## 视频简介\n${description.slice(0, 4000)}`);
    }

    const fullText = sections.join('\n\n').trim();
    return {
      kind: 'video',
      title,
      url: location.href,
      meta: author ? `Platform: YouTube | Channel: ${author}` : 'Platform: YouTube',
      text: fullText.slice(0, maxChars),
      truncated: fullText.length > maxChars,
      hasTranscript: transcriptLines.length > 0,
    };
  }

  async function extractBilibiliVideo(maxChars) {
    const title =
      document.querySelector('h1.video-title, .video-info-title h1')?.textContent?.trim() ||
      document.title.replace(/_哔哩哔哩.*$/, '').trim();
    const author =
      document.querySelector('.up-name, a.username')?.textContent?.trim() || '';
    const desc =
      document.querySelector('.basic-desc-info, .desc-info-text')?.textContent?.trim() || '';

    let transcriptLines = [];
    let trackLang = '';

    const bvidMatch = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
    if (bvidMatch) {
      const bvid = bvidMatch[1];
      try {
        const viewResp = await fetch(
          `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
          { credentials: 'include' }
        );
        const viewJson = await viewResp.json();
        const aid = viewJson?.data?.aid;
        const pParam = Number(new URLSearchParams(location.search).get('p') || '1');
        const pages = viewJson?.data?.pages || [];
        const cid = pages[pParam - 1]?.cid || viewJson?.data?.cid;

        if (aid && cid) {
          const playerResp = await fetch(
            `https://api.bilibili.com/x/player/wbi/v2?aid=${aid}&cid=${cid}`,
            { credentials: 'include' }
          );
          const playerJson = await playerResp.json();
          const subtitles = playerJson?.data?.subtitle?.subtitles || [];
          const best = pickPreferredTrack(subtitles);
          if (best?.subtitle_url) {
            trackLang = best.lan_doc || best.lan || '';
            const subUrl = best.subtitle_url.startsWith('//')
              ? `https:${best.subtitle_url}`
              : best.subtitle_url;
            const subResp = await fetch(subUrl);
            if (subResp.ok) {
              const subJson = await subResp.json();
              for (const item of subJson.body || []) {
                const line = String(item.content || '').replace(/\s+/g, ' ').trim();
                if (line) transcriptLines.push(`[${formatTimestamp(item.from)}] ${line}`);
              }
            }
          }
        }
      } catch {}
    }

    const sections = [];
    if (author) sections.push(`UP主: ${author}`);
    if (transcriptLines.length > 0) {
      sections.push(`## 视频字幕${trackLang ? ` (${trackLang})` : ''}\n${transcriptLines.join('\n')}`);
    } else {
      sections.push('> 注：该 B站视频暂无公开 CC 字幕，以下为视频标题与简介。');
    }
    if (desc) sections.push(`## 视频简介\n${desc.slice(0, 4000)}`);

    const fullText = sections.join('\n\n').trim();
    return {
      kind: 'video',
      title,
      url: location.href,
      meta: author ? `Platform: Bilibili | UP: ${author}` : 'Platform: Bilibili',
      text: fullText.slice(0, maxChars),
      truncated: fullText.length > maxChars,
      hasTranscript: transcriptLines.length > 0,
    };
  }

  async function extractArticleWithDefuddle(maxChars) {
    const titleFallback = (document.title || '').trim();
    let title = titleFallback;
    let metaParts = [];
    let text = '';

    // 1) Try Defuddle (MIT, Obsidian official Markdown extractor)
    if (typeof globalThis.Defuddle === 'function') {
      try {
        const defuddle = new globalThis.Defuddle(document, {
          markdown: true,
          url: location.href,
        });
        const parsed =
          typeof defuddle.parseAsync === 'function'
            ? await defuddle.parseAsync()
            : defuddle.parse();
        if (parsed?.title) title = String(parsed.title).trim();
        if (parsed?.author) metaParts.push(`Author: ${parsed.author}`);
        if (parsed?.published) metaParts.push(`Published: ${parsed.published}`);
        if (parsed?.content && String(parsed.content).trim().length >= 80) {
          text = String(parsed.content).trim();
        }
      } catch {}
    }

    // 2) Clean DOM fallback if Defuddle returned little/no text (e.g. dynamic SPA)
    if (text.length < 80) {
      const root =
        document.querySelector('article') ||
        document.querySelector('main') ||
        document.querySelector('[role="main"]') ||
        document.body;
      if (root) {
        const clone = root.cloneNode(true);
        clone
          .querySelectorAll(
            'script, style, noscript, template, svg, canvas, iframe, nav, footer, aside, [role="navigation"], [aria-hidden="true"]'
          )
          .forEach((el) => el.remove());
        text = (clone.innerText || clone.textContent || '')
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
      if (text.length < 100 && document.body && root !== document.body) {
        text = (document.body.innerText || '')
          .replace(/\r\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
    }

    return {
      kind: 'page',
      title,
      url: location.href,
      meta: metaParts.join(' | '),
      text: text.slice(0, maxChars),
      truncated: text.length > maxChars,
    };
  }

  globalThis.__egoGeminiExtractPage = async function ({
    maxChars = 42000,
    forceFullPage = false,
    ytPlayerData = null,
  } = {}) {
    const selection =
      !forceFullPage && window.getSelection
        ? window.getSelection().toString().trim()
        : '';
    if (selection) {
      return {
        kind: 'selection',
        title: (document.title || '').trim(),
        url: location.href,
        text: selection.slice(0, maxChars),
        truncated: selection.length > maxChars,
      };
    }

    const host = location.hostname.toLowerCase();
    if (
      (host.endsWith('youtube.com') &&
        (location.pathname === '/watch' || location.pathname.startsWith('/shorts/'))) ||
      host === 'youtu.be'
    ) {
      return await extractYouTubeVideo(maxChars, ytPlayerData);
    }

    if (host.endsWith('bilibili.com') && location.pathname.startsWith('/video/')) {
      return await extractBilibiliVideo(maxChars);
    }

    return await extractArticleWithDefuddle(maxChars);
  };
})();
