# AWP 用户页面：人机分工与端到端工作流

这份文档回答一个问题：**做一套 S7-1500 用户自定义网页，哪些步骤 agent 能做、哪些必须人做、
每一步的验收标准是什么。** 划分依据是实测（仓库根 `docs/acceptance/2026-12-01-awp-real-machine.md`）
与手册（Web server Function Manual 11/2023 A5E03484625-AK），不是推测。

一句话结论：

> **agent 负责「文本」与「验收」，人负责「TIA 里的点选」与「下载」。**
> 这条分界不是保守，是 Openness 的能力边界：`GenerateBlocks` 能生成块，但
> **用户管理（谁可以打开用户页面）不在 Openness V17 的可写面上**，而它恰好是
> 「页面能不能被打开」的决定因素之一。

---

## 1. 为什么这条分界是这样

三个实测事实决定了分工：

1. **UI 里的 `Generate blocks` 按钮只认对话框里的输入框。**
   实测：`HTML directory` 空着、`Default HTML page` 写成 `index.htm`（磁盘上是 `index.html`）
   时，按钮报「信息没填写完整」并拒绝生成。
   而 Openness 的四参数重载 `GenerateBlocks(dir, page, app, options)` 可以显式传这三个值
   ——手册明说它们**不写回项目属性**（"The parameter values for HTML directory, HTML page and
   application name are not stored in the project data"）。所以 Openness 能绕过输入框，
   UI 按钮不能。

2. **用户管理不在 Openness V17 上。** 页面生成并下载成功后，
   匿名访问仍然被重定向到 Portal 登录页；登录后 `200 + 真实页面`，未登录 `200 + 重定向`。
   手册 §3.5：匿名用户默认为 `Everybody`/`Anonymous`，**只有介绍页与起始页的只读权限**，
   要额外授予「打开用户页面」才能在未登录时访问。这项配置在
   `Protection & Security > Users and roles`，Openness V17 无对应 API。

3. **未登录时 `/awp/*` 返回 200 而不是 404。** 这条最容易误判：
   不存在的页面、不存在的应用名、真实页面，未登录时返回的是**同一个 451 字节重定向**。
   所以「浏览器能打开」不等于「页面存在」，必须用登录后的响应判断。

正因为第 2、3 条，**「让 agent 全自动填对」是做不到的**——不是实现不够，是缺 API。
所以正确的产品形态是：**agent 把要求说清楚 + 事后检查**，而不是替用户点。

---

## 2. 步骤表

`👤` = 人做；`🤖` = agent 做；`👤🤖` = 人做动作、agent 给指令并验收。

| # | 步骤 | 谁 | 工具 / 界面 | 完成判据 |
|---|---|---|---|---|
| 0 | 连接 PLC（网段、静态 IP） | 👤 | 系统网卡设置 | `ping <ip>` 与 `https://<ip>` 可通 |
| 1 | 生成页面 HTML | 🤖 | `web_page_generate`（带 `layout` + `sections` 时出左侧导航版） | 页面过全部 AWP 规则（0 problem） |
| 2 | 校验页面规则 | 🤖 | `web_page_check` | 见 §3.1 的 12 条规则 |
| 3 | 确认要显示的变量可被网页读 | 🤖 | `web_tags_precheck` | `DBAccessibleFromWebserver=true` 且成员 `ExternalVisible=true` |
| 4 | 打开 CPU 属性 → Web server | 👤 | TIA Portal | 见 §4 的字段表 |
| 5 | **检查这套配置是否完整** | 🤖 | `web_server_config_check` | 无 error；每条 warning 有对应处置 |
| 6 | 点 `Generate blocks` | 👤 | TIA Portal | `Status` 显示 `DB generated` |
| 7 | 编译并下载 | 👤 | TIA Portal | 下载无报错；CPU 在 RUN |
| 8 | **验证页面真的在工作** | 🤖 | `web_page_live_check` | 见 §5 |

第 5 步是这套工作流的核心：**它把「你填得对不对」变成一条可执行的检查**，
而不是等下载完打开浏览器才发现 404。

---

## 3. agent 侧的验收标准

### 3.1 页面本身（`web_page_check`，纯本地）

页面违反这些规则时，CPU 编译器**不报错**，只是静默出错：

