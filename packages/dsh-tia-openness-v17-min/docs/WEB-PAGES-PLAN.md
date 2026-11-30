# AWP 用户页面能力实施方案

> **状态**：方案 + 已落地的第一切片 · 2026-11-30 · 适用 `packages/dsh-tia-openness-v17-min`
> （`@automation-suite/tia-openness-v17`）
> **依据**：能力事实与手册原文见 [`docs/research/s7-1500-webapp-v17.md`](../../../docs/research/s7-1500-webapp-v17.md)
> （下称"调研报告"），本文只做**方案与切分**，不重复证据。
> **已完成**：§4 的 L0 三个工具 + `src/web/` 两个纯 TS 模块 + 38 项单测（本文 §7）。
> **未完成**：§5 的控制器操作（`GenerateBlocks`），等真机 Web 下载可验再做。

---

## 0. 结论先行

| 问题 | 答案 |
|---|---|
| 新建插件？ | **不**。并入本包，加一个 `./web` 工具行（与 `./tools`、`./hmi` 同构） |
| 为什么不需要控制器？ | L0 的三件事（页面校验、标签可读性、页面生成）全部可从**文本**判定 |
| 用户已拍板 | agent **可以**调工具往工程里写块，不单独立项（2026-11-30） |
| 当前阻塞 | 参考工程 Web 服务器**未激活**；今晚无真机可下载 → 先做不需要下载的部分 |
| 下一个许可动作 | 用户开口时做 §5：`GenerateUserDefinedPages` |

**一句话**：AWP 的失败**全部是静默的**（编译器不校验 HTML、少个空格不报错、`:=` 越界不报错、
标签解析不到就是空白），所以**规则必须变成代码**，而不是写进 skill 让模型每次重新推理。

---

## 1. 为什么 skill 单独干不成，也不需要新插件

### 1.1 skill 能做什么、不能做什么

| 环节 | skill 能做 | 只能由代码做 |
|---|---|---|
| 决定做哪个页面、放哪些变量、怎么排版 | ✅ 这是判断 | — |
| 变量名转义（`\\`、`\'`、`Use=` 别名） | 能讲规则 | **保证结果** |
| 64 KB / 片段预算（UTF-8 字节，中文 3 字节/字） | 能提醒 | **算准** |
| `:=` 只在读取区内 | 能警告 | **扫出每一处** |
| `<!--` 内空格、大小写、未知命令名 | 能举例 | **逐个核对** |
| 把页面编译成 Web DB + 片段 DB | ❌ | 只能调 Openness |

**关键**：AWP 的错误**没有反馈信号**。手册原文——"STEP 7 不会对 HTML 语法进行任何验证"、
"疏漏空格字符可能导致编译器无法生成正确代码。这种情况下，编译器不会显示错误"。
一个写 300 个变量引用的 agent，**读回自己的输出也验不出来**。所以这一层必须是确定性函数。

### 1.2 为什么不是新插件

沿用 D44（HMI）的三条理由，这里更强：

1. **能力边界在控制器**（将来的 `GenerateBlocks`），而一个宿主进程只允许一个控制器 / 一个 TIA 会话
   （D2 硬约束 1、D31）。两个包 = 两个 Openness 客户端。
2. `./tools`、`./hmi` 已经把「同包多 Loader 行」这套机制跑通了；`./web` 照抄 `hmi-entry.ts` 的形状。
3. 独立行 = **独立授权**：可以只给 `./web` 不给 PLC 写工具。

### 1.3 但这一行故意不需要控制器

`web-entry.ts` 的 `inject` 只有 `['tools']`，没有 `TIA_RUNTIME_SERVICE`。理由：

- L0 三件事都是纯文本判定，**没有一件需要 TIA 或 PLC**；
- 最需要页面生成能力的会话，恰恰可能是**没有 TIA Portal**、或控制器启动失败的会话；
- 等到 §5 的控制器操作落地，再由那一个工具单独 `inject` 运行时缝，不必把整行绑上去。

---

## 2. 范围与不做的边界

### 2.1 范围内（L0，已落地）

- 判定一份 HTML **会不会被 CPU 编译**、**是不是写的人想写的意思**；
- 判定**哪些标签可以被网页读到**（读导出 XML 的块级与成员级标志）；
- 从标签清单**生成**一个自包含的 AWP 页面，并证明它通过上面两条；
- 超 64 KB 时**切片段**，切点不落在命令、注释、标签引用中间。

### 2.2 明确不做

1. **不生成 Web DB / 片段 DB**（`GenerateBlocks` → §5，未做）
2. **不下载、不打开 TIA、不改工程**（L0 全程只读 + 写本地文件）
3. **不写 PLC**：生成的页面只有 `:=` 读取区，**没有** `AWP_In_Variable`，没有表单，没有 JavaScript
4. **不支持绝对地址**（`%MW100`）：手册的示例与它的引用规则互相矛盾，本模块**报错而不是猜**
5. **不支持二维数组**：手册明示 `array[x][y]` 不支持
6. **不做 AWP 的 `Type="manual"` 片段**：手册建议只用默认的 `automatic`

