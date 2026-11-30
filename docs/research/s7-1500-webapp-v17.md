# S7-1500 的「网页能力」到哪一步 —— 手册调研与可做产品评估

> **状态**：调研 + 评估 · 2026-11-30 · 适用：`packages/dsh-tia-openness-v17-min` 与整个发行版
> **口径**：证据分四层，正文逐条标注 ——
> **【手册】** = Siemens 官方手册原文（附主题/页码/链接，原文摘录不超过两三句）；
> **【本机】** = 在本机真实安装/工程上核出来的（命令与文件路径可复现）；
> **【API】** = 读本机 `Siemens.Engineering.dll`（V17 / V20）字符串表得到的公开类型与成员；
> **【推断】** / **【待验证】** = 未实测，明确标出，别当结论用。
>
> **决策（用户，2026-11-30）**：**在 V17 上以老路 AWP 为主力** —— 生成的块由用户自行下载，
> 手动下载是"一次人工步骤"，不是硬阻塞。本文按这个前提组织；新路 WebApp 降为**二期/长线**，
> 理由见 §4.0（它对 TIA 版本确实没有硬依赖，但**需要额外的 HTTP 客户端 + CPU 侧配置**，
> 且**不能由 V17 Openness 驱动**，所以不是 V17 这一代的最短路径）。
>
> **一句话结论**：这个能力**成立** —— 但真正值钱的不是"agent 会写 HTML"，
> 而是「**agent 知道这个工程里有哪些 DB/变量、它们是什么类型、什么含义**」+「**页面是工程的派生物，
> 工程一改它就该跟着变**」+「**agent 能自己把"改完 → 生成块 → 验内容 → 交付下载"这个环闭上**」。
>
> 必须先把三条边界说清：**① AWP 的最后一步要人下载，而且要在用户程序里加一处 `WWW` 调用**（改程序，
> 走变更控制）；**② AWP 的 64 KB 只限"含 AWP 命令的文件"，静态资源另有 512 KB 建议值**（§3.3 有正确读法）；
> **③ 这不是 HMI 替代品**（Siemens 官方示例自己写的）。

---

## 1. 结论摘要（TL;DR）

| # | 结论 | 依据 |
|---|---|---|
| 1 | S7-1500 的 Web 服务器有**三条互不相同的"自定义页面"技术路线**，能力与代价差一个数量级，不能混为一谈 | 【手册】见 §2 |
| 2 | 老路 **AWP**（SFC 99 / WWW 指令 + 数据块）本质是**服务端变量替换**：`:=Var:` 在 CPU 里被替换后吐 HTML。**含 AWP 命令的文件 ≤ 64 KB**（可切片段），必须把 Web DB + 片段 DB **下载进 CPU** | 【手册】2023 版 §4.16.1、2026 版 §4/§6 |
| 3 | 新路 **WebApp**（FW ≥ V2.9）是**纯静态资源**：HTML/CSS/JS 存在 CPU 上，**不做任何 AWP 替换**，页面自己在浏览器里发 JSON-RPC 读值。**不需要下载块、不需要 WWW 指令、STOP 也能访问** | 【手册】2023 版 §5.13；2026 版 §6 |
| 4 | **TIA 侧"图形化编辑并下载 WebApp"要 V21.1**（我们只有 V17），但 **WebApp 本身与 TIA 版本无关**：它由 CPU 固件提供、通过 Web API 部署（2023 版手册就已完整文档化） | 【手册】2026 版 §6.1 / §"Backing up web applications"；2023 版 §5.13 |
| 5 | **V17 这一代的最短路径是 AWP**：`WebserverUserDefinedPages.GenerateBlocks` 是现成的 Openness 服务，出块后交给用户下载即可闭环 | 【API】+【手册】Openness V17 §5.12.3.25 |
| 6 | 参考工程 `Sino_PEI` 是 **CPU 1515F-2 PN，固件 V2.9** —— F-CPU，Openness 下不了载；但**用户手动下载不是阻塞**（用户 2026-11-30 拍板） | 【本机】`hardware-view.json` |
| 7 | **AWP 仍需在用户程序里加一处 `WWW` 调用**（本工程当前**没有**）。这是"改程序"，要走变更控制，不能当纯前端活 | 【本机】1154 个块 XML 里 `WWW`/`SFC99` 独立词 0 命中（阳性对照 TON 命中 92） |
| 8 | **套件今天没有任何"运行时读值"通道**（无 OPC UA、无 S7 客户端、无 Web API 客户端），但 **AWP 路线不需要它** —— 页面由 CPU 渲染，agent 只验"生成物"与"块结构" | 【本机】全仓检索无 `jsonrpc`/`PlcProgram.Read` 实现 |
| 9 | 建议顺序：**先做 AWP 主线**（它有现成 Openness API、且大部分验收 agent 能自己完成） | §8、§10 |
| 10 | **二期**（WebApp + Web API 观测）的触发条件是"每次改页面都要用户下载"成为真实痛点；在那之前不投入自建 HTTP 客户端 | §8、§10 |

> 上一版把"V17 不能做 WebApp"当成结论写在 R4 —— **那是错的**，已在 §4.0 更正：
> V21.1 限制的是 **TIA 的图形编辑器**，不是 CPU 的能力，也不是 Web API 的能力。

---

## 2. 三条路线：先把名词对齐

Siemens 在 2026 版手册开篇就把 Web 服务器上的应用分成三类（【手册】2026 版 §1.1）：

| 路线 | 官方名 | 出现时间 | 内容在哪 | 数据怎么进来 | TIA 侧支撑 |
|---|---|---|---|---|---|
| **① 系统页面** | System web pages / previous web pages | 与固件同包 | 固件自带 | 固件自实现 | 无（开关而已） |
| **② 用户页面（AWP）** | User pages / user-defined pages (SFC 99 / `WWW`) | 很早（S7-1200 时代） | **编译进 CPU 数据块** | **服务端**替换 `:=Var:` | V17 可（Openness 有服务） |
| **③ 用户 Web 应用（WebApp）** | User-defined web applications | **FW V2.9** | **CPU 上的静态资源**（SIMATIC 存储卡） | **浏览器端** JSON-RPC | 图形编辑器要 V21.1；**部署可由 Web API 独立完成** |

