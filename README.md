# Gemini Side Panel (`ego-gemini-sidepanel`)

一个零后端、纯本地运行的 **Chromium / Chrome / Ego Lite Manifest V3 扩展**，将原生 **Gemini Web**（`https://gemini.google.com`）以**右侧贴边伴随窗**形态与当前浏览器无缝协同，提供自动关联网页 / PDF / 视频字幕、多区域截图、多标签页对比、按标签页持久化对话记忆、多账号可视切换与 **网页操作模式（Web Agent）**。

> A zero-backend, local-first Manifest V3 companion panel for native **Gemini Web** with auto webpage/PDF/video context, multi-region screenshot, multi-tab synthesis, persistent per-tab chat memory, visual multi-account switching, and a human-in-the-loop **Web Agent Mode**.

---

## 为什么采用「右侧贴边伴随窗」而非原生 `chrome.sidePanel`？

在现代 Chromium（如 Chrome / Ego Lite 158）中，原生 `chrome.sidePanel` 运行在无标签容器（`tabId = -1`）内：即使通过 `declarativeNetRequest` 移除 `X-Frame-Options` / CSP 让 `gemini.google.com` 加载出来，浏览器内核仍会**剥离跨站 iframe 内所有 `fetch`/`XHR` 子请求的 Cookie**，导致 `batchexecute` 频繁返回 `[7] PERMISSION_DENIED`、`clients6.google.com` 返回 `401 CREDENTIALS_MISSING`，表现为「无法加载你的笔记本」「出了点问题」、模型选择器退化错乱、发送失败重置空白对话。

本项目改用 **独立标签化伴随窗（`chrome.windows.create({ type: 'popup' })`，`tabId >= 0`）**：
- 所有 Google 登录态 Cookie 完整透传，Ultra / Pro、模型切换（`4 Hydrogen` / `4 Neon` / `4 Carbon` + 思考等级）、笔记本、发送与文件上传 100% 正常零报错；
- 支持 **自动并排分屏**（标准 Chrome 自动收缩主窗并关闭还原；自定义主窗框架下支持窄窗 0 重叠外贴 + 全宽主窗「📌 切标签保持可见」）；
- 支持 **常驻热唤醒**（按 `Alt+G` 或点图标在后台最小化与前台置顶间切换，0 次重载 Gemini，瞬时呼出）。

---

## 核心功能（v3.3.0）

