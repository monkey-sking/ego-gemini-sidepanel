# Gemini Side Panel (`ego-gemini-sidepanel`)

<!-- badges:start -->
[![Last commit](https://img.shields.io/github/last-commit/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/commits/main) [![JavaScript](https://img.shields.io/github/languages/top/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/search?l=JavaScript) [![Stars](https://img.shields.io/github/stars/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/stargazers) [![Forks](https://img.shields.io/github/forks/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/network/members) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](./LICENSE)
<!-- badges:end -->

English | [简体中文](./README.zh-CN.md)

**A zero-backend, local-first Manifest V3 companion panel for native Gemini Web (`v3.3.0`) — with auto webpage/PDF/video context, multi-region screenshot, persistent per-tab chat memory, visual Ultra/Pro switching, and a human-in-the-loop Web Agent Mode.**

> You already pay for Google AI Pro or Ultra, yet using Gemini alongside webpages still means endless copy-pasting, broken `chrome.sidePanel` iframes, or paying another $20/month for a third-party sidebar wrapper.
>
> **Gemini Side Panel** runs 100% locally in your Chromium browser — reusing your own Gemini Web session with zero proxy servers, zero extra subscription fees, and zero Google RPC auth errors.

---

## Why Trust It? (Honest Comparison, Boundaries & Real Benchmarks)

Before installing any browser extension that reads pages or interacts with your logged-in AI workspace, two fair questions matter: **How does it compare against Chrome's built-in Gemini or popular sidebars?** and **Why is it safe to trust?**

### 1. Where Gemini Side Panel Wins — and When NOT to Use It

| Alternative | Approach | Where Gemini Side Panel Wins | Where the Alternative Wins (Honest Trade-off) |
| --- | --- | --- | --- |
| **Chrome Built-in "Gemini in Chrome"** *(official Google feature)* | Native Chrome browser chrome integration | Works on **any Chromium browser** (Ego Lite, Arc, Brave, Edge, Vivaldi, Chrome) regardless of region/language rollout; **visual Ultra/Pro multi-account switching**; **multi-region screenshot (up to 6 boxes)**; **local `file://` PDF & Markdown**; **YouTube & Bilibili subtitles**; **persistent per-tab & URL chat memory**; **open-source Web Agent Mode** | **Use Chrome's built-in Gemini** if you only use US/EN Chrome on one Google account and want zero extra popup window + native Live voice integration |
| **Sider / Monica / Harpa AI** *(commercial multi-model sidebars)* | Cloud-relayed SaaS sidebar + proprietary subscription | **$0 extra subscription** (directly uses your own Google AI Pro/Ultra web plan, including `4 Carbon` + thinking levels & Gemini Notebooks); **100% local-first with zero third-party cloud relay**; MIT open-source | Multi-provider switching in one UI (Claude + ChatGPT + DeepSeek + Gemini), cloud sync across devices, and commercial writing/OCR suites |
| **Generic `chrome.sidePanel` Iframe Wrappers** *(OSS MV3 sidebar wrappers)* | Embeds `gemini.google.com` inside native `chrome.sidePanel` (`tabId = -1`) | Solves Chromium's **`tabId = -1` cross-site iframe cookie-stripping bug** (**0 RPC errors** vs 56 `[7] PERMISSION_DENIED` / `401` errors, fixing broken model switchers & blank-chat resets); **tiered fast-send (~300ms vs ~9.3s Google file queue)**; **warm instant wakeup (`Alt+G`)**; built-in Defuddle + Web Agent Mode | Native `chrome.sidePanel` stays inside Chrome's built-in sidebar container without separate OS window stacking (for sites that don't require SameSite cookies on iframe XHRs) |
| **Heavy Browser-Use / Computer-Use Agents** *(Playwright / MCP / Operator)* | External headless/CDP runner or paid vision API loop | **$0 API key cost, zero Python/Docker/Playwright setup**; runs inside your logged-in browser with **visual DOM highlighting + mandatory human confirmation on risky actions** (`pay / submit / delete / password / OTP / cross-origin`) | Full programmatic control for unattended 50-step workflows, headless CI, file downloads, OS-level clicks, and canvas/cross-origin iframe automation |

**The one-liner:** Commercial sidebars make you pay twice and route your pages through a cloud proxy; generic `sidePanel` iframes break Google's auth cookies. **Gemini Side Panel** gives you full native Gemini Web (Pro/Ultra) right beside any webpage — fast, local, and auditable.

### 2. Four Verifiable Safety & Privacy Guarantees

1. **100% local-first, zero third-party server**: No backend, no telemetry, no analytics, no extension account. Every page extraction, screenshot crop, and DOM action runs strictly inside your browser; network traffic goes solely to your own `gemini.google.com` session.
2. **Zero cookie spoofing or header hacks**: [`rules.json`](./rules.json) only removes framing response headers (`X-Frame-Options` / `CSP`) on `sub_frame` requests for `gemini.google.com`, `accounts.google.com`, and `ogs.google.com`. Authentication cookies flow natively through Chromium's standard `tabId >= 0` companion window.
3. **Human-in-the-loop Web Agent guardrails**: Page actions and navigation are strictly limited to `http://` / `https://`. Every proposed step highlights its target element on the webpage before execution; high-risk buttons (pay, checkout, submit, delete, logout), sensitive inputs (password, OTP, card), and cross-origin navigations **always force manual confirmation** even when `安全连跑` (Safe Auto-Run) is checked.
4. **Zero-build, inspectable MV3 source**: Pure vanilla JavaScript + bundled MIT [Defuddle](./vendor/DEFUDDLE-LICENSE) — no obfuscated bundle, no build step required. You can audit every file in 5 minutes before loading unpacked.

### 3. Four Things This Extension Deliberately Does NOT Do

- ❌ **No third-party cloud proxy** — your browsing context never leaves your machine except directly to `gemini.google.com`
- ❌ **No extra subscription or API key** — reuses your existing Google AI Free / Pro / Ultra web login
- ❌ **No cookie scraping or auth-token exfiltration** — never reads or copies Google session cookies into extension storage
- ❌ **No silent execution of destructive or sensitive actions** — payments, form submissions, deletions, passwords, OTPs, and cross-site jumps always stop for human approval

---

## Real Measured Benchmarks (Chromium 158 / Ego Lite)

Why we chose a **Docked Companion Window (`type: popup`) + Tiered Inline Fast-Path + Warm Wakeup** — backed by wire captures and live timings rather than guesswork:

### 1. Native `chrome.sidePanel` (`tabId = -1`) vs. Docked Companion Window (`tabId >= 0`)

| Container | Initial `sub_frame` Cookies | Subsequent `batchexecute` / `clients6` XHR Cookies | Ultra RPCs (`/u/1/`) | Pro RPCs (`/u/0/`) | Model Picker & Notebooks |
| --- | :---: | :---: | :---: | :---: | --- |
| **Native `chrome.sidePanel`** (`tabId = -1`) | 24 | **0 (stripped by Chromium)** | 56 errors (`[7]` / `401`) | 56 errors (`[7]` / `401`) | Broken (`4 Neon` → `4 Hydrogen`, no thinking levels, notebooks fail, send resets chat) |
| **Docked Companion `popup`** (`tabId >= 0`) | 24 | **24 (`batchexecute`) / 18–19 (`clients6`)** | **54/54 OK (0 errors)** | **40/40 OK (0 errors)** | **100% native** (`4 Carbon`, thinking levels, notebooks, uploads, streaming) |

### 2. Context Delivery & Wakeup Latency

| Operation | Legacy Approach | v3.3.0 Optimized | Speedup / Impact |
| --- | ---: | ---: | --- |
| **Everyday webpage send (`<= 12k` chars)** | ~9,275 ms *(Google `.md` file-ingestion spinner)* | **~300 ms** *(`63ms` extract/inject + `240ms` Quill sync)* | **~30× faster**, eliminates double-Enter leaks |
| **Panel toggle reopen (`Alt+G`)** | ~2.3–6.8 s *(destroy window + full Angular cold boot)* | **< 50 ms** *(bring-to-front)* / **0 ms reload** *(warm minimize)* | **Instant warm wakeup**, keeps draft & scroll state |
| **Cold-start loader dismissal** | ~6,788 ms *(waiting for slow widget `iframe.onload`)* | **~2,000–2,300 ms** *(hides on `EGO_GEMINI_BRIDGE_READY`)* | **~3× faster** time-to-interactive |

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Host["Host Browser Window (Normal Tabs)"]
        Page["Active Tab (Web / PDF / YouTube / Bilibili / file://)"]
        Ext["page-extractor.js + Defuddle"]
        Agent["page-agent.js (DOM Index [1..N] + Highlight + Execute)"]
        Crop["region-selector.js (1..6 Crop Boxes)"]
    end

    SW["background.js (MV3 Service Worker)\nWindow Dock · Keep-Visible Pin · Tab Tracking · Capture · Agent Relay"]

    subgraph Companion["Docked Companion Window (type: popup · tabId >= 0)"]
        Shell["sidepanel.html / sidepanel.js\nAuto-Link Pill · Multi-Tab · Persistent Chat Memory · Ultra/Pro · Agent Bar"]
        subgraph Iframe["Native Gemini Web Iframe (gemini.google.com)"]
            Bridge["gemini-bridge.js (ISOLATED)\nFast Inline · Send Lock · Complete-Footer Watcher · JSON Parser"]
            Main["gemini-main-world.js (MAIN)\nClipboardEvent('paste') + hidden-file-input Upload"]
        end
    end

    Page <--> Ext & Agent & Crop
    Ext & Agent & Crop <--> SW
    SW <--> Shell
    Shell <--> Bridge
    Bridge <--> Main
```

---

## Core Features (`v3.3.0`)

- **Auto-Link Current Page (Tiered Fast-Send)**
  - Automatically reads the host window's active webpage (cleaned via bundled [Defuddle](https://github.com/kepano/defuddle)), online or local `file://` PDFs, YouTube / Bilibili subtitles, and local Markdown/text files.
  - Everyday webpages (`<= 12,000` chars) inject inline right below your prompt and send in **~300 ms** (zero re-attachment on follow-up turns in the same chat).
  - PDFs, screenshots (PNG), multi-tab bundles, and long documents (`> 12,000` chars) attach silently as native Gemini file chips via MAIN-world `ClipboardEvent('paste')` with `defaultPrevented` consumption detection, concurrency lock, and duplicate-chip deduplication.
- **Web Agent Mode (`网页操作模式`)**
  - Dehydrates visible interactive DOM elements into compact numeric IDs (`[1..N]`) and drives Gemini to emit single-step JSON actions (`click`, `type`, `select`, `scroll`, `press`, `navigate`, `wait`, `done`).
  - Highlights every proposed target on the webpage before execution; supports multi-step closed-loop execution with optional `安全连跑` (Safe Auto-Run, up to 8 safe steps per burst; always pauses on risky actions/sensitive fields).
  - Hardened for real-world SPAs & thinking models (`4 Carbon` / `4 Neon`): parses strictly from `<message-content>` (ignoring `<model-thoughts>` drafts), detects true completion via `.response-footer.complete`, auto-heals React/X/YouTube detached DOM nodes, follows `target="_blank"` new tabs, and auto-replans with fresh snapshots on failure.
- **Multi-Region Screenshot (`Alt+S`)**
  - Drag up to 6 selection boxes on any webpage and batch-attach cropped PNGs directly to Gemini (`Shift`-click or press `Enter` for full viewport).
- **Multi-Tab Synthesis & Comparison**
  - Open the top-bar tab menu to check multiple tabs from your host window and click **Attach Selected** or **Compare Selected**.
- **Persistent Per-Tab & URL Chat Memory**
  - Dual-indexed by `tabId` and normalized URL (hash stripped) in `chrome.storage.local` (FIFO-capped at 150 entries) — closing/reopening the panel, reopening the same URL in a new tab, or restarting the browser restores the exact conversation. Clicking `+` cleanly resets the binding.
- **Visual Multi-Account Switching (`/u/1/` Ultra ↔ `/u/0/` Pro)**
  - One-click switch between two Google accounts in the top bar, dynamically loading each account's real avatar, name, and subscription tier.
- **Window Synergy**
  - **Warm Wakeup (`Alt+G` / toolbar icon)**: brings a background or minimized companion window straight to front with 0ms reload; pressing again while focused minimizes cleanly to stay warm (`×` / `Cmd+W` fully closes).
  - **Keep-Visible Pin (`📌`, on by default)**: keeps the companion panel visible when switching tabs in a full-width browser window (never steals focus while scrolling/typing inside a webpage, and stays quiet when intentionally minimized).
  - **Non-Overlapping Side-by-Side Dock**: automatically tiles beside the host window (shrinks + restores host width on standard Chrome; docks outside to the right with 0px overlap whenever `>= 360px` of desktop space is available on custom window frames like Ego Lite).

---

## 60-Second Install (Chrome / Edge / Arc / Brave / Ego Lite)

1. Clone this repository:
   ```bash
   git clone https://github.com/monkey-sking/ego-gemini-sidepanel.git
   ```
2. Open `chrome://extensions/` (or `edge://extensions/`) and enable **Developer mode**.
3. Click **Load unpacked** and select the `ego-gemini-sidepanel` directory.
4. *(Optional)* To read local `file://` PDFs and Markdown files, open extension details and toggle **Allow access to file URLs**.
5. Make sure you are signed in to `https://gemini.google.com`, then click the toolbar icon or press **`Alt + G`**.

> Customize keyboard shortcuts anytime at `chrome://extensions/shortcuts`.

---

## Keyboard Shortcuts & Context Menu

| Shortcut | Action |
| --- | --- |
| `Alt + G` | Open / wake / minimize-hide Gemini Companion Panel |
| `Alt + S` | Multi-region screenshot capture to Gemini (`Shift` = full viewport) |
| `Alt + Q` | One-click summarize current webpage / PDF / video |

Right-click menu actions: **Summarize page**, **Attach page as file**, **Region screenshot**, and on highlighted text: **Translate**, **Explain**, or **Send selection**.

---

## Project Structure

```text
ego-gemini-sidepanel/
├── manifest.json         # MV3 manifest (permissions, shortcuts, DNR rules, MAIN + ISOLATED scripts)
├── rules.json            # declarativeNetRequest rules (strips sub_frame framing headers only)
├── background.js         # Service worker: window docking, keep-visible pin, tab/PDF/video capture, Agent relay
├── sidepanel.html        # Companion shell (auto-link pill, pin, redock, account tabs, Agent confirmation bar)
├── sidepanel.css         # Light/dark adaptive styling
├── sidepanel.js          # Companion controller (persistent chat memory, multi-tab, cropper, Agent loop)
├── gemini-main-world.js  # MAIN-world helper: ClipboardEvent('paste') & hidden-file-input silent uploader
├── gemini-bridge.js      # ISOLATED bridge: fast inline send, send lock, completion watcher, JSON action parser
├── page-extractor.js     # Webpage text, YouTube/Bilibili subtitle, and metadata extractor
├── page-agent.js         # In-page Web Agent: dehydrated DOM indexer, highlight overlay, SPA self-heal, executor
├── region-selector.js    # Multi-region drag-to-crop overlay (up to 6 boxes)
├── vendor/               # Bundled Defuddle extractor + MIT license
└── icons/                # Extension icons (16 / 32 / 48 / 128)
```

---

## Acknowledgments & License

- Main-content extraction powered by [kepano/defuddle](https://github.com/kepano/defuddle) (MIT License — see [`vendor/DEFUDDLE-LICENSE`](./vendor/DEFUDDLE-LICENSE)).
- Dehydrated numeric DOM indexing and human-in-the-loop Web Agent design inspired by [alibaba/page-agent](https://github.com/alibaba/page-agent).

Licensed under the [MIT License](./LICENSE).