> 还有第四条 **VoT**（View of Things，WinCC Unified 环境里画页面再导出），不涉及 HTML，
> 与"agent 写页面"关系不大，本文只在对比表里提一句（【手册】2026 版 §6.4）。

**为什么必须分开谈**：它们的**限制、部署方式、能否在 V17 上做**完全不同。用户口语里的
"把 html 导入进去、网页里引用 PLC 变量"= 路线 ②（AWP）。**在 V17 上，② 是唯一能用现成 Openness API
驱动的那条**；③（WebApp）技术上同样可在 V17 上部署（见 §4.0），但要多自己造一个 HTTP 客户端，
所以它排在二期。

---

## 3. 路线 ②：AWP 用户页面（V17 唯一能"工程化生成"的那条）

### 3.1 工作方式

- 页面是 HTML 文件，里面以 **HTML 注释**的形式写 AWP 命令；CPU 的 Web 服务器**在服务端**把
  `:=Varname:` 替换成当前值，再吐给浏览器（【手册】2023 版 §4.16.1；中文版见 S7-1200 系统手册 §12.8）。
- 页面被**编译成数据块**：一个 Web Control DB（默认 DB 333）+ 若干片段 DB（fragment DB）。
- 用户程序必须调用 **`WWW` 指令**（`CTRL_DB` 参数 = Web DB 编号）才会"上线"；
  首次调用时标准页面上才出现用户页面的链接（【手册】2014/2023 版 §"Programming the WWW instruction"）。
- 入口页可在 CPU 属性里设为用户页面（"Entry page → UP1"），此时直接访问 IP 就是你的页面；
  代价是**标准系统页面被顶掉**，要自己放链接指回 `/Portal/Portal.mwsl?PriNav=Start`（【手册】2014 版 §3.11.4）。

### 3.2 AWP 命令全表（【手册】2023 版 §4.16.1 表 4-10 汇总）

| 功能 | 表示法 |
|---|---|
| 读 PLC 变量 | `:=Varname:` |
| 写 PLC 变量 | `<!-- AWP_In_Variable Name='Varname1' -->` |
| 读特殊变量（HTTP 头/Cookie） | `<!-- AWP_Out_Variable Name='Typ:Name' -->` |
| 写特殊变量（含 `SERVER:current_user_id`） | `<!-- AWP_In_Variable Name='Typ:Name' -->` |
| 定义枚举 | `<!-- AWP_Enum_Def Name='E' Values='0:"off",1:"on"' -->` |
| 变量绑定枚举 | `<!-- AWP_Enum_Ref Name='V' Enum='E' -->` |
| 定义/导入片段 | `<!-- AWP_Start_Fragment ... -->` / `<!-- AWP_Import_Fragment Name='X' -->` |
| 数组/结构体遍历 | `<!-- AWP_Start_Array/End_Array -->`、`<!-- AWP_Start_Struct/End_Struct -->`（仅一维数组） |

### 3.3 硬限制（这几条决定"能做出什么样的页面"）

> ⚠️ **正确读法**（上一版这里写错过，已更正）：64 KB 限的是**"含 AWP 命令的文件"**，
> 不是"页面的所有文件"。手册原文是 "Files including AWP commands: … must not exceed a file size of 64 KB"，
> 而"动态内容文件扩展名"默认只有 `htm`/`html`（2014 版还含 `js`），**CSS/图片/字体默认根本不进 AWP 编译器**。
> 所以真实的预算结构是：**带变量的 HTML ≤ 64 KB（可切片段），其余静态资源按 512 KB 建议值走。**

| 限制 | 数值 | 影响 |
|---|---|---|
| **含 AWP 命令的文件** | **≤ 64 KB**；可切成片段，但每片段仍 ≤ 64 KB | 现代前端框架的产物（单个 bundle 动辄几百 KB）**不能直接塞**；要么手写轻量 HTML，要么把框架产物当"静态资源"引用而不含 `:=` |
| 任意单文件建议大小 | **≤ 512 KB**（否则 Web 服务器发送时可能出错） | 图片/字体要压缩 |
| 缓存 | 全部 HTML 合计 > **1 MB** 会掉性能（只有 1 MB 进缓存） | 多页面应用要注意总量 |
| 编码 | 必须 **UTF-8**，且页面里 `<meta charset=utf-8>` | 中文没问题，但要显式声明 |
| 禁止序列 | `]]>`；**"读取区"之外**不得出现 `:=` | 写 JS 时最容易踩：模板字符串、`obj.x = y`、CSS 里的 `a:b` 都不会中招（`:...:` 要求成对冒号），但 `x := y` 会 |
| 变量名特殊字符 | 需转义 `\\`、`\'`，或用 `Use=` 起别名 | 本工程 DB 名里有 `:`、`<`、`&` 就会用到 |
| 语法敏感 | `<!--` 与 `-->` 内侧的空格**影响编译且不报错** | 静默失败风险 |
| 刷新模型 | 页面**不会自动刷新**；只能 `<meta http-equiv="refresh">` 整页刷新，或 JS 自己再请求 | 整页刷新会重发整页 + 重跑 AWP 替换 |

> **一个反直觉的点**：AWP 是"服务端模板"，所以**不需要 JS 也能显示值**。但"实时"要么整页刷新，
> 要么在页面里用 JS 走 `fetch` 拉 Web API（**同源**，`/awp/…` 与 `/api/jsonrpc` 同一个 host，
> 不涉及跨域问题）。后者才是做"好看的实时页面"的正路 —— 见 §3.6。

### 3.4 V17 上怎么做（Openness 侧）

【API】V17 的 `Siemens.Engineering.dll` 里有服务 `WebserverUserDefinedPages`（`Siemens.Engineering.HW.Features`），
方法签名【手册】Openness V17 §5.12.3.25：

