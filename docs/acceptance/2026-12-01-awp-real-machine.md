# 真机验收记录：AWP 生成（2026-12-01）

对象：`C:\Users\Ansel\Documents\Automation\V17\PEI_SinoARP_SWT2_SIM\PEI_SinoARP_Master_V4.1.3\PEI_SinoARP_Master_V4.1.3.ap17`

PLC：`Sino_PEI`，`6ES7 515-2FM01-0AB0 / V2.9`（1515F-2 PN），IP `192.168.1.1`，
本机走 `Ethernet 2`（ASIX AX88179 USB，静态 `192.168.1.240/24`）。

本文件的每条结论都来自实测，标 `【实测】`；推断标 `【推断】`；未验的标 `【待验证】`。

---

## 1. Web 服务器状态：确认已开启【实测】

`HardwareParameters(device=Sino_PEI, item=Sino_PEI, mode=values)` 读出 12 个 `Webserver*` 属性：

| 属性 | 值 |
|---|---|
| `WebserverActivate` | `true` |
| `WebserverDBNumber` | `333` |
| `WebserverFragmentDBStartNumber` | `334` |
| `WebserverAutomaticUpdate` | `true` |
| `WebserverUpdateInterval` | `"10"` |
| `WebserverHttpsOnly` | `false` |
| `WebserverFilesWithDynamicContent` | `".htm;.html"` |
| `WebserverApplicationName` | `""`（空） |
| `WebserverHTMLDirectory` | `null`（空） |
| `WebserverDefaultHTMLPage` | `…\PEI_SinoARP_Master_V4.1.3\index.htm`（**文件不存在**） |
| `WebserverEntryPage` | `"0"` |
| `WebserverCertificate` | `Siemens.Engineering.Security.Certificate` |

**结论**：`WebserverActivate = true`，所以 `GenerateBlocks` 的 "Webserver has to be enabled"
前置条件满足。但 `WebserverHTMLDirectory` 为空、`DefaultHTMLPage` 指向不存在的文件，
因此**单参数重载 `GenerateBlocks(WebDBGenerateOptions)` 必然失败**，必须用四参数重载显式传值。

属性挂在 **`Sino_PEI` 这个 device item 上**（78 个属性），不在设备根 `Châssis_0` 上（15 个）。
`hardware_parameters` 必须传 `item: 'Sino_PEI'` 才读得到。

## 2. 块生成：调用成功，产物确实落盘【实测，已订正】

> **订正（当日 13:0x 由操作员肉眼确认）**：本节最初的结论是"块不落盘"，**这是错的**。
> 两个块确实生成了，并在 TIA Portal 的 `程序块 → 系统块 → Web 服务器` 下可见、可下载。
> 下面的"枚举不到"是**工具侧的缺陷**，不是 TIA 的行为。

调用四参数重载，`html_directory = C:\Users\Ansel\dsh-automation-suite\web-pages\pei-alarm`，
`default_html_page = index.html`，`application_name = pei`，`generate_options = Override`：

```
DRY RUN:  ok — WebserverActivate=true, fileCount=1, totalBytes=1799, wouldGenerate=true
GENERATE: ok (4614 ms)
    DB 333   number=333  language=DB  isConsistent=false  modifiedDate=2026-12-01T03:32:42Z
    DB 528   number=528  language=DB  isConsistent=false  modifiedDate=2026-12-01T03:32:42Z
SaveProject: ok (2551 ms)
```

**块确实进工程了，但本插件的块枚举看不到它们**：

- `ListPlcObjects(categories=['blocks'], max_items=4000)` → 868 块，按 `number` 过滤 333/528 → **0 命中**
- `ExportBlocks(block_names=['DB 333'])` → `block_not_found`（"The project has 868 block(s)"）

原因是 **`ListBlocks` / `ExportBlocks` 只遍历 `PlcBlockUserGroup`，不遍历
`PlcBlockSystemGroup` 下的 `SystemBlockGroups`**，而 AWP 生成的块正落在
`系统块 > Web 服务器` 里（手册 §4.16.2 步骤 8 明说："The generated data blocks are stored in the
STEP 7 project tree in the folder **System blocks > Web server**"）。
`OpennessHost.cs` 的 `CollectBlocks` / `CountBlocks` **有**系统块组的分支，但
`ListPlcObjects` 走的是另一条路径，没有覆盖。