| 规则 | 后果 |
|---|---|
| 文件 > 65536 字节（含 AWP 命令） | 编译拒绝 |
| 缺 `<meta charset=utf-8>` | 中文乱码 |
| 出现 `]]>` | 编译拒绝 |
| `:=` 出现在读标签区之外 | 页面被静默破坏 |
| `<!--` 后 / `-->` 前缺空格 | AWP 命令**静默失效** |
| 命令名大小写错误 | 静默失效 |

**带左侧导航的模板（`src/web/template.ts`）另外守着三条**，都是实测出来的：

| 约束 | 为什么 |
|---|---|
| CSS 内联，页面不发任何第二请求 | CPU 从**数据块**提供页面，不是从目录。手册让你把关联文件放进 HTML 目录，但没说 `GenerateBlocks` 怎么处理非 HTML 文件——没有证据支持外置资源可用 |
| 没有 JavaScript | 所有值都是服务端 `:=` 替换，浏览器里不跑东西 |
| 配色固定，不能由数据驱动 | CPU 会**转义**替换结果（空 `WString` 回来是 `&#x27;&#x27;`），所以值不可能变成标记 |

`AWP_Enum_Def` 把状态码映射成词（`3` → `Automatic`），两条硬约束：**引用必须写在读取之前**
（CPU 自上而下解析，写在后面不生效且不报错），**每页都要重复声明**（每张页面是独立文件）。

体积：外壳约 **6.6 KB/页**（`chromeBytes()` 会报），整站按页数线性增长。参考模板四页 36 KB，
per-file 512 KB、缓存 1 MB 两条线上都很宽松；64 KB 的片段上限要装下整页含 CSS，
按 6.6 KB 外壳算，一页要装到约 900 个值才会碰到。

视觉上是**仪器面板**而非大屏：暖白纸面配近黑侧栏、只有黄铜一个强调色、窄体数字配
`tabular-nums`（换值时不左右跳）、发丝线与角部校准标记代替阴影圆角。全部系统字体——
PLC 在厂内网络取不到 CDN。设计理由与渲染图见
[`../templates/awp-site/README.md`](../templates/awp-site/README.md) 与
[`../templates/awp-site/screenshots/`](../templates/awp-site/screenshots/)。

### 3.2 变量可读性（`web_tags_precheck`）

判据来自导出的块 XML，两条都要满足：

- 块级 `DBAccessibleFromWebserver = true`
- 成员 `ExternalAccessible` / `ExternalVisible` = true

**不满足时页面不报错，只是那个位置渲染成空。** 实测的正面例子：
`ReadProgramAlarm_DB` 两个标志都是 true，9 个 Output 成员全部可读。

### 3.3 服务器配置（`web_server_config_check`）

输入是 CPU 的 12 个 `Webserver*` 属性（来自 `hardware_parameters`，`mode: values`，
`item: <CPU 名>`），加上可选的页面目录与已用 DB 号。

它按手册逐项判读，输出 `error` / `warning` / `note`，每条带**「在 TIA 里怎么改」**。
判读规则见 `src/web/config-check.ts` 的文件头注释。

### 3.4 真机验收（`web_page_live_check`）

这是唯一能证明「页面在工作」的检查。它做的事：

1. `POST https://<ip>/FormLogin`（`admin`/`admin` 或调用方给的凭据）→ 取 `siemens_ad_session`
2. `GET https://<ip>/awp/<app>/<page>` → 取正文
3. 判定：
   - 正文是 451 字节的 Portal 重定向 → **未授权**（缺「打开用户页面」权限）
   - 404 → **页面不存在**（没生成、没下载、或应用名/文件名不对）
   - 正文里还有 `:=` → **替换失败**（变量名写错，或块没下载）
   - 以上都没有 → **成功**，并列出每个读标签位置的渲染结果

**注意 HTTPS**：`WebserverHttpsOnly = false` 时网页可以走 HTTP，但
`/api/jsonrpc` 端点只认 HTTPS（实测 `http` → 400 空响应）。

---

## 4. 人侧的字段表（TIA：CPU 属性 → General → Web server）

按手册 §4.16.2 的 ①–⑦ 编号。**这张表就是 agent 给用户的指令，也是第 5 步检查的依据。**