```csharp
DeviceItem.GetService<WebserverUserDefinedPages>()
  .GenerateBlocks(WebDBGenerateOptions.None);            // 用项目里的属性
  .GenerateBlocks(htmlDirectory, defaultHTMLPage, applicationName,
                  WebDBGenerateOptions.Override);        // 显式覆盖
```

**三个对本项目很关键的性质：**

1. **`htmlDirectory` 三个参数不写进项目数据** —— 手册原文："The parameter values for HTML directory,
   HTML page and application name are **not stored in the project data**。所以可以"每次调用传不同目录"，
   不必先改 CPU 属性；也就不需要 `SetAttribute`（那条路本套件明确不做）。
2. **`Override` 会先删旧块再生成** —— 这就是"改页面 → 重新生成"的幂等入口，不需要我们自己删块。
3. **但它不改 CPU 属性里的 HTML 目录/默认页**，所以**入口页仍要用户在 TIA 里指一次**
   （或保持标准页面，用户点链接进 `UP1`）。这是人工步骤 ②。

手册明示的失败条件（天然就是"预检清单"）：Web 服务器未启用、HTML 目录非法、默认页非法、目录过长、
应用名非法、动态内容非法、控制 DB 编号非法、片段 DB 起始号非法、块已存在（`None` 模式下）。

> 【本机】这条能力在我们的覆盖矩阵里**状态是 `none`（未适配）**：
> `packages/dsh-tia-openness-v17-min/scripts/coverage/matrix-data.mjs:837`。

### 3.5 人工步骤只有两步，而且都可控

上一版把"F-CPU 下不了载"写成"致命一击"，这是**过度悲观**。用户 2026-11-30 明确：
**手动下载是可接受的一次人工步骤。** 于是 AWP 路线的人工面只有两件事：

| 步骤 | 谁做 | 频率 | 备注 |
|---|---|---|---|
| ① 在用户程序里加一处 `WWW` 调用（`CTRL_DB` = Web DB 号） | **用户一次性做**，或我们给出现成的 XML 片段 | 一次 | **【本机】本工程当前没有** `WWW`/`SFC99` 调用（1154 个块里 0 命中，阳性对照 TON 命中 92）。这是"改程序"，必须走用户的变更控制 |
| ② 下载（F-CPU 只能从 TIA UI） | 用户 | 每次换页面 | 用户已明确接受 |
| ③ 之后每次改页面：重新 `GenerateBlocks(Override)` → 再下载 | 我们生成 + 用户下载 | 每次 | **注意**：`Override` 会重编块，块指纹变化 → 用户必须再下一次载 |

> **所以"实时改页面"在 AWP 路线上不成立** —— 每次改都要下载。这条必须写进 README，
> 否则用户会以为像 WebApp 那样"上传即生效"。**这恰恰是 WebApp 唯一的、也是决定性的优势。**

### 3.6 AWP 页面里能不能用 JS 走 Web API（关键设计点）

【手册】2023 版 §4.16 明示："In addition to the simple HTML code, you can also use **JavaScript commands**
in your user-defined pages."，并且用户页面与 Web API **同一个 host 同一个端口**
（`https://[ip]/awp/…` 与 `https://[ip]/api/jsonrpc`）—— **同源，没有 CORS 问题**。

于是"好看 + 实时"的可行形态是：

```
UP1 页面（≤64 KB，含少量 := 静态值）——外壳 + 布局 + 一次脚本加载
  └── <script src="app.js">         ← app.js 也由 HTML 目录提供；若含 AWP 命令则也受限 64 KB
         └── fetch('/api/jsonrpc')  ← 同源，X-Auth-Token 登录后轮询
```

**这意味着：64 KB 不再是"不能做现代前端"的死限制** —— 重活放在静态 JS/CSS/图片里，
AWP 只用来"首屏出值 + 兜底（无 JS 也能看）"。**这条是本次调研最有价值的发现**，
它把"agent 写页面"从"手搓上古 HTML"变成"正常前端 + 一点服务端模板"。

> **【待验证】** 两点必须在真机上确认：
> ① 静态资源（`.css`/`.png`）确实不被 AWP 编译器处理、也不受 64 KB 限制；
> ② 页面内 `fetch('/api/jsonrpc')` 在 CPU 的同源策略下能通过（尤其自签证书下）。
> 这两条若成立，AWP 路线就完全够用；若不成立，退回"整页刷新"。

---

## 4. 路线 ③：用户自定义 Web 应用（WebApp）—— 二期/长线

### 4.0 先更正上一版的错误结论

上一版把"**V17 做不了 WebApp**"写成了硬结论，**这是错的**，而且错在两处：

| 上一版的说法 | 事实 | 依据 |
|---|---|---|
| "TIA 侧要 V21.1，所以 V17 不行" | **V21.1 限制的是 TIA 的图形编辑器**（把资源目录导入项目、逐文件设权限、点下载）。**CPU 能力从 FW V2.9 就有**，2023 版手册（TIA V18/V19 时代）已把它作为正式章节完整文档化（§5.13 + 21 个方法） | 【手册】2026 版 §6.1 原文限定语是 "The function is supported in **the TIA Portal** as of V21.1" |
| "必须由 agent 走 Web API，所以从属于 Web API 线" | 手册明写 **"Web applications can be loaded onto the CPU independently of the TIA Portal project"**，并且官方示例自带独立的 `WebAppManager` 工具，**创建与传输完全独立于 TIA 项目** | 【手册】2026 版 §"Backing up web applications"；应用示例 68011496 §2.1 |

**所以正确的判断是**：V17 下的 WebApp **技术上完全可行**，但它要求我们**自己实现一个 HTTP 客户端**
（`Api.Login` + `WebApp.Create` + ticket 上传），并且**要求 CPU 侧已经开好 Web 服务器**（这一项在
F-CPU 上仍要人下载一次 HW 配置）。**成本更高、依赖更多，所以它是二期，不是"卡死"也不是"首选"。**

> 一句话：**V17 不缺"能不能"，缺的是"值不值得"**。AWP 在 V17 上是现成 API，WebApp 要自己造轮子。