- **自动关联当前页（分层极速发送）**
  - 自动提取主窗当前标签页正文（内置 [Defuddle](https://github.com/kepano/defuddle) 清洗噪音）、在线/本地 `file://` PDF 原文件、YouTube / Bilibili 视频字幕与本地 Markdown/文本文件。
  - **极速内联通道**：日常网页、帖子与选区（≤ 12,000 字）直接内联带入，实测按回车到发出约 **60–350ms**（绕过 Google 后台 ~9 秒的文件上传队列），同对话追问自动去重不重复附带。
  - **静默文件通道**：PDF 原文件、截图（PNG）、超长文档（> 12,000 字）或多标签汇总通过主世界 `ClipboardEvent('paste')` 静默挂入附件芯片，内置消费检测、并发锁与同名芯片去重，杜绝重复上传。
- **网页操作模式（Web Agent Mode）**
  - 点击顶栏指针图标开启，将当前网页脱水索引为紧凑的交互元素编号 `[1..N]`，驱动 Gemini 输出单步结构化 JSON（支持 `click` / `type` / `select` / `scroll` / `press` / `navigate` / `wait` / `done`）。
  - **可视化高亮 + 风险分级拦截**：执行前在左侧网页高亮定位目标；勾选「安全连跑」可按目标或目录自动连续多步执行（单轮上限 8 步防死循环），遇到支付、下单、提交、删除、退出登录、跨站跳转、密码/验证码输入时强制暂停高亮等待确认。
  - **高稳定性工程加固**：仅解析正文 `<message-content>`（不误读思考模型 `<model-thoughts>` 草稿）、基于 `.response-footer.complete` 精准等待深度思考完成、SPA 重绘节点自动重绑自愈、`target="_blank"` 新标签自动跟随、执行失败自动回传最新快照给 Gemini 重规划。
- **多区域框选截图（`Alt+S`）**
  - 在网页上连续框选最多 6 个区域并批量裁切为 PNG 挂入 Gemini（按住 `Shift` 或按 `Enter` 直接截整屏）。
- **多标签页综合与对比**
  - 点击顶栏胶囊下拉箭头，可勾选当前主窗多个标签页一键「附入所选」或「对比所选」。
- **按标签页 & 网址持久化对话记忆**
  - 对话 URL 按 `tabId` + 归一化网址（去 `#hash`）双索引持久化在 `chrome.storage.local`（上限 150 条自动淘汰），关闭重开伴随窗、重开同一网址或重启浏览器均可直接回到对应历史对话；点击 `+` 新建对话自动清空绑定。
- **双账号可视切换**
  - 顶栏一键在 `/u/1/`（默认 Ultra）与 `/u/0/`（默认 Pro）间切换，自动读取 Google 账号真实头像、姓名与订阅等级。
- **窗口协同体验**
  - `Alt+G` / 扩展图标：后台遮挡或最小化时瞬时置顶唤醒，前台再按最小化常驻（点红叉 / `Cmd+W` 彻底退出）。
  - 顶栏 `📌` 图钉：全宽主窗下切换标签页时自动保持伴随窗可见（主动最小化时不打扰）。
  - 顶栏贴边按钮：一键重新与主窗右侧对齐（若主窗右侧有 ≥ 360px 空白则 0 重叠外贴）。

---

## 安装方式（Chrome / Edge / Arc / Brave / Ego Lite）

1. 克隆或下载本仓库：
   ```bash
   git clone https://github.com/monkey-sking/ego-gemini-sidepanel.git
   ```
2. 在浏览器地址栏打开 `chrome://extensions/`（Edge 为 `edge://extensions/`），开启右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择本仓库根目录 `ego-gemini-sidepanel`。
4. （可选）如需读取本地 `file://` 打开的 PDF / Markdown 文件，在扩展详情页开启 **允许访问文件网址（Allow access to file URLs）**。
5. 确保已在浏览器正常登录 `https://gemini.google.com`，点击工具栏扩展图标或按 `Alt+G` 即可使用。

> 提示：可在 `chrome://extensions/shortcuts` 中自定义快捷键。

---

## 快捷键与右键菜单

| 快捷键 | 功能 |
|---|---|
| `Alt + G` | 打开 / 唤醒 / 最小化隐藏 Gemini 伴随面板 |
| `Alt + S` | 框选当前网页区域截图发送给 Gemini（支持连续多框） |
| `Alt + Q` | 一键总结当前网页 / PDF / 视频 |

网页右键菜单同样支持：**总结当前页**、**作为文件附入**、**框选截图**，以及选中文字后的 **翻译** / **解释** / **发送选中内容**。

---

## 项目结构

```text
ego-gemini-sidepanel/
├── manifest.json         # MV3 清单（权限、快捷键、DNR 规则与双世界内容脚本）
├── rules.json            # declarativeNetRequest 规则（移除 Gemini sub_frame 嵌入限制头）
├── background.js         # Service Worker：伴随窗管理、主窗跟踪、网页/PDF/字幕抓取、Agent 调度
├── sidepanel.html        # 伴随面板外壳（顶栏胶囊、图钉、贴边、网页操作确认条、载入动画）
├── sidepanel.css         # 自适应浅色/深色主题样式
├── sidepanel.js          # 伴随面板逻辑（持久化对话记忆、多标签、截图裁剪、Agent 闭环控制）
├── gemini-main-world.js  # MAIN 世界脚本：ClipboardEvent('paste') / hidden-file-input 静默传文件
├── gemini-bridge.js      # ISOLATED 世界桥接：发送拦截、极速内联、响应完成监测、JSON 指令解析
├── page-extractor.js     # 网页正文、YouTube/Bilibili 字幕与元信息提取器
├── page-agent.js         # 网页端 Agent 执行器：脱水 DOM 索引、高亮定位、SPA 节点自愈与动作执行
├── region-selector.js    # 网页多区域拖拽框选浮层
├── vendor/               # 第三方正文提取库（Defuddle + MIT License）
└── icons/                # 扩展图标（16 / 32 / 48 / 128）
```

---

## 隐私与安全说明

- **100% 本地运行，无第三方后端**：不收集任何遥测数据，不经由任何中转服务器；所有网页提取与指令执行均在本地浏览器完成，直接复用你本机已登录的 Gemini Web 会话。
- **最小化网络修改**：[rules.json](rules.json) 仅对 `gemini.google.com`、`accounts.google.com`、`ogs.google.com` 的 `sub_frame` 移除嵌入限制响应头，不修改或拦截用户 Cookie。
- **网页操作安全护栏**：Web Agent 仅限 `http://` / `https://` 页面动作与跳转，高风险按钮（支付、删除、提交、退出登录）、敏感字段（密码、验证码、银行卡）及跨站跳转均强制人工确认。

---

## 致谢与第三方许可

- 正文清洗基于 [kepano/defuddle](https://github.com/kepano/defuddle)（MIT License，见 [vendor/DEFUDDLE-LICENSE](vendor/DEFUDDLE-LICENSE)）。
- 网页操作模式的脱水 DOM 编号与动作闭环思路受 [alibaba/page-agent](https://github.com/alibaba/page-agent) 启发。

## License

[MIT](LICENSE)
