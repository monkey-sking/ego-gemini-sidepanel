# Chrome Web Store / Edge Add-ons listing kit

Version: 3.3.0 · Package: `dist/gemini-side-panel-3.3.0.zip` · Builder: `scripts/pack.sh`

## Short description (≤132 characters, used in manifest + store)

EN: `Docked Gemini panel: auto page/PDF/video context, screenshot Q&A, multi-tab synthesis, per-tab chat memory and Web Agent Mode.` (126)

ZH: `停靠右侧的 Gemini 伴随面板：自动读取网页/PDF/视频上下文、截图问答、多标签综合、按标签记忆、Web Agent 模式。` (check ≤132)

## Detailed description

### EN

Turn your own Gemini Web session into a docked right-side companion panel that sees what you see.

**What it does**
- Auto page / PDF / video context — the panel picks up the page you are reading; no copy-pasting.
- Screenshot Q&A — Alt+S, select one or more regions, send straight to Gemini.
- Multi-tab synthesis — summarize or compare several open tabs in one prompt.
- Per-tab chat memory — each tab keeps its own conversation thread.
- Web Agent Mode — let Gemini propose page actions; risky actions (pay / submit / delete / password / OTP / cross-origin) always require your confirmation.
- Visual Pro / Ultra switching — switch the account/tier shown inside the panel.
- Docked split-screen — the panel opens as a popup window tiled beside the browser.

**Privacy first**
- 100% local: no backend, no telemetry, no extension account. Page text, screenshots and DOM actions never leave your machine except to your own gemini.google.com session.
- No cookie scraping, no token exfiltration.
- Open source (MIT): every file is plain readable JavaScript — audit it before installing.

**Requirements**
- A Google account signed in to gemini.google.com (Google AI Pro/Ultra optional but recommended).

**Not affiliated with Google.** Gemini is a trademark of Google LLC.

### 中文

把你自己的 Gemini 网页会话变成停靠在右侧的伴随面板，看得见你正在看的内容。

**功能**
- 自动页面 / PDF / 视频上下文：面板自动读取当前网页，无需复制粘贴。
- 截图问答：Alt+S 框选一块或多块区域，直接发给 Gemini。
- 多标签综合：一次提示词总结、对比多个标签页。
- 按标签记忆：每个标签保留独立会话。
- Web Agent 模式：由 Gemini 提出页面操作建议；付款 / 提交 / 删除 / 密码 / 验证码 / 跨站跳转等高风险操作必须人工确认。
- Pro / Ultra 可视化切换、停靠分屏、快捷键 Alt+G / Alt+S / Alt+Q。

**隐私**
- 100% 本地：无后端、无遥测、无扩展账号；页面文本、截图、DOM 操作只发往你自己的 gemini.google.com 会话。
- 不抓取 Cookie、不导出登录凭据。
- MIT 开源，全部为可读的明文 JavaScript。

**非 Google 官方产品**，Gemini 为 Google LLC 商标。

## Category
Productivity (secondary: Tools)

## Single purpose statement
Provide a docked side panel that sends the user's current page context (text, screenshots, selected tabs) to the user's own Gemini Web session and displays the reply alongside the page.

## Permission justifications

- `activeTab` — read the page the user explicitly invoked the panel on (context extraction / screenshots).
- `tabs` — list tab titles/URLs so the user can pick tabs for multi-tab synthesis; per-tab chat memory keys.
- `scripting` — inject the extractor and the human-confirmed Web Agent actions into the active tab only when the user triggers them.
- `storage` — keep per-tab chat history and UI preferences locally (chrome.storage.local).
- `declarativeNetRequest` — the single static rule removes `X-Frame-Options` / `Content-Security-Policy` response headers on `sub_frame` requests to gemini.google.com / accounts.google.com / ogs.google.com so the user's own Gemini session can be embedded inside the extension's companion window. No other requests are touched.
- `contextMenus` — right-click "summarize / ask about selection" entries.
- Host permissions `https://gemini.google.com/*`, `accounts.google.com/*`, `ogs.google.com/*` — embed the user's Gemini session and its login flow.
- Host permissions `http://*/*`, `https://*/*`, `file:///*` — read page content and run user-triggered Web Agent actions on any site the user chooses; local file URLs are only used for local PDF/Markdown context and require the user to enable file access.

## Data usage disclosures (CWS "Privacy practices" tab)

- Does the extension collect personally identifiable information? No (nothing is sent to the developer).
- Does it collect health / financial / authentication / personal communications / location / web history? No — page content is processed locally and sent only to the user's own Gemini session, never to the developer or third parties.
- Does it collect user activity? No.
- Does it sell or transfer data to third parties? No.
- Is data used or transferred for purposes unrelated to the single purpose? No.
- Is data used or transferred to determine creditworthiness / for lending? No.
- Certify: data is not sold, not transferred, not used for advertising, not used for creditworthiness.

## Privacy policy URL
Live at `https://monkey-sking.github.io/ego-gemini-sidepanel/store/privacy-policy.html` (GitHub Pages, HTTP 200 verified 2026-12-11). Paste this URL into the listing.

## Required store assets checklist
- [ ] At least 1 screenshot 1280×800 (or 640×400) — panel on a normal page; screenshot Q&A in action.
- [ ] Small promo tile 440×280 (optional but recommended).
- [ ] Store icon 128×128 (already in `icons/icon-128.png`).
- [ ] Privacy policy URL reachable.
- [ ] Developer account registered ($5 one-time) + 2-step verification on the Google account.

## Trademark note
The name "Gemini Side Panel" contains Google's trademark; listing clearly states "Not affiliated with Google". If review objects (Impersonation & IP policy), fallback name: "Side Panel for Gemini Web (Unofficial)" — change in manifest `name` and re-pack.