### 4.1 它是什么

【手册】2023 版 §5.13 / 2026 版 §6：

- **FW ≥ V2.9** 起支持（标准/T-CPU 与 F-CPU 都是 V2.9；R/H 不支持）。
- 资源（HTML/CSS/JS/图片）**以静态文件形式存在 CPU 上**，存在 SIMATIC 存储卡的
  `SIMATIC.S7S` 区（`s7p.web.apps` 目录），**明文、不加密**。
- 页面**不做任何 AWP 替换** —— 所有动态性都来自浏览器里跑的 JS 调 **Web API**（JSON-RPC）。
- 访问方式：`https://[ip]/~[application_name]`（**`~` 必须存在**），资源 `/~[app]/[resource]`。
- **每台 CPU 最多 4 个 WebApp**（超出 TIA 报错）。
- **只走 HTTPS**；配了 HTTP 也会被重定向到 HTTPS。

### 4.2 相比 AWP 的硬优势（手册原文归纳）

| 优势 | 对 agent 的意义 |
|---|---|
| 不需要 SFC 99 / `WWW` 指令、不需要下载块 | **部署与 PLC 程序解耦**，不需要动 TIA、不受 F-CPU 下载限制 |
| 可在实现期间**不装载进 CPU 就测试** | 本地 dev server 先跑，验完再推 |
| **与 CPU 运行模式无关**，STOP 也能访问 | 停机诊断页可用 |
| 资源可**下载回 PC 改完再上传** | 版本对照、回滚、diff 都成立 |
| 可**跨多台 CPU** 取数 | 能做"多机总览"看板 |
| 每个资源可设 **public / protected** 可见性 | 可以做"免登录只读页"+"登录后可写"的分离 |
| 每个资源可设 **media type / ETag / 修改时间** | 浏览器缓存可控，弱网现场很关键 |
| 有 forward / redirect 两种模式（FW ≥ V4.0 才有 forward） | SPA 路由可以做，但 V2.9/V3.x 只能用 redirect |

### 4.3 部署路径（三条，V17 下只有后两条可用）

| 路径 | 需要什么 | 在 V17 上可用？ |
|---|---|---|
| TIA Portal UI 的 "Web applications" 编辑器 | **TIA V21.1 + FW ≥ V4.2** | ❌ |
| **Web API**：`WebApp.Create` → `WebApp.CreateResource`（拿 ticket）→ POST `https://[ip]/api/ticket?id=…` | 只要 CPU 能 HTTPS 访问 + 一个账号 | ✅（需自建 HTTP 客户端） |
| 开源工具 `WebAppManager`（Siemens 官方示例仓库里的样例程序） | Node/浏览器 + 同样走 Web API | ✅（本质同第 2 条） |

【手册】2026 版 §7.8 的完整方法集（全部 FW ≥ V2.9）：
`WebApp.Create/Delete/Rename/Browse/SetState/SetDefaultPage/SetNotFoundPage/SetNotAuthorizedPage`、
`WebApp.BrowseResources/CreateResource/DeleteResource/RenameResource/DownloadResource/`
`SetResourceVisibility/SetResourceETag/SetResourceMediaType/SetResourceModificationTime/SetVersion/SetUrlRedirectMode`。

> 【手册】§7.5：上传/下载走 **ticket 机制**，URL 是 `https://[ip]/api/ticket?id=<ticket>`，
> **每个会话最多同时 4 个 ticket**（§5.3，2023 版）。多文件部署要排队。

**这条路径为什么不需要为 F-CPU 单独发愁（有条件）**：

- WebApp 的部署**不经过**"下载程序/HW 配置"——它只改 CPU 存储卡上的 `s7p.web.apps` 区域。
  所以 **F 激活的 CPU 也能通过 Web API 部署 WebApp**（手册把 `WebApp.*` 单列在 2023 版 §5.13，
  并明确"资源与 CPU 模式无关、可独立更新"）。
- **但有个前提**：**Web 服务器本身必须是开启的**，而这个开关在硬件配置里，需要**一次**下载。
  F-CPU 的 HW 下载在 Openness 下被禁 → **这一次必须由用户在 TIA UI 做**。
- 结论：**"开一次服务器"是人做的，"之后每次换页面"是 agent 做的** —— 这一点比 AWP 强：
  WebApp 换页面**不需要再下载**，AWP 每次都要。
- **【待验证】** 参考工程 `Sino_PEI` 当前 Web 服务器是否已开启。**本机没有可用证据**：
  `hardware_parameters` 的 78 个 CPU 属性只在真机上跑才拿得到，而 `hardware/globalHardware.aml`
  里**一个 `Webserver*` 属性都没有**（AML 只导出部分属性）。要判定，得实际跑一次
  `hardware_parameters(mode="values")`。

### 4.4 需要的能力与账号

- 部署需要授权 `manage_user_pages`（【手册】§7.8 各方法的 "authorization" 行）。
- 读值需要 `read_value`；写值还需要目标 DB/变量**在 TIA 里勾了"可从 Web 服务器访问"**（§7.9.2）。
- 认证：`Api.Login` → 拿到 token → 之后每个请求带 `X-Auth-Token`。

---

## 5. Web API（JSON-RPC）：网页只是它的一个前端

### 5.1 端点与认证

```
POST https://[ip]/api/jsonrpc
[{"jsonrpc":"2.0","method":"Api.Login","params":{"user":"…","password":"…"},"id":1}]
→ {"jsonrpc":"2.0","id":1,"result":{"token":"…"}}
```
（【手册】2026 版 §7.2 示例，原文含 `Access-Control-Allow-Origin: *` 与
`Access-Control-Allow-Headers: Content-Type,X-Auth-Token`、`Access-Control-Allow-Methods: POST,OPTIONS`）

> ⚠️ 那个 CORS 通配头只在手册的**示例报文**里出现（2023 版与 2026 版是同一段老示例）。
> **【待验证】** 新固件是否仍然回 `*`。若回 `*`，则页面可以**不部署到 CPU、直接本地起 dev server 调 PLC**；
> 若收紧，就必须部署到 CPU（同源）。这条直接决定 §8 的验证流程，值得第一个实测。

