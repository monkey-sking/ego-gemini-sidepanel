# Gemini Side Panel (`ego-gemini-sidepanel`)

<!-- badges:start -->
[![Last commit](https://img.shields.io/github/last-commit/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/commits/main) [![JavaScript](https://img.shields.io/github/languages/top/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/search?l=JavaScript) [![Stars](https://img.shields.io/github/stars/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/stargazers) [![Forks](https://img.shields.io/github/forks/monkey-sking/ego-gemini-sidepanel?style=flat-square)](https://github.com/monkey-sking/ego-gemini-sidepanel/network/members) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](./LICENSE)
<!-- badges:end -->

[English](./README.md) | 简体中文

**面向原生 Gemini Web 的零后端、纯本地 Manifest V3 伴随面板（`v3.3.0`）——集成自动关联网页 / PDF / 视频字幕、多区域截图、按标签页持久化对话记忆、Ultra/Pro 双账号可视切换，以及人机协同网页操作模式（Web Agent）。**

> 你明明已经付费订阅了 Google AI Pro 或 Ultra，想边看网页边问 Gemini，却要么反复复制粘贴、要么被 `chrome.sidePanel` 的 iframe 报错折磨，要么还得给第三方侧边栏再交一份每月 $20 的订阅费。
>
> **Gemini Side Panel** 完全运行在你本机 Chromium 浏览器内——直接复用你自己的 Gemini Web 登录态，零中转服务器、零额外订阅费、零 Google RPC 鉴权报错。

---

## 为什么值得信？（竞品对比、适用边界与实测数据）

往浏览器里装任何会读取网页或协同 AI 账号的扩展前，最该问的两个问题是：**它跟 Chrome 自带 Gemini、Sider/Monica 或其他开源侧边栏到底有什么区别？** 以及 **凭什么相信它既安全又稳定？**

### 1. 跟谁对比：赢在哪，以及什么情况**不要**用本项目

| 对标方案 | 核心路线 | Gemini Side Panel 赢在哪 | 对方赢在哪（坦诚取舍） |
| --- | --- | --- | --- |
| **Chrome 原生「Gemini in Chrome」**<br>*(Google 官方内置功能)* | 浏览器底层原生集成 | **不限浏览器与地区灰度**（支持 Ego Lite、Arc、Brave、Edge、Vivaldi、Chrome）；**Ultra `/u/1/` ↔ Pro `/u/0/` 一键切换**；**多区域框选截图（最多 6 框）**；**本地 `file://` PDF / Markdown 读取**；**B站 + YouTube 字幕提取**；**按标签页+网址持久化对话记忆**；**开源可控的网页操作模式** | **如果你只用美区英文版 Chrome 单账号**且不想有独立窗口叠层，官方原生侧栏无缝度与原生 Live 语音更强 |
| **Sider / Monica / Harpa AI**<br>*(商业聚合侧边栏扩展)* | 云端中转 SaaS + 独立付费订阅 | **$0 额外订阅费**（直接跑你自己的 Google AI Pro/Ultra 网页版，含 `4 Carbon` + 思考等级 + 笔记本）；**100% 本地直连无第三方云端中转**（不经外部服务器过手你的网页内容）；MIT 开源可审计 | 单面板聚合多模型（Claude + ChatGPT + DeepSeek + Gemini）、跨设备云同步与成熟商业写作/OCR 套件 |
| **通用 `chrome.sidePanel` iframe 壳**<br>*(开源 MV3 侧边栏包装插件)* | 直接在原生 `chrome.sidePanel`（`tabId = -1`）里嵌 `gemini.google.com` | 彻底解决 Chromium **`tabId = -1` 跨站 iframe 剥离 Cookie 的底层死结**（**0 报错** vs 56 个 `[7] PERMISSION_DENIED` / `401` 报错，修好模型下拉错乱与发送重置空白对话）；**分层极速发送（~300ms vs ~9.3s 文件队列）**；**`Alt+G` 常驻热唤醒**；内置 Defuddle + Web Agent | 对不依赖子请求 SameSite Cookie 的普通站点，原生 `sidePanel` 嵌在浏览器边框内无需处理窗口层级 |
| **重型 Browser-Use / Computer-Use Agent**<br>*(Playwright / MCP / Operator)* | 外部无头浏览器 / CDP 驱动或付费视觉 API 循环 | **$0 API 费、零 Python/Docker/Playwright 环境配置**；直接跑在已登录日常浏览器里，**网页高亮定位 + 高风险动作强制人工确认**（支付/提交/删除/密码/验证码/跨站跳转） | 适合无人值守的 50 步长流程自动化、无头 CI、文件下载管理、系统级键鼠与 Canvas/跨域 iframe 操控 |

**一句话总结**：商业侧边栏让你交双份钱并把网页过一遍云端代理；普通 `sidePanel` iframe 壳会被 Chromium 剥离 Cookie 导致 Gemini 满屏报错。**Gemini Side Panel** 让你在任意 Chromium 浏览器里，本地零中转、满血用上原生 Gemini Web。

### 2. 四条可验证的安全与隐私底线

1. **100% 本地运行，零第三方后端**：无中转服务器、无遥测埋点、无账号体系；所有网页提取、截图裁切与 DOM 操作全在本地浏览器完成，网络请求仅直连你自己的 `gemini.google.com`。
2. **零 Cookie 伪造与请求头魔改**：[`rules.json`](./rules.json) 仅移除 `gemini.google.com`、`accounts.google.com`、`ogs.google.com` 的 `sub_frame` 嵌入限制响应头（`X-Frame-Options` / `CSP`），不触碰或劫持任何用户 Cookie；通过标准标签化伴随窗（`tabId >= 0`）自然携带原生登录态。
3. **网页操作人机协同安全护栏**：动作与跳转严格限制在 `http://` / `https://`；每步操作前先在网页上高亮标出目标元素；支付、下单、提交、删除、退出登录、密码/验证码/银行卡输入及跨站跳转**即使勾选「安全连跑」也会强制暂停确认**。
4. **零构建步骤、白盒可审计源码**：纯原生 ES 模块 + 内置 MIT 协议 [Defuddle](./vendor/DEFUDDLE-LICENSE)，无混淆打包产物，加载前 5 分钟即可通读全部源码。

### 3. 本项目明确**不做**的四件事

- ❌ **不做第三方云端代理**——你的网页正文与截图不会流向任何第三方服务器
- ❌ **不收额外订阅费 / 不要 API Key**——直接复用你已登录的 Google AI Free / Pro / Ultra 网页版
- ❌ **不抓取或存储 Google Session Cookie**——不向扩展存储写入任何登录凭证
- ❌ **不静默执行破坏性或敏感操作**——高风险按钮、敏感表单与跨站跳转永远交由人工拍板

---

## 实测对比数据（Chromium 158 / Ego Lite 真实环境验证）

我们选择「**右侧伴随窗（`type: popup`）+ 分层极速内联 + 常驻热唤醒**」，全部来自真机抓包与毫秒级实测，而非拍脑袋猜测：

### 1. 原生 `chrome.sidePanel`（`tabId = -1`）vs 右侧伴随窗（`tabId >= 0`）

| 宿主容器 | 首次 `sub_frame` Cookie | 后续 `batchexecute` / `clients6` XHR Cookie | Ultra RPC（`/u/1/`） | Pro RPC（`/u/0/`） | 模型选择器与核心体验 |
| --- | :---: | :---: | :---: | :---: | --- |
| **原生 `chrome.sidePanel`** (`tabId = -1`) | 24 | **0（被内核全剥离）** | 56 个报错（`[7]` / `401`） | 56 个报错（`[7]` / `401`） | 退化错乱（点 `4 Neon` 跳回 `4 Hydrogen`、无思考等级、笔记本加载失败、发送变空对话） |
| **独立伴随窗 `popup`** (`tabId >= 0`) | 24 | **24（`batchexecute`）/ 18–19（`clients6`）** | **54/54 正常（0 报错）** | **40/40 正常（0 报错）** | **100% 满血原生**（`4 Carbon` + 思考等级、笔记本、文件/截图上传、流式回复全部正常） |

### 2. 发送延迟与呼出速度实测对比

| 交互场景 | 优化前方案 | v3.3.0 实测数据 | 提速与体感提升 |
| --- | ---: | ---: | --- |
| **日常网页提问自动带上下文（≤ 12,000 字）** | ~9,275 ms *(Google `.md` 文件解析转圈)* | **~300 ms** *(`63ms` 提取注入 + `240ms` Quill 同步)* | **提速约 30 倍**，且锁死连按防漏发 |
| **日常开关面板（`Alt+G` / 图标）** | ~2.3–6.8 s *(销毁窗口 + 完整冷启 Angular)* | **< 50 ms** *(后台置顶)* / **0 ms 重载** *(最小化秒醒)* | **瞬时常驻热唤醒**，保留草稿与滚动位置 |
| **首次冷启动载入过渡** | ~6,788 ms *(干等后台统计小组件 `onload`)* | **~2,000–2,300 ms** *(`EGO_GEMINI_BRIDGE_READY` 即消)* | 首屏可交互体感**快 3 倍** |

---

## 整体架构图

```mermaid
flowchart LR
    subgraph Host["主浏览器窗口（普通标签页）"]
        Page["当前活动标签页（网页 / PDF / YouTube / B站 / file://）"]
        Ext["page-extractor.js + Defuddle 正文清洗"]
        Agent["page-agent.js（脱水 DOM 索引 [1..N] + 高亮 + 执行）"]
        Crop["region-selector.js（1..6 多区域框选）"]
    end

    SW["background.js（MV3 Service Worker）\n智能贴边 · 图钉置顶 · 主窗跟踪 · 内容抓取 · Agent 调度"]

    subgraph Companion["右侧贴边伴随窗（type: popup · tabId >= 0）"]
        Shell["sidepanel.html / sidepanel.js\n自动关联胶囊 · 多标签 · 持久化对话记忆 · Ultra/Pro · Agent 确认栏"]
        subgraph Iframe["原生 Gemini Web Iframe（gemini.google.com）"]
            Bridge["gemini-bridge.js（ISOLATED）\n极速内联 · 发送防重锁 · 完成态监测 · JSON 指令解析"]
            Main["gemini-main-world.js（MAIN）\nClipboardEvent('paste') + hidden-file-input 静默传文件"]
        end
    end

    Page <--> Ext & Agent & Crop
    Ext & Agent & Crop <--> SW
    SW <--> Shell
    Shell <--> Bridge
    Bridge <--> Main
```

---

## 核心功能（`v3.3.0`）

- **自动关联当前页（分层极速发送）**
  - 自动提取主窗当前网页正文（内置 [Defuddle](https://github.com/kepano/defuddle) 清洗噪音）、在线/本地 `file://` PDF 原文件、YouTube / Bilibili 视频字幕与本地 Markdown/文本文件。
  - 日常网页与选区（≤ 12,000 字）走极速内联通道（**~300ms 发出**），同对话后续追问自动去重不重复附带；PDF 原文件、截图（PNG）、多标签汇总与超长文档（> 12,000 字）通过主世界 `ClipboardEvent('paste')` 静默挂入原生附件芯片，内置 `defaultPrevented` 消费检测、并发锁与同名芯片去重，彻底杜绝 `(1)` 重复上传。
- **网页操作模式（Web Agent Mode）**
  - 点击顶栏指针图标开启，将可见交互元素脱水索引为 `[1..N]`，驱动 Gemini 输出单步结构化 JSON（支持 `click` / `type` / `select` / `scroll` / `press` / `navigate` / `wait` / `done`）。
  - 执行前在左侧网页高亮定位目标；勾选「安全连跑」可按多步目标或网页目录连续推进（每轮最多 8 步防死循环），高风险操作与敏感输入强制暂停等待确认。
  - 深度适配 `4 Carbon` / `4 Neon` 思考模型与现代 SPA：只解析正文 `<message-content>`（不误读 `<model-thoughts>` 草稿）、基于 `.response-footer.complete` 精准判定回答结束、SPA 重绘脱树节点自动重绑自愈、`target="_blank"` 新标签自动跟随、单步执行失败自动把原因与最新快照回传 Gemini 调整方案。
- **多区域框选截图（`Alt+S`）**
  - 在网页上连续框选最多 6 个区域并批量裁切为 PNG 挂入 Gemini（按住 `Shift` 点击或按 `Enter` 直接截整屏）。
- **多标签页综合与对比**
  - 点顶栏胶囊下拉箭头，勾选当前主窗多个标签页即可一键「附入所选」或「对比所选」。
- **按标签页 & 网址持久化对话记忆**
  - 对话 URL 按 `tabId` + 归一化网址（去 `#hash`）双索引持久化在 `chrome.storage.local`（上限 150 条 FIFO 淘汰），关窗重开、换新标签再打开同网页或重启浏览器均可直接恢复对应历史对话；点 `+` 新建对话干净清空绑定。
- **双账号可视切换（`/u/1/` Ultra ↔ `/u/0/` Pro）**
  - 顶栏一键切换两个 Google 账号，自动同步真实头像、姓名与订阅等级。
- **窗口协同体验**
  - **`Alt+G` / 图标热唤醒**：后台被遮挡或最小化时瞬时置顶唤醒（0 重载）；前台再按最小化常驻（点红叉 / `Cmd+W` 彻底退出）。
  - **顶栏 `📌` 图钉（默认开启）**：全宽主窗下切换标签页时自动保持伴随窗在前（正文滚屏/打字不抢焦点，主动最小化时不打扰）。
  - **一键贴边对齐**：标准 Chrome 自动分屏收缩主窗并在关闭时还原；自定义主窗框架下（如 Ego Lite）只要主窗右侧留出 ≥ 360px 空白即自动 0 重叠外贴。

---

## 60 秒安装（Chrome / Edge / Arc / Brave / Ego Lite）

1. 克隆仓库：
   ```bash
   git clone https://github.com/monkey-sking/ego-gemini-sidepanel.git
   ```
2. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`），开启右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择 `ego-gemini-sidepanel` 根目录。
4. （可选）如需读取本地 `file://` 打开的 PDF / Markdown，在扩展详情页开启 **允许访问文件网址（Allow access to file URLs）**。
5. 确保浏览器已登录 `https://gemini.google.com`，点击工具栏图标或按 **`Alt + G`** 即可呼出。

> 可随时在 `chrome://extensions/shortcuts` 自定义快捷键。

---

## 快捷键与右键菜单

| 快捷键 | 功能 |
| --- | --- |
| `Alt + G` | 打开 / 唤醒 / 最小化隐藏 Gemini 伴随面板 |
| `Alt + S` | 多区域框选网页截图发送给 Gemini（按住 `Shift` 直接截整屏） |
| `Alt + Q` | 一键总结当前网页 / PDF / 视频 |

右键菜单同样支持：**总结当前页**、**作为文件附入**、**框选截图**，以及选中文本后的 **翻译** / **解释** / **发送选中内容**。

---

## 项目结构

```text
ego-gemini-sidepanel/
├── manifest.json         # MV3 清单（权限、快捷键、DNR 规则与 MAIN/ISOLATED 双世界脚本）
├── rules.json            # declarativeNetRequest 规则（仅移除 sub_frame 嵌入限制响应头）
├── background.js         # Service Worker：伴随窗管理、图钉保活、主窗跟踪、内容抓取、Agent 调度
├── sidepanel.html        # 伴随面板外壳（关联胶囊、图钉、贴边、账号切换、Agent 确认栏）
├── sidepanel.css         # 自适应浅色/深色主题样式
├── sidepanel.js          # 伴随面板逻辑（持久化对话记忆、多标签、截图裁剪、Agent 闭环）
├── gemini-main-world.js  # MAIN 世界脚本：ClipboardEvent('paste') / hidden-file-input 静默传文件
├── gemini-bridge.js      # ISOLATED 桥接：极速内联、发送锁、完成态监测、JSON 指令解析
├── page-extractor.js     # 网页正文、YouTube/B站字幕与元信息提取器
├── page-agent.js         # 网页端 Agent 执行器：脱水 DOM 索引、高亮定位、SPA 节点自愈与动作执行
├── region-selector.js    # 网页多区域拖拽框选浮层（最多 6 框）
├── vendor/               # 内置 Defuddle 正文提取库 + MIT License
└── icons/                # 扩展图标（16 / 32 / 48 / 128）
```

---

## 致谢与许可

- 正文清洗基于 [kepano/defuddle](https://github.com/kepano/defuddle)（MIT License，见 [`vendor/DEFUDDLE-LICENSE`](./vendor/DEFUDDLE-LICENSE)）。
- 脱水 DOM 编号与人机协同网页操作思路受 [alibaba/page-agent](https://github.com/alibaba/page-agent) 启发。

本项目采用 [MIT License](./LICENSE) 开源。