### 2.3 与既有决策的关系

| 决策 | 关系 |
|---|---|
| D44（HMI 并入、按行分发） | 本文照同一套机制；`./web` 是第四行 |
| D31（一个控制器、工具面按 preset 分发） | 本文遵循；行不持进程 |
| D2（一个 TIA 会话） | §5 的控制器操作复用同一个控制器，不新起进程 |

---

## 3. AWP 规则清单（代码的唯一来源）

全部来自 Web 服务器功能手册 11/2023 §4.16（中文版见 S7-1200 系统手册 V4.5 §12.8）。
`src/web/awp.ts` 的注释逐条标注了出处。

| 规则 | 违反的后果 | 代码位置 |
|---|---|---|
| 文件必须 UTF-8，且页面里要 `<meta charset=utf-8>` | 乱码 | `validateAwp` → `missing_charset` / `not_utf8` |
| 不得出现 `]]>` | 编译异常 | `forbidden_cdata_end` |
| **读取区之外不得出现 `:=`** | 页面静默被替换坏 | `stray_assign` |
| `<!--` 后、`-->` 前各要一个空格 | **不报错**，编译结果错 | `comment_spacing` |
| 命令名大小写敏感 | 当成普通注释 | `command_case` |
| 命令名必须在已知集合内 | 当成普通注释 | `unknown_command` |
| `Start_Array`/`Start_Struct` 必须闭合 | 编译失败 | `unbalanced_block` |
| 含 AWP 命令的文件 ≤ **64 KB**（可切片段，每片段仍 ≤64 KB） | 编译失败 | `file_too_large` |
| 单文件建议 ≤ **512 KB**；HTML 合计 > **1 MB** 掉缓存 | 发送出错 / 掉性能 | `AWP_LIMITS` |
| 标签名 `"..."`；DB 用**名字**不用编号 | 解析不到 → 空白 | `awpName` |
| `\` 与 `'` 转义为 `\\`、`\'` | 名称含特殊字符时错 | `escapeAwpName` |

**一个反直觉但很关键的细节**：`:=` 的判定不是"有没有"，而是"后面跟的是不是标签名"。
CPU 把每一处 `:=` 都当作读取区起点，把到下一个 `:` 之间的内容当标签名替换掉。
所以 `if (a := b) { c = d ? e : f }` 会把它读成 `a := b) { c = d ? e ` 这个"标签名"。
`scanReadAreas` 用一条闭合的合法形态正则判定，把这种情况报成 `stray_assign`。

---

## 4. L0：已落地的三个工具

### 4.1 `web_page_check` —— 页面能不能编译

读文件或目录（≤200 个 `.html`/`.htm`），逐文件跑上表全部规则，每条问题带**文件、行、列、
一句可执行的建议**。默认有问题就 `ok=false`；`fail_on_problems=false` 时退化为纯报告。

**为什么这个工具比它看起来重要**：这是 agent **唯一能自验**的环节。页面能不能渲染要靠真机，
但"会不会被拒绝 / 会不会被替换坏"完全可以在本地判定。

### 4.2 `web_tags_precheck` —— 标签读不读得到

读 `source/<device>/` 里已导出的块 XML：

- 块级 `DBAccessibleFromWebserver` → 没开就报 `block_not_web_accessible`，
  **一句话带出 DB 号和要勾的那个复选框**；
- 成员级 `ExternalAccessible` / `ExternalVisible` → 分别报 `member_not_accessible` / `member_not_visible`；
- 块不在导出物里 → 报 `unknown`，**绝不当作允许**（沉默会被读成许可）。

**按块去重**：一个块拒绝访问时，200 个标签只出**一条**消息，因为要改的只是一个勾。

**本工程的实测结果**（跑一遍 1154 个导出文件）：

| 结果 | 数量 |
|---|---|
| 带 `DBAccessibleFromWebserver` 标志的块 | 675 |
| 其中 `true` | **670** |
| 其中 `false` | **5** |
| 完全没有该标志的块 | 479 |

5 个 `false` 的正是最想上网页的那几个：

| DB | 名称 | 内容 |
|---|---|---|
| 951 | `VocCommCTR` | VOC 通讯 |
| **995 / 997** | `DB_CavityStatus_A/B` | 机台状态（步序、模具/CM/风胎、配方版本、故障） |
| **996 / 998** | `DB_CavityIO_A/B` | 模拟量（19 路温度、5 路压力/速度、6 轴位置） |

**这是本轮最有价值的发现**：不做这个预检，agent 会兴致勃勃生成一个"腔体温度看板"，
编译通过、下载成功、打开后**全是空白**，而且没有任何地方报错。

### 4.3 `web_page_generate` —— 生成页面

从标签清单生成单文件页面：无 JavaScript、无表单、无外链，每个值是一个 `:=...:`。
流程是**三段式，任何一段失败都不写文件**：

```
1. 预检   blocks_dir 给出时，逐个标签查块标志与成员标志  →  失败即返回，不写文件
2. 渲染   renderDashboard()                                 →  纯函数，标签被 HTML 转义
3. 校验   切片段 + validateAwp()                            →  失败即返回，不写文件
```