### 5.2 会话与配额（决定"能不能做实时看板"）

| 项 | 值 | 出处 |
|---|---|---|
| 会话空闲超时 | **120 s**；每成功调用重置 | 【手册】§7.3 |
| 保持登录 | 每 < 120 s 打一次 `Api.Ping` 或 `Api.GetPermissions` | 【手册】§7.3 |
| 同时活跃会话上限 | 1510–1513：**50**；1514/1515/1516/1504D TF：**100**；1517/1518/1507D TF：**200** | 【手册】§7.3 表 |
| 每个 `Api.Login` | 占一个 token 资源（FW ≥ V4.0 起 "Anonymous" 只占 1 个） | 【手册】§7.3 |
| 请求体上限 | ≤ V3.0：**64 KB**；≥ V3.1：**128 KB**（可用 `Api.GetQuantityStructures` 查） | 【手册】§7.2 / §7.4.12 |
| 并发请求 | `webapi_max_parallel_requests` 典型 **4**；并行用户会话 **200** | 【手册】§7.4.12 示例 |

> 【推断】"每 120 s 必须 ping"意味着：**页面不是"订阅"模型**，而是**轮询**。一个每 1 s 刷 100 个变量的
> 看板 = 100 次/秒的 RPC，对 1515 的 Web 服务器是很重的负载。**必须批量**（JSON-RPC 支持 batch）
> 并且**按可见性/分组降频**。这是做产品时第一个要设计的工程约束。

### 5.3 数据面

下表版本号取自【手册】2023 版「Overview of the Web API methods」那张按固件分列的大表
（`Standard/T-CPU` 一列；F-CPU 与 R/H 另有列，本工程是 F-CPU 但版本号此处相同）：

| 方法 | 用途 | 最低固件 |
|---|---|---|
| `Api.Login/Logout/Ping/Browse/Version/GetPermissions/GetCertificateUrl` | 会话与基础 | **V2.8** |
| `PlcProgram.Read` / `Write` | 读/写单个变量（`"DB".tag`、数组元素） | **V2.8** |
| `PlcProgram.Browse` | 浏览 DB/变量树与元数据（`mode: var / children`） | **V2.8** |
| `WebApp.*`（含 `CreateResource`/`DownloadResource`） | WebApp 全生命周期 | **V2.9** |
| ticket 机制 `Api.BrowseTickets` / `Api.CloseTicket` | 资源上传/下载 | **V2.9** |
| `Plc.ReadOperatingMode` / `Plc.RequestChangeOperatingMode` | 读写运行模式（**危险**） | **V2.9** |
| `Api.GetQuantityStructures`（查配额/请求体上限） | 自检 | **V3.1** |
| `WebServer.SetDefaultPage` / `ReadDefaultPage` | 服务器级默认页 | **V3.1** |
| `Alarms.Browse` / `Alarms.Acknowledge` | 报警浏览/确认 | **V3.1** |
| `DiagnosticBuffer.Browse` / `Syslog.Browse` | 诊断缓冲区 / Syslog | **V3.1** |
| `Plc.ReadSystemTime`/`ReadTimeSettings` | 读时间 | V3.0 |
| `Failsafe.ReadRuntimeGroups/Parameters` | F 系统只读信息 | V3.1 |
| `Plc.CreateBackup` / `Files.*` / `DataLogs.DownloadAndClear` | 备份、存储卡文件、数据日志 | ≥ V2.9 |

> ⚠️ **这张表对参考工程有直接影响**：`Sino_PEI` 是 **FW V2.9**，所以
> **`Alarms.Browse` / `DiagnosticBuffer.Browse` / `Api.GetQuantityStructures` / `WebServer.SetDefaultPage` 都用不了**。
> 能做的是 `PlcProgram.Read/Write/Browse` + 整套 `WebApp.*` + ticket；"默认页"要用
> **`WebApp.SetDefaultPage`（V2.9）** 而不是 `WebServer.SetDefaultPage`；
> 请求体上限只能按 **64 KB** 硬编码（V3.0 及以前）。
> **【本机】** 同一工程在 `hardware-view.json` 里报 `firmware: "V2.9"`，与手册分档吻合。

**两条与"写"有关的红线**（【手册】2026 版 §7.9.2）：

1. DB 要能被 Web API 访问，得在 TIA 里勾 **"Data block accessible from web server"**；
   变量表里的变量需要 **"Accessible from HMI/OPC UA/Web API"**（只读）与 **"Writable from …"**（可写）。
2. **F 块只允许读**，"It is not possible to write tags into fail-safe blocks"。

> 【本机】参考工程里这个勾**绝大多数是开着的**：1154 个导出块 XML 中，
> `DBAccessibleFromWebserver=true` **670** 个、`false` **5** 个（其余块不是 DB）。
> 变量表 XML 里 `ExternalAccessible/ExternalVisible/ExternalWritable` 均为 `true`。
> 这意味着"读值"这件事在真机上**不需要改工程**就能先跑起来，写值才需要逐个确认勾选。

---

## 6. 本机条件核对（能不能今天就试）

| 条件 | 现状 | 影响 |
|---|---|---|
| TIA Portal | V17 Update 7 + **V20** 都装了【本机：卸载表】 | V17 出 AWP 块；本项目是 V17 工程，只能走 Web API 部署 |
| Openness | V17 API 全量（`PublicAPI\V17`）；V20 也在 | 见下面那条关于 V20 的说明 |
| PLCSIM Advanced | **V4.0**（`Siemens.Simatic.PlcSim.Advanced.UserInterface.exe` 4.0.0.4303） | 见下条 |
| PLCSIM 的 Web 服务器 | **只有 TCP/IP（虚拟网卡）可用；Softbus 不可用** | 本套件**默认 Softbus** → 要验网页必须显式切 `tcpip` |
| PLCSIM Web 服务器限制 | 拓扑信息缺失、FW 更新不支持、部分页面显示不全 | 验收时别把"显示不全"当 bug |
| 参考工程 CPU | **1515F-2 PN / FW V2.9**，IP 192.168.1.1 | 恰好 ≥ V2.9，WebApp 全套可用；**但 F-CPU 不能 Openness 下载** |
| 套件的在线能力 | 只有 Openness 的 `OnlineConnect/OnlineStatus/Download/PlcChecksum…`，**没有任何读值/诊断缓冲区的通道** | 这是要补的空白（§7） |