这是**真实缺陷**，尚未修（修复要动 `OpennessHost.Plc.cs` 的块枚举，属独立切片）。
在那之前：agent **不能**用 `list_plc_objects` 确认自己生成的 Web DB，只能让操作员看，或者
用 `web_page_live_check` 从 PLC 侧反证（这也是那个工具存在的理由之一）。

`isConsistent = false` 的含义仍未确定【待验证】：块生成后未编译，TIA 的 `IsConsistent` 反映的是
"未编译"状态，而不是失败——它在下载时被隐式编译（手册 §4.16.2 步骤 9："The compilation of the blocks
is implicitly triggered before the download"），下载成功了，说明编译是通过的。

## 3. 真机侧：页面确实被服务【实测，已订正】

> **订正**：本节最初写"PLC 尚未提供页面"，依据是 `/awp/pei/index.html` 返回 451 字节重定向。
> 但那次用的应用名是 `pei`，而工程里后来填的是 `pei-alarm`；更要紧的是**未登录时任何 `/awp/*`
> 路径都返回同一个重定向桩**，所以那次观察**不构成任何证据**。详见 §8。

## 4. 未登录的 200 是陷阱：登录前后差异【实测】

这是本次验收最有价值的一条。同一个 URL，匿名与登录后的响应完全不同：

| 请求 | 匿名 | 登录后 |
|---|---|---|
| `/awp/pei-alarm/index.html`（真实页面） | **200 + 451 B 重定向桩** | **200 + 1661 B 真页面** |
| `/awp/pei-alarm/`（目录） | 200 + 451 B | **404** |
| `/awp/nonexistent-xyz/index.html`（不存在的应用） | 200 + 451 B | **404** |

那个 451 字节桩的正文是：

```html
<meta http-equiv='refresh' content='0; URL=../../Portal/Portal.mwsl?PriNav=Awp'>
```

**结论**：`HTTP 200` 在这里不能证明任何事。判断页面是否存在**必须**带会话。这也是
`web_page_live_check` 必须先 `FormLogin` 再取页面的原因。

### 登录流程的两个坑

1. **`POST /FormLogin` 不带 `Referer` 返回 400**（空响应体）。带 `Referer: <base>/Portal/Portal.mwsl`
   才返回 302 + `Set-Cookie: siemens_ad_session=…`。实测：
   ```
   POST no-referer   → 400
   POST with-referer → 302 + siemens_ad_session
   ```
2. **`GET /Portal/Portal.mwsl` 不发放 cookie**（实测 `set-cookie: undefined`），cookie 只在
   登录响应里来。所以"先 GET 拿 cookie 再 POST"的常见做法在这里没有意义，但仍要先 GET——
   它是 `Referer` 的自然来源。

### `/api/jsonrpc` 只认 HTTPS

```
POST http://192.168.1.1/api/jsonrpc   → HTTP 400，空响应体
POST https://192.168.1.1/api/jsonrpc  → HTTP 200
     {"jsonrpc":"2.0","id":1,"result":3.0020899999999999}   ← Api.Version
     Api.Login {"user":"admin","password":"admin"} → {"token":"…"}
```

虽然 `WebserverHttpsOnly = false`（网页可以走 HTTP），**JSON-RPC 端点只认 HTTPS**。
两个端点行为不同，检查代码要分别处理。

### 匿名访问需要专门授权

手册 §3.5：`Everybody`/`Anonymous` 默认只有介绍页与起始页的只读权限。要让未登录也能看用户页面，
必须在 `Protection & Security > Users and roles` 里给该用户勾「open user-defined web pages」。
**Openness V17 没有用户管理的写接口**，所以这一步只能人做——这是整套工作流里
"agent 只检查、不代劳"的硬理由。

## 5. 片段 DB 号冲突：`0x8000c7200000001c` 的真因【实测】

原始配置 `Fragment DB start number = 334`，而工程里 `DB334` 是
`Recipe_NextCycle_Management_Cav_A`（868 块清单里可查）。症状链：

1. `Generate blocks` 生成时跳过 334，实际落在 **333 + 528**；
2. 程序里加了 `WWW(ctrl_db := "DB 333")` 后，下载报
   `Internal system error (error code: 0x8000c7200000001c)`；
3. 把号段改成 **2000** 并重新生成，下载成功。