第 3 段的语义是"**生成器的输出必须通过生成器自己的校验器**"——这是没有真机时唯一可用的闭环。
它把"渲染器有个 bug"和"页面不合规"这两种情况挡住了，而不是写出一个编译不过的文件。

> ⚠️ **生成 ≠ 部署**。工具描述与返回的 `nextStep` 都写明：不生成 Web DB、不下载、不激活服务器。
> 用户在 TIA 里做那三步之前，页面**打不开**。

---

## 5. L1：控制器操作（未做，等真机可验）

### 5.1 要加的东西

```csharp
// controller/OperationsWeb.cs
DeviceItem.GetService<WebserverUserDefinedPages>()
  .GenerateBlocks(htmlDirectory, defaultHtmlPage, applicationName, WebDBGenerateOptions.Override);
```

| 改动点 | 量 |
|---|---|
| `controller/OperationsWeb.cs` | ~150 行（参照 `OperationsEditor.cs` 的 276 行） |
| `controller/Protocol.cs` 的 `OperationCatalog` + `src/protocol.ts` 的 `OPERATIONS` | 各 1 行 |
| `src/web/tools.ts` 的 `web_generate_pages` | ~150 行 |
| `scripts/coverage/matrix-data.mjs:837` | `none` → `done` + 说明 |
| `src/web-entry.ts` 的 `inject` | 加 `TIA_RUNTIME_SERVICE` |

### 5.2 三个必须先验的事实

| # | 待验 | 为什么挡在前面 |
|---|---|---|
| 1 | 参考工程 Web 服务器是否已启用 | `GenerateBlocks` 的失败条件第一条就是"Web 服务器未启用"；本机 AML 里**一个 `Webserver*` 属性都没有**，判不了 |
| 2 | `WebDBGenerateOptions.Override` 是否"先删旧块再生成" | 【推断】。若其实是"报已存在"，迭代流程要改成"先删后建" |
| 3 | `GenerateBlocks` 返回的块清单结构 | 要把它变成"请下载这些块"的凭据（块名 + 号 + 字节 + 指纹），不能把 .NET 对象直接摊给模型 |

### 5.3 为什么现在不做

用户 2026-11-30：**"参考工程 web 没激活，但是即使激活今天晚上也测不了，因为晚上我手头没有真实 PLC
可以下载用来测试 web 是否能渲染出来，先做不需要 TIA 实机下载的部分。"**

`GenerateBlocks` 本身不需要 PLC（它只往工程里写块），但它产出的东西**没有任何验收手段**：
块生成了、下载不了、页面打不开 —— 写了也不知道对不对。先把它放着，等 §5.2 的三条有答案。

---

## 6. 与 `./tools`、`./hmi` 的关系

| 行 | 入口 | `inject` | 工具数 | 持控制器 |
|---|---|---|---|---|
| 宿主行 | `src/index.ts` | 无 | 0 | ✅ |
| `/tools` | `tools-entry.ts` | `tools` + `tiaOpennessRuntime` | 38 | ❌ |
| `/hmi` | `hmi-entry.ts` | `tools` + `tiaOpennessRuntime` | 6 | ❌ |
| **`/web`** | `web-entry.ts` | **`tools`** | **3** | ❌ |

`/web` 是唯一**不依赖控制器**的 tool row，所以它也是唯一在"没有 TIA 的机器"上能用的。

---

## 7. 验收

| 层 | 怎么验 | 状态 |
|---|---|---|
| `src/web/awp.ts` | `test/26-awp-rules.test.mjs`（29 项） | ✅ |
| `src/web/access-check.ts` | `test/27-awp-access.test.mjs`（10 项，含参考工程真实导出） | ✅ |
| `./web` 行与原工具 | `test/28-web-row.test.mjs`（8 项） | ✅ |
| 全包回归 | `npm test`：**310 项 / 309 通过 / 1 跳过** | ✅ |
| 覆盖矩阵 | `npm run matrix:build` → 指纹更新 | ✅ |

**参考工程实跑**（`web_tags_precheck` 对 1154 个导出文件）：670 可读 / 5 拒绝 / 479 无标志，
与 §4.2 表一致。

**仍未验的**（必须真机）：页面在浏览器里**能不能渲染出值**、`AWP_Start_Fragment` 切分后
CUP 是否按片段拼接、同源 `fetch('/api/jsonrpc')` 能否在自签证书下通过。

---

## 8. 下一步

1. **用户激活 Web 服务器**（CPU 属性 → Web 服务器 → 激活），并允许下载一次 —— 这是所有真机验收的前置；
2. **§5.2 的三条实测**，尤其是 `Override` 的语义；
3. **§5 的控制器操作**；
4. **第二个页面**：把 §4.2 的 5 个 `false` 块里挑一个，改成可读，做一个真正的腔体看板；
5. **skill 补一章**：`skills/tia-openness/SKILL.md` 正文只剩 **529 字符**余量（7663/8192），
   所以只能加一行指针，指向新建的 `AWP-PAGES.md`（照 `PROJECT-LIBRARY.md` 的做法）。