> **【本机】PLCSIM 手册原表**：`Via OPC UA server and Web server` → Softbus **No** / TCP/IP **Yes**
> （PLCSIM Advanced 功能手册 §"Communication paths"；本机装的是 **V4.0**，而引用的手册是较新的版本，
> **【待验证】** V4.0 的 Web 服务器是否与新版同样完整 —— 它至少要求实例走 TCP/IP 而不是 Softbus）。
> 也就是说：**套件默认的 Softbus 模式天生看不见网页**，做这件事要把 `communication_interface` 设成 `tcpip`，
> 并让实例 IP 与工程 IP 对得上（这正是 `docs/simulation-plcsim-advanced.md` §2.5 已经踩过的坑）。

> **【API】V20 的 Openness 已经出现 WebApp 相关成员**：字符串表里能看到 `DownloadWebApplication`、
> `UpdateWebApplication`、`DeleteWebApplication`（各带一个 `…FactoryFacade`）——**注意没有 `Create`**；
> 而 V17 版 `Siemens.Engineering.dll` **一个都没有**。
> 含义：**TIA 侧"把已有 WebApp 下载进 CPU"的能力到 V20 才进 API**，V17 完全没有；
> 而"创建"仍然只能在 TIA 编辑器里做（V21.1 起）。
> **【待验证】** 这些成员的确切签名与所需固件（手册 2026 版说编辑器要 V21.1，API 侧可能更早）。
> 对本项目无实际影响（工程是 V17），但它说明：将来换版后，"**部署**"这一段或许能交给 Openness，
> 我们只需自己做"**生成 + 读值**"——值得在换版时重新评估。

---

## 7. 与我们现有能力的关系：缺口在哪

| 环节 | 今天有没有 | 在哪 | 缺口 |
|---|---|---|---|
| 知道工程里有哪些 DB / 变量 / 类型 / 注释 | ✅ 强 | `export_blocks`、`list_plc_objects`、图谱库 | 无 |
| 知道变量**在哪段程序里被读写** | ✅ | `@automation-suite/engineering-graph` | 无 |
| 知道**含义**（报警文本、HMI 画面、图纸） | ✅ | 图谱 `Problem`、`pdf-drawing`、HMI XML | 无 |
| 知道变量**能不能被 Web 访问**（DB 勾选项、变量表勾选） | 🟡 | 导出 XML 里有 `DBAccessibleFromWebserver` 与 `ExternalAccessible/Writable` | 没有工具**汇总/校验**这些标志；现在是靠人肉看 XML |
| 生成 HTML/JS | ✅ | 模型本身；`frontend-design` skill | 无 |
| **AWP 命令的转义与 64 KB 预算** | ❌ | — | 需要确定性工具：变量名转义、`:=` 冲突检测、体积预算、片段切分 |
| **生成 Web DB + 片段 DB 到项目里** | ❌ | Openness 有现成服务（`WebserverUserDefinedPages`），我们**没接** | 一个控制器操作 + 一个工具 |
| **交付下载** | 🟡 | `download` 操作存在，但 F-CPU 下不了（R16） | AWP 路线里这是**用户动作**：我们生成、给清单、等用户确认 |
| **读回运行时值** | ❌ | — | 二期（Web API 客户端） |
| **无人值守验收** | 🟡 | `webapp-testing` skill（Playwright） | 可以**先在本地起个静态服务器 + mock 值**验页面，不依赖 PLC |
| 版本/回滚 | 🟡 | `version-control` + 块指纹 | 页面 HTML 与它绑定清单要一起进账本 |

**判断（按 AWP 为主力重写）**：缺的东西分两类 ——

1. **确定性工具**（必须有，否则 agent 每次都在手算）：
   变量名转义、`:=` 冲突扫描、64 KB/片段预算、`AWP_In_Variable` 与表单 `name` 的一致性检查、
   DB/变量可访问性预检。**这类东西做成纯 TS 函数就能单测，不需要 TIA。**
2. **控制器操作**（一个就够）：`GenerateUserDefinedPages` → `WebserverUserDefinedPages.GenerateBlocks`，
   返回生成的块清单（名字 + 号 + 指纹），供用户对照下载。

**注意 AWP 路线不需要 Web API 客户端** —— 页面由 CPU 服务端渲染，agent 只需保证"生成物正确"
与"块确实进了项目"。这大幅降低了一期的依赖。

---

## 8. 能做出什么：分级清单（AWP 主线）

| 级 | 产物 | 依赖 | 粗估 | 谁来验收 |
|---|---|---|---|---|
| **P0** | 单文件 AWP 驾驶舱 + 生成块 + 交付下载清单 | 确定性工具 + 一个控制器操作 | 2–3 天 | agent 可自验 80%（构造 + 结构与预算校验 + 本地 mock 渲染），余下靠用户下载 |
| **P1** | AWP + 静态资源（CSS/图/JS）+ 同源 Web API 实时刷新 | P0 + 静态资源处理（确认不受 64 KB 限制） | 3–5 天 | 同 P0，另加真机 `fetch` 验证 |
| **P2** | 受控写入的点检页（表单 POST → `AWP_In_Variable`） | P1 + 变量白名单 + 用户组权限 + **用户拍板** | 3–5 天 | 必须人在场 |
| **P3** | 「会自我更新」：变量消失/改类型 → 主动报警并重生成 | P1 + 图谱变更检测 + 版本账本 | 5–8 天 | agent 全自动（除下载） |
| **P4** | 手册页 / 试运行页 / 配方查看 | 各自子集 | 按需 | 混合 |
| **二期** | WebApp（免下载热更新）+ Web API 观测通道 | 自建 HTTP 客户端 | 另议 | — |