手册 §4.16.3 的 `last_error` 表里有一条直接对应：**6 = 一个片段 DB 没有 AWP 标识**。
`WWW` 从 334 向上找片段，摸到的是工艺 DB。

**这不是手册明写的规则**，是实测结论。`web_server_config_check` 的
`fragment_db_number_collides` 规则把它固化了。

## 6. 页面内容校验：变量名对得上【实测】

导出 `90_ProgramDiagnose/ReadProgramAlarm_DB.xml`（19.7 KB）核对：

`DBAccessibleFromWebserver = true`，Output 段 9 个成员全部
`Accessibility="Public"` 且 `ExternalAccessible / ExternalVisible / ExternalWritable = true`。
页面引用的 5 个（`AlarmText1/2`、`PRIO`、`State`、`OperateMode`）都在其中。

真机取回的渲染结果：

```
"ReadProgramAlarm_DB".AlarmText1  = ''      ← 空 WString，CPU 渲染成 &#x27;&#x27;
"ReadProgramAlarm_DB".AlarmText2  = ''
"ReadProgramAlarm_DB".PRIO        = 0
"ReadProgramAlarm_DB".State       = 0
"ReadProgramAlarm_DB".OperateMode = 3       ← 非零，证明读的是真数据
```

`OperateMode = 3` 是"替换确实发生了"的证据：页面从 1799 B 变成 1579 B，`:=" 全部消失。

## 7. 环境陷阱（都会让验证白跑）

- **工程被谁占着**：`System\~PEData.1` 存在即"有实例开着"。TIA Portal UI 打开着工程时，
  控制器这边 `OpenProject` 会以 `project_open_failed` + "already been opened by user Ansel"
  失败。**必须先关掉 UI 里的工程**，或者改在 UI 里验证。
- **每次 `OpenProject` 约 39–58 s**（661 MB，868 块）。一个探针进程内复用一个会话，
  不要一个操作开一次。
- `OnlineTargets` 在 headless 模式下返回 **0 个目标**（探针 `{}`），所以无法经 Openness 下载。
  与 F 限制无关，是 headless 拿不到网卡接口。
- **块删除没有 API**：手册明说 "There is no specific function to delete all blocks connected to
  the user defined pages"，只能手动删 `GenerateBlocks` 返回的那些。

## 8. 结论与遗留

### 已闭环【实测】

- Web 服务器 12 个属性的真实取值（§1）；
- 四参数 `GenerateBlocks` 生成成功、产物落在 `系统块 > Web 服务器`（§2）；
- 全链路跑通：页面 HTML → 生成块 → 下载 → 浏览器/HTTP 取回真值（§3、§4、§6）；
- 三个真机坑及其成因：片段 DB 号冲突（§5）、未登录 200 陷阱（§4）、
  `index.htm`/`index.html` 不匹配（`web_server_config_check` 已固化）。

### 遗留【待验证】

1. **`ListPlcObjects` / `ExportBlocks` 看不到系统块组**（§2）。
   这是插件的真实缺陷：`CollectBlocks` 有系统块分支，`ListPlcObjects` 走的路径没有。
   agent 因此**无法自己确认刚生成的 Web DB 是否存在**，只能靠操作员肉眼或
   `web_page_live_check` 从 PLC 侧反证。要修的是 `OpennessHost.Plc.cs` 的块枚举，
   属独立切片——改它会同时影响 `list_plc_objects` 的计数语义。
2. **`isConsistent = false` 的确切含义**（§2）。下载隐式编译成功，所以它读的是"未编译"而非"失败"，
   但没有单独验证过。
3. **`WebserverEntryPage` 改成 AWP1**（把用户页面设为起始页，手册 §4.16.4）
   需要额外授权且要求 CPU 在 RUN，本次未验。
4. **多页面 + 片段切分**：本次只用了 1 个 1799 字节的页面，未触发 64 KB 切片，
   片段重组逻辑仍只有单元测试覆盖。

### 对工具的直接影响（已落地）

本次验收直接产出两个工具规则集：

- `src/web/config-check.ts` —— 12 个属性判读，14 条规则，其中
  `fragment_db_number_collides` 与 `default_page_not_in_directory` 完全来自本页记录的两个坑；
- `src/web/live-check.ts` —— 登录→取页→判定，六个 `verdict` 全部对应本页实测到的响应形态。