| 字段 | 手册编号 | 填什么 | 常见错误 |
|---|---|---|---|
| `Activate web server on this module` | — | ✅ 勾上 | 新建 CPU 默认**不勾** |
| `HTML directory` | ① | 存放 HTML 的**完整目录** | 空着 → UI 按钮拒绝生成 |
| `Default HTML page` | ② | 目录里**真实存在**的文件名 | `index.htm` vs `index.html` 差一个字母 |
| `Application name` | ③ | 如 `pei-alarm` | 空 → URL 无 `/awp/<app>/` 段 |
| `Files with dynamic content` | ⑥ | `.htm;.html`（默认） | 页面用 `.xhtml` 却没加扩展名 → AWP 命令不被处理 |
| `Web DB number` | ⑦ | **333，不要改** | 改了会 `W#16#007F`，且必须断电重启才能恢复 |
| `Fragment DB start number` | ⑦ | **未被占用的**号段（如 `2000`） | 实测 `334` 被 `Recipe_NextCycle_Management_Cav_A` 占用 → 生成跳到 528 → `WWW` 初始化失败 |
| `Entry page` | §4.16.4 | 先留 `Start page` | 想开机直达用户页才选 `AWP1`，且需要专门授权 |
| `Users and roles` → `Anonymous` | §3.5 | 勾「打开用户页面」 | 不勾 → 匿名访问被重定向到登录页 |

### 还需要在程序里做的（手册 §4.16.3）

> The user program **must execute the WWW instruction** in order that the user-defined pages
> can be called in the Web server. … Use automatic HTML pages … (**requires at least one call
> of SFC 99**).

所以在**标准主循环 OB**（实测项目里是 `000_Main_PC`，不是 `000_Main_Safety`）里加：

```scl
#ret_val := WWW(ctrl_db := "DB 333");
```

**不要放进 F 程序**（`F_LAD` 的 OB）——F 程序不能调用标准指令。

`RET_VAL` 的判读见手册表 4-13：`0000` 正常，`803A` 控制 DB 不存在，`8081` 版本/格式错误，
`80C1` 资源不足；`00xy` 形式表示初始化出错，细节在 `"DB 333".last_error`。

---

## 5. 排障顺序（实测有效）

现象与原因不是一一对应的，按这个顺序能最快收敛：

1. **`Generate blocks` 按钮报「信息没填写完整」**
   → ① 空着，或 ② 的文件名与磁盘不匹配。对照 §4 表格逐字核。

2. **生成成功、下载报 `0x8000c7200000001c` 这类内部错误**
   → 优先怀疑 ⑦ 的片段 DB 起始号与已有 DB 冲突。改成高号段（如 2000）重生成。
   若仍失败，用**编译**（不是下载）看消息：下载器的内部错误不携带原因。

3. **下载成功、浏览器 404**
   → 未登录时的 404 与「页面不存在」不是同一件事。先登录再看；
   登录后仍 404 才是真的不存在（检查 `Application name` 与文件名大小写）。

4. **登录后 200 但页面是登录页 / 重定向**
   → `Anonymous` 缺「打开用户页面」权限。

5. **页面打开了，变量位置是空的**
   → `WWW` 没执行（链接不会出现），或块未下载，或变量名不在该 DB 里。
   AWP 对不存在的变量**不报错**，只渲染空。

6. **CPU 网页上找不到用户页面入口**
   → 手册：`WWW` **第一次成功执行后**才会出现链接。`RET_VAL` 非 0 就不会出现。

---

## 6. 边界：agent 明确不做的事

- **不写用户管理**：Openness V17 无 API。只能检查（通过未登录请求的表现反推）。
- **不下载**：F 激活的 PLC 在 Openness 下下载不可用（限制 R16）；
  且实测 headless 模式 `OnlineTargets` 返回 0 个目标，拿不到网卡接口。
- **不改 `Web DB number`**：手册明说改了要断电重启，代价与收益不成比例。
- **不猜 DB 号是否空闲**：必须由调用方给出已用号段，或 agent 先用 `list_plc_objects` 取。
  猜错会得到第 2 条那种内部错误。

---

## 7. 相关文件

| 内容 | 位置 |
|---|---|
| AWP 规则引擎 | `src/web/awp.ts` |
| 变量可读性判定 | `src/web/access-check.ts` |
| 服务器配置判读 | `src/web/config-check.ts` |
| 真机验收（HTTP 客户端） | `src/web/live-check.ts` |
| 带左侧导航的页面模板 | `src/web/template.ts` |
| 可运行的模板站点 + 生成脚本 | `templates/awp-site/`（见该目录 README） |
| 工具注册 | `src/web/tools.ts` |
| 2026-12-01 实测记录 | 仓库根 `docs/acceptance/2026-12-01-awp-real-machine.md` |
| 覆盖矩阵 | `docs/coverage-matrix.html`（生成物） |