### P0 · 只读「工程驾驶舱」（AWP，最小切片）

**做什么**：从图谱/导出物里挑一组变量（例如某腔体的温度、压力、循环时间），生成一个
**≤64 KB 的 AWP 页面**，把变量以 `:=DB.Var:` 内联进去；调用 `GenerateBlocks(Override)` 让块进项目；
**输出一份"请下载这些块"的清单（块名 + 号 + 指纹 + `WWW` 调用片段）**给用户。

**为什么这个切片值得先做**：

- **不依赖任何在线通道**，agent 能自己把"生成 → 进项目 → 校验结构"全部跑完；
- 用户只做两件事：加一处 `WWW` 调用（一次性）、点下载；
- 页面**无 JS 也能看值**，是最稳的兜底形态。

**验收**：本地起静态服务器渲染同一份 HTML（把 `:=Var:` 用假值替换）→ Playwright 截图比对布局；
再用 `export_blocks` 把刚生成的 Web DB 导出，校验片段数量、总字节、每个片段 ≤ 64 KB。

### P1 · 加静态资源 + 同源实时刷新（这条决定"好不好看"）

在 P0 基础上把 CSS/图片/JS 拆成静态文件（**确认它们不进 AWP 编译器、不受 64 KB 限制**），
首屏仍由 AWP 出值，之后 JS 走同源 `/api/jsonrpc` 轮询刷新。

**这是把"上古 HTML"变成"正常前端"的关键一步**，也是 §3.6 那条【待验证】要落地的地方。

### P2 · 受控写入（要动安全边界，单独决策）

表单 `POST` → `AWP_In_Variable` → CPU 写变量。红线：

- 必须用**具体变量**声明（不要用 `AWP_In_Variable Name='"DataBlock"'` 这种"整块可写"）；
- Web 用户必须配"写变量"权限，且**不能用 Everybody**；
- **F 块只允许读**（手册明示），所以 F 工程里"安全相关设定"这条路走不通；
- 写入值需要**范围检查**（手册专门警告：Web 用户可把变量改成任意值）。

**这一级必须先有用户拍板**（写 PLC = 影响工艺），否则不做。

### P3 · 「会自我更新」的页面（这条最像"agent 平台"）

把页面当**派生物**而不是源文件：

```
工程变更（块指纹变）→ 图谱重算 → 受影响的变量集合变 → 重新生成 AWP 文件 → 重新 GenerateBlocks → 提示用户重下载
```

- 页面里对每个变量写下**来源**（哪个 DB、哪个块、哪个 HMI 报警号、哪张图纸）；
- 当某个变量消失/改类型/可访问性被关掉时，agent **主动报警**"这个页面失效了"；
- 交付物是"页面 + 绑定清单 + 块指纹 + 版本记录"，进 `version-control`。

**这才是 agent 相对"请个前端"的不可替代性**：前端不会知道 `"Data_block_1".Braking` 明天会被改名，
更不会知道它的 `DBAccessibleFromWebserver` 被谁关掉了。

### P4 · 其他真实场景（可选，按客户需求排）

| 场景 | 价值 | 主要风险 |
|---|---|---|
| **交接/运维手册页**：块逻辑、报警含义、图纸截图做成静态页，挂到 CPU 上 | 现场永远能访问（不依赖工程机）；可离线 | 体积（512 KB 建议值）；需压缩 |
| **试运行/验收页**：按工艺步骤生成"下一步"页面 | 减少调试期来回 | 写入 = 改工艺；需要审计 |
| **无 HMI 的旧机改造**：手机代替小面板 | 省钱、见效快 | **不能替代安全功能**；Siemens 明确说"网页不能替代 HMI 系统" |
| **报警文本速查页**：把 HMI 报警号/文本做成可搜索静态页 | 现场排查快 | 纯静态，无风险 |
| **配方/批记录查看页**：只读展示 DataLog | 现场追溯 | 需要 `DataLogs`/`Files` 权限 |

### 明确**不建议**做的

- ❌ **替代 HMI**：Siemens 官方示例自己写着 "should not and cannot replace an HMI system"。
  没有安全等级、没有冗余、没有认证的工艺操作面板，不能进生产。
- ❌ **把业务逻辑放进页面**：AWP 只做"显示/写入"，任何"看起来像后端"的判断都不能放浏览器，
  多客户端会互相打架。逻辑必须在 PLC 里。
- ❌ **高频波形/趋势**：AWP 是整页刷新模型（或 JS 轮询），做不了 100 ms 级趋势。
  要趋势就上 HMI / OPC UA / TIA 的 Trace。
- ❌ **让 agent 承诺"改完立刻生效"**：AWP 每次改页面都要重编块 + 用户下载。
  文案里必须写明这一步，别照 WebApp 的"上传即生效"去宣传。

---

## 9. 风险与红线

| # | 风险 | 说明 | 对策 |
|---|---|---|---|
| R1 | **写操作影响工艺** | 网页写入绕过 HMI 的确认/权限模型 | 默认只读；写入要用户逐条批准 + 具体变量白名单 + 真实用户（非 Everybody） |
| R2 | **F-CPU 只能人工下载** | F 激活 PLC 在 Openness 下 `download_unavailable`（R16） | 用户已接受；工具输出"请下载这些块"的清单，**不假装能下** |
| R3 | **必须改程序（`WWW` 调用）** | 本工程当前**没有**该调用；加它要动用户程序 | 生成现成 XML/SCL 片段 + 说明插在哪个 OB；**不自动改用户程序** |
| R4 | **64 KB 静默失败** | 超限/语法错（`<!--` 内侧空格、`:=` 冲突）**编译器不报错** | 生成侧做硬校验（字节预算、`:=` 扫描、片段切分）+ 导出回读核对片段数 |
| R5 | **变量可访问性** | DB 没勾 "可从 Web 服务器访问" / 变量表没勾 "Accessible" 时页面读不到值 | 生成前用导出 XML 的 `DBAccessibleFromWebserver`、`ExternalAccessible` 预检并报告 |
| R6 | **Anonymous/Everybody 用户** | 手册明确"仅用于测试/调试"，生产不能靠它 | 生成时强制要求配置真实用户与权限 |
| R7 | **资源占用** | 单文件 512 KB 建议值；HTML 合计 > 1 MB 掉缓存性能 | 体积预算 + 图片压缩；大文件走静态资源不塞 AWP |
| R8 | **变量/地址漂移** | 工程一改，页面静默读错值（读到同名新变量最危险） | 生成时记录块指纹 + 绑定清单；变更时校验并报告 |
| R9 | **交付物散落** | 页面 HTML 在仓库、块在项目、值在 CPU | "源在仓库、块可重建、下载有清单与指纹"三条同时成立 |
| R10 | **PLCSIM 默认 Softbus** | Web 服务器只在 TCP/IP 下可用，Softbus 验不了 | 真机验证时显式 `tcpip` + 校验 IP（`simulation-plcsim-advanced.md` §2.5） |
| R11 | **自签证书** | 首次访问必然告警；Playwright 需忽略证书错误 | 交付物附"信任证书"步骤；测试时 `ignoreHTTPSErrors: true` |

---

## 10. 建议的下一步（AWP 主线，每步都能独立验收）

**第 1 步（不需要 TIA、不需要 PLC，纯代码，可当天下班前完成）**
做"确定性工具"：变量名转义、`:=` 冲突扫描、64 KB/片段预算、`AWP_In_Variable` 与表单 `name` 一致性、
从导出 XML 读 `DBAccessibleFromWebserver` / `ExternalAccessible/Writable` 做可访问性预检。
→ 单测覆盖；这一层是后面所有东西的地基，而且**完全可自验**。

**第 2 步（接控制器，一个操作）**
加 `GenerateUserDefinedPages`：调 `WebserverUserDefinedPages.GenerateBlocks(htmlDirectory, defaultPage,
appName, Override)`，返回生成的块清单（名 + 号 + 指纹）。顺带把 `matrix-data.mjs:837` 从 `none` 改成
`done`，跑 `npm run matrix:build`。

**第 3 步（最小端到端演示）**
`web_pages_generate` 工具：几个变量 → 一个 AWP 页面 → 调第 2 步 → 输出"下载清单 + `WWW` 调用片段"。
**在真机上让用户下载一次**，打开 `https://<ip>/awp/<app>/<page>.html` 看值对不对。
这是唯一必须用户在场的验收点。

**第 4 步（把静态资源与实时刷新补上）**
验证 §3.6 的两条【待验证】（静态资源不受 64 KB 限制；同源 `fetch('/api/jsonrpc')` 可用）。
若成立 → 页面可以做得很好看。若不成立 → 退回整页刷新，产品形态相应收窄。

**第 5 步（决策点）**
P2（写入）要不要做、权限模型怎么定 —— 必须用户拍板，写进 `decisions.md`。

> **二期的触发条件**（先写下来，免得又变成"卡死/不卡死"的口水）：
> 只有当"每次改页面都要用户下载"成为真实痛点（比如一天改三次），才值得投入自建 Web API 客户端去做 WebApp。
> 在那之前，AWP 的收益/成本比明显更好。

---

## 11. 参考

> **来源标注**：以下三条 PDF 均来自 Siemens Industry Online Support。
> 本机直连 `support.industry.siemens.com` 的 PDF 走 Akamai，命令行请求返回 **403**；
> 实际取文靠两件事：① `cache.industry.siemens.com` 上的旧版本镜像（2014 版 Web 服务器手册、S7-1200 系统手册）
> 可直下；② 其余用文本抽取服务读同一 URL（原文著作权属 Siemens AG，此处只引用短句与目录标题）。

**手册（Siemens Industry Online Support）**

- Web 服务器功能手册，**11/2023 版**（覆盖 FW ≤ V3.1，含 AWP 用户页面与 WebApp 首版）：
  <https://support.industry.siemens.com/cs/ww/en/view/59193560>
- Web 服务器功能手册，**11/2026 版**（覆盖 FW ≥ V4.0，系统页面/WebApp/VoT 三分，端点与配额）：
  <https://support.industry.siemens.com/cs/ww/en/view/109977246>
- S7-1200 系统手册 V4.5（AWP 命令的**中文**权威描述，§12.8；也含 WWW 指令的 RET_VAL 表）：
  <https://support.industry.siemens.com/cs/ww/en/view/109797241>
- TIA Portal Openness 系统手册（V17，§5.12.3.25 "Generating/deleting blocks for user defined pages"）：
  <https://support.industry.siemens.com/cs/ww/en/view/109798533>
- S7-PLCSIM Advanced 功能手册（§9.3 Web server：Softbus 不可用、限制清单）：
  <https://support.industry.siemens.com/cs/ww/en/view/109813110>

**官方示例与客户端库**

- 应用示例《Creating User-Defined Web Pages with the Web API for S7-1200 G2 / S7-1500》（含
  Web Application Manager 与 Angular 前端范式）：<https://support.industry.siemens.com/cs/ww/en/view/68011496>
- TypeScript 客户端 `@siemens/simatic-s7-webserver-api`：
  <https://github.com/siemens/typescript-simatic-s7-webserver-api>
- .NET 客户端 `Siemens.Simatic.S7.Webserver.API`（同仓另一目录）：
  <https://github.com/siemens/simatic-s7-webserver-api>
- Web 服务器 / Web API 框架应用示例（`.NET`，含 `ApiWebAppDeployer`）：
  <https://support.industry.siemens.com/cs/ww/en/view/109814059>

**仓内相关**

- 覆盖矩阵里这条能力当前是"未适配"：`packages/dsh-tia-openness-v17-min/scripts/coverage/matrix-data.mjs:837`
- 仿真网络模式的既有结论（Softbus vs TCP/IP）：`docs/simulation-plcsim-advanced.md` §2.5
- F-CPU 下载限制：`packages/dsh-tia-openness-v17-min/docs/HANDOFF-PLCSIM-DOWNLOAD.md`（R16）
