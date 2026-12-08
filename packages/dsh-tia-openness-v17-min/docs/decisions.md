# 决策记录（decisions）

本文件记录开发过程中的技术取舍、被否掉的方案与理由。约束：本项目**不在夜间修改用户
环境**，凡涉及用户 DSH profile / 全局配置的动作一律不做；只在本仓库目录内读写与提交。

---

## D1. 不做"安装进真实 DSH profile"的实机验证（最重要的一条）

**决定**

不把本 bundle 安装进 `~/.dsh/profiles/desktop`（也不新建/修改任何 profile、
bundle 列表、`cordis.patch.yml`、`package.json`）。真实宿主上的"安装 → 加载 → 卸载"
验证**跳过**，改由仓库内自动化测试作为证据，并在 README / `docs/verification.md`
中明确标注为**待人工验证**，附手动步骤。

**候选方案与被否理由**

| 方案 | 结果 | 理由 |
|---|---|---|
| A. 用 `plugin_manager install_bundle` 装进 `desktop` profile，观察子进程出现/消失 | **否** | 会写入用户的 profile：`profiles/desktop/package.json`（bundles 列表 + 依赖）、`pnpm-lock.yaml`、`cordis.patch.yml`、`node_modules`。夜间无审批通道，用户明确要求"不要动我的 profile"。回退虽可行（`remove_bundle`），但每一次回退本身就是又一次对用户环境的写操作，且桌面端 profile 是**启动时**组合，不影响运行中的会话，验证价值低于风险 |
| B. 新建一次性 profile（`--from-default-profile web`）再 boot 验证 | **否** | 该 profile 的 app 是 web 应用，boot 会再起一个 HTTP 服务，与用户正在用的 GUI（127.0.0.1:19387）存在端口/profile 锁冲突风险；`--dump-config` 只组合、不 mount，无法证明 `apply` 被调用 |
| C. `dsh headless "<task>"` 触发真实加载 | **否** | 需要真实 LLM 调用（消耗用户额度），且 headless 也会写 profile 的会话/存储目录 |
| D. 直接 `node -e "import(...)"` 走裸 cordis Context | **否（作为"宿主验证"）** | 裸 cordis 无法提供 `ctx.tools` 服务（实测：`ctx.plugin(dsh-tools)` 后 `ctx.tools === undefined`，因为 dsh-tools 依赖会话/代理等其余服务）。**已采纳**为"模块级加载测试"的一部分（`test/01`），但明确不把它当作宿主安装验证 |
| E. 忠实模拟 `ctx`（`tools.register` / `logger` / `effect`）跑真实 `lib/` 构建产物 | **采纳** | 覆盖 apply、注册、disposer、真实 exe 子进程生命周期；不触碰用户环境。局限（不是真实 registry、不是真实 HMR 卸载）已在文档中写明 |

**残留风险与缓解**

- 风险：真实 registry 的注册校验、真实 HMR 卸载顺序、真实 profile 的模块解析与
  测试模拟不完全一致。
- 缓解 1：`test/01` 用**真实** `@deepseek-ai/dsh-tools`（`defineTool` 编译参数与输出
  schema、`validateJsonSchemaValue` 校验）验证每个工具的 schema 与返回值，因此"注册
  能否被 registry 接受"这一环已被真实代码验证过。
- 缓解 2：手动验证步骤写在 `docs/verification.md` §B 与 README §7，用户白天可自行执行。

---

## D2. 测试用运行时包：本地链接而不是 npm 依赖

**决定**：`scripts/link-dsh-runtime.mjs` 把 harness 自带的 `@deepseek-ai/dsh-tools`、
`cordis`、`schemastery` 以 junction 方式链到仓库 `node_modules`（gitignore），
使 `npm test` 在裸 checkout 上可运行。

**理由**：插件与已发布插件一样 `import '@deepseek-ai/dsh-tools'`，运行时由 profile 的
runtime resolution 解析；构建期不应依赖网络，也不应把 harness 复制进仓库。
`@deepseek-ai/dsh-tools` 在 npmmirror 上只有 `0.0.1-rc.1`（远旧于运行时的 `0.2.0-rc.2`），
把它作为 devDependency 会引入版本错配。

**已知局限**：链到的是 `~/.dsh/profiles/node_modules` 里的副本（`dsh-tools 0.1.5-rc.2`），
而桌面宿主实际用安装目录里的 `0.2.0-rc.2`。本插件只依赖两版都有的稳定 API
（`defineTool` / `ctx.tools.register` / `ctx.effect` / Schemastery `Config`），
真实 `0.2.0-rc.2` 下的行为待人工验证（见 `docs/verification.md` §B.2）。

> **本条已被下方 D19 取代**（来源改为从 `app.asar` 抽取的 `<DSH_HOME>/plugin-runtime`）。
> 而且"真实宿主版本下也照常工作"这一条**已由测试覆盖**：0.2.1-rc.2 上 77 项测试
> （76 通过 / 1 跳过）都是对着真运行时跑的，见 `docs/verification.md` §B.2。

---

## D3. 类型来源：本地 ambient 声明（`src/dsh-runtime.d.ts`）

**决定**：不依赖发布包的 `.d.ts` 做构建；在仓库内声明本插件用到的那一小块
（`Context.effect`/`Context.tools`/`defineTool` DSL/`schemastery`）。

**理由**：① 离线可构建；② 发布包的 `.d.ts` 内部使用 `./schema.ts` 形式导入，
在没有 `allowImportingTsExtensions` 的 emit 配置下解析不稳；③ 运行时副本版本与
发布包版本不一致，用任一份都会产生"看起来对"的假保证。

**代价与缓解**：类型可能与真实实现漂移。缓解：`test/01`/`test/04` 全部用**真实**
运行时的编译器与校验器跑工具的 schema 与返回值；一旦声明与实际不符，测试会失败。

---

## D4. 结构化失败 vs 抛错（工具结果契约）

**决定**：

- **操作失败**（控制器已执行并返回 `ok:false`，如 `block_not_found`、`project_not_open`、
  `verification_failed`）→ 作为**规范返回值**返回，`ok:false` + `error{code,message,details}`，
  渲染文本以 `FAILED` + 错误码开头。
- **传输失败**（找不到 exe、握手超时、超时被终止、协议不匹配、写管道失败、取消）
  → **抛出** `ToolFailure`，消息以错误码开头。

**理由**：前者是模型需要据以调整下一步的**业务信息**，必须保留结构化字段（DSH 把抛出的
错误统一渲染为 `Error: <message>`，结构会丢失）；后者工具根本没跑起来，属于
"调用失败"，应让宿主标成错误结果。两者都在 `docs/PROTOCOL.md` 的错误码表中分列。

---

## D5. dry-run 默认值的划分

**决定**：

| 工具 | 默认 | 理由 |
|---|---|---|
| `import_blocks` | `dry_run: true` | 修改项目内容 |
| `compile_plc` | `dry_run: true` | 改变项目编译状态 |
| `close_project` | `dry_run: true` | 保存/关闭会话即写入 |
| `open_project` | `dry_run: false` | 默认参数下**不修改项目内容**；唯一可能的写入（升级重写项目）由独立的 `allow_upgrade`（默认 `false`）把关，fail-closed |
| `export_blocks` | `dry_run: false` | 只读项目、只写文件系统 |

**理由**：需求要求"所有写入操作默认 dry-run"。若把 `open_project` 也默认 dry-run，
正常流程（open → export）第一次调用必然空转，模型容易误判；而升级写入已被
`allow_upgrade` 显式把关，因此这样划分既满足"写入默认 dry-run"的实质
（fail-closed + 显式确认），又保持可用性。此划分写进了每个工具的模型可见描述、
README §4.2 与 `docs/PROTOCOL.md`。

---

## D6. 超时处理：终止子进程，且绝不杀 TIA Portal

**决定**：`requestTimeoutMs` 到点后**终止控制器进程**（Windows 上 `kill` 即
`TerminateProcess`），并把这次调用判为 `controller_timeout`；下一次调用自动重启控制器。
插件**从不**去结束 `TiaPortal.exe`。

**理由**：Openness 调用不可取消，等待只会挂死宿主；TIA Portal 是独立进程，可能是用户
自己打开的窗口或其它客户端在用，杀掉它是越界行为。后果（该会话丢失）在 README §5、
工具描述与 `docs/PROTOCOL.md` 中都写明，并提示用 `close_project({close_portal:true})`
正常收尾。

---

## D7. 编译走 `ICompilable`，而不是内部 `CompileProvider`

**决定**：`plcSoftware.GetService<ICompilable>().Compile()`。

**理由**：实测（编译器 CS0122 + 反射）确认 V17 的
`Siemens.Engineering.Compiler.CompileProvider` 是 **internal**，而
`ICompilable` / `CompilerResult` 公开；`ICompilable` 的唯一实现者就是那个内部 provider。
因此公开可用的编译入口是按接口取服务。用反射硬调内部类型被否掉了：脆弱、且与
"不做任意反射调用"的安全取向冲突。

---

## D8. 只为测试暴露的启动参数接缝（`ControllerOptions.launchArgs`）

**决定**：`ControllerProcess` 增加可选 `launchArgs`（替换默认 `--stdio …`），生产路径不传。

**理由**：传输层最难的几条路径（卡死的子进程、请求中途退出、协议版本不匹配、
stdout 噪声）在真实控制器上**无法构造**（要构造就得先把 TIA Portal 弄坏）。
给一个"用什么参数启动"的显式接缝，让 `test/03` 用 Node stub 覆盖这些路径，
代价是生产 API 多一个字段。该字段的文档注释写明了"生产留空，测试用"。

**收益（非预期）**：这组测试当场抓到并回归了一个真实 bug —— 被替换的旧子进程的
迟到 `exit` 事件会清空新子进程的引用，导致新子进程成为孤儿（永不终止）。
修复见 `src/controller.ts` 的子进程身份检查。

---

## D9. 导入目标组固定为根块组；只做块

**决定**：`ImportBlocks` 一律导入到 `plcSoftware.BlockGroup.Blocks`（根组），
不提供 `target_group`；本插件不实现标签表/UDT 直导/HMI/在线下载等。

**理由**：名称中的 "Min" 就是最小化，需求只要求块读写；TIA 的 Simatic ML 导入本身
也不保留导出时的用户组层级（导出仍按组写目录，便于人读）。缩小面 = 减少出错面。
`SW.Types.PlcStruct` 可被导入但不在块集合中，验证时会以 warning 明确说明覆盖不到。

---

## D10. 进程模型：一个宿主进程一个控制器

**决定**：`apply` 每次组合只创建一个 `ControllerProcess`；`inject: ['tools']`
（**已被 D25 取代**：宿主行现在是 `inject: []`，工具注册移到 `/tools` 行）；
子进程由 `ctx.effect()` 的异步 disposer 停止（框架 await 它）。
`apply` 里对进程做 pre-warm（fire-and-forget），但**不**因启动失败而让插件加载失败。

**理由**：① 需求要求用 `ctx.effect()` 管理子进程；② 一台机器同时只应有一个 Openness
客户端在改一个项目，多实例只会互相阻塞；③ 没有 TIA Portal 的机器也必须能加载插件并
给出结构化原因（否则用户根本看不到工具，也读不到 `controller_not_found` 的说明）。
卸载的确定性由"disposer 先 await 在飞的 start，再 stop"保证（见 `src/index.ts`）。

---

## D11. 进程内不再使用提问工具（流程决策）

**决定**：后续不再调用 `ask_user_question`。需要决策时自行选择更保守、可回退的方案，
并记入本文件。

**理由**：用户当前只走 HTTP 通道，夜间无法回答，提问会让整轮挂起（本次已实际发生一次）。

---

## D12. `.tools/asar.cjs` 保留为开发工具

**决定**：保留 `.tools/asar.cjs`（无依赖读取 Electron `app.asar` 的小工具，用于查看
DSH 自身实现与参考 skill），**不属于**插件运行时，也不被 `package.json#files` 包含。

**理由**：维护本插件时（例如核对 dsh-tools 的真实签名）需要读 asar 内的源码；
它是只读工具，不参与构建与运行。

---

## D13. 采用 Siemens 官方 NuGet 包（构建期引用 + 运行期解析器）

**决定**：把自研的"参考 + 运行时解析"整体换成 Siemens 官方包（分支 `feat/siemens-nuget`）：

- 构建期：`Siemens.Collaboration.Net.TiaPortal.Packages.Openness` **17.0.1685432625**
  （替换 csproj 里的 `OpennessDir` 属性 + `<Reference><HintPath>`）；
- 运行期：`Siemens.Collaboration.Net.TiaPortal.Openness.Resolver` **1.1.1725480302**
  （替换 `AssemblyResolver.Install` 作为主解析器，并在 ctor 前用
  `Api.Global.Openness().Initialize(tiaMajorVersion: 17)` 初始化）；
- 显式钉住 `Siemens.Collaboration.Net.OperatingSystem.Windows` **3.0.1725521661**，
  消除 NU1603（Resolver 1.1 声明的那个依赖版本 Siemens 已不再发布）；
- **保留** [AssemblyResolver.cs](../controller/AssemblyResolver.cs) 作为**最后手段**，
  并新增 [OpennessBootstrap.cs](../controller/OpennessBootstrap.cs) 负责惰性初始化 + 诊断 + 兜底注册。

**理由（实测证据，非推测）**

| 事实 | 证据 |
|---|---|
| 官方包确实存在且是 Siemens AG 发布 | NuGet 上 9 个同族包；引用包 35 个版本（17.0.x–21.0.x），Resolver 8 个版本；下载量 75,375 / 19,561 |
| 构建期在你机器上确实可用 | 构建打印 `Resolve Siemens.Engineering assemblies for TIA Portal V17.0 from C:\Program Files\Siemens\Automation\Portal V17\PublicAPI\V17`；csc 命令行里出现该 DLL 与 `.Hmi.dll` 的 `/reference:`，而**产物里没有它们**（`CopyLocal=false`） |
| 它读的注册表项你机器上正好存在 | `HKLM\SOFTWARE\Siemens\Automation\Openness\17.0\PublicAPI\17.0.0.0` → 值 `Siemens.Engineering` = 本机 V17 DLL 路径 |
| 不挂 VPN 可构建 | 冷缓存（清 http-cache + 空 NUGET_PACKAGES）`dotnet restore` **13.3 s**；`api.nuget.org` 200/约 1 s；`globalcdn` 2.4 MB/约 2 s；华为云镜像收录这两个包（259–692 ms） |
| 运行期能初始化 | `--operation CompilePlc` 不再报 `openness_unavailable`，而是走到 `project_not_open`；`--self-test` 的 `openness_not_loaded_by_startup` 仍为 `true`（惰性初始化生效） |
| 官方库能力更宽 | XML 文档列出 `GetTiaPortalProcesses`（临时 AppDomain 里枚举跨版本进程）、`Edition()`（Editions 布局）、`IsUserInGroup`/`AddUserToGroupAsync`（含提权加组）、`IsAppWhitelisted`/`WhitelistApp`（**白名单**，本插件此前完全没有） |

**已知代价（全部实测）**

- 产物从 ~100 KB 变成 **1.1 MB**，其中 **889 KB 是 6 个 Siemens 程序集**（未修改）——即分发面从
  "零 Siemens 二进制"变成"随包分发 Siemens 解析器链"；合规分析见
  [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)（许可证第 2 条的 MIT 只覆盖**源代码**，
  对象码分发属于需要确认的判断；给了"严格零二进制"的做法）。
- 构建期需要 NuGet 源（首次 13 s，之后走本地缓存）。
- **版本线断裂**：Resolver V2 只兼容 TIA V21+，V17 锁定 1.1（2024-09）；将来做 V21 插件要换到 2.0
  且不能回头兼容 <V21——与"每个 TIA 版本一个插件"的计划天然吻合。
- 官方源码**不可读**：nuspec 里的 `repository` 指向 `tia-portal-applications/tia-portal-openness-assembly-resolver`，
  该仓库 404（org 下其他仓库公开，故非拼错）。
- **API 陷阱（已踩）**：`Initialize` 的位置参数 `Int32` 是 **TIA 进程 id**，不是版本；
  必须用命名参数 `tiaMajorVersion:`，否则报 `Process with an Id of 17 is not running`。
  这条已写进代码注释、README §6.1 和错误提示里。

**为什么保留兜底而不是彻底删掉自研代码**：官方解析器的失败模式（首次真实 `OpenProject`）在没有
V17 项目样本时无法验证，而 `main` 分支（纯自研、45 项测试全绿）是随时可回退的基线。
兜底的注册顺序保证官方解析器**始终优先**（`AssemblyResolve` 后注册者先执行），它只在"谁都解析不出来"
时生效；官方初始化失败也改为**非致命**（记诊断、降级、下个操作重试），因此这次替换相对原实现
严格不降级。若功能测试通过、确认官方解析器在你的项目上工作正常，删掉兜底只需删
`AssemblyResolver.cs` 与 `OpennessBootstrap` 里那一行注册。

**回退**：`git checkout main`（`dd9aa27`）即回到零 NuGet、零 Siemens 二进制分发的状态。

---

## D14. 导出：逐块容错，而不是一个块失败就整批失败

**背景（真实项目实测）**：对 237 块的真实项目做导出，`ProDiagOB` 直接抛错：

```
Error when calling method 'get_ProgrammingLanguage' … The programming language 'ProDiag_OB' is not supported during import and export.
```

当时实现是"任一块失败即中止整批"，结果 **237 个块只写出 2 个就中止**。

**决定**：
- 单块导出失败 → **记录到 `data.failures[]`**（含 file/code/message）+ 一条 warning 诊断 + `changes[]` 标 `export_failed`，
  **继续导出其余块**；`summary` 拆成 `exported / skipped / failed / verificationFailed`；
- 失败优先级：**一个都没成功** → `export_failed`；**显式 `block_names` 里有块被拒** → `export_failed`（附已写文件与
  `details.refused`）；**写出的文件读回失败** → `verification_failed`；其余情况 `ok:true` + 逐块失败清单；
- manifest 增加 `failureCount` 与 `failures[]`，这样后续导入知道哪些块根本没有 Simatic ML 表示。

**理由**：真实项目里"存在 Openness 根本不支持的块"是常态（ProDiag 语言、Safety F 块 "export is not permitted"）。
把整批拖下水既丢功能也不诚实；逐块报告 + 显式请求规则既保住可用性，又不会让"我点名要的块没导出"被静默吞掉。

**实测效果**：同一项目导出从 **2 个** 变成 **234 个成功 / 3 个被拒（逐块说明）**。

---

## D15. 导入：目标块组 + 目录镜像（否则用户组里的块永远无法覆盖）

**背景（真实项目实测，复现 3 次）**：把位于用户组 `999_Kautex` 的 `FB_Array_Handling` 导出的 XML，
用 `ImportOptions.Override` 导入到**根组**，稳定失败：

```
The block name 'FB_Array_Handling' is invalid. An object with this name or this number already exists.
```

即使是**原封不动**的导出文件也一样失败（先排除了"我改坏了文件"）；而把块**改名+改号**后导入同一个根组就成功，
把**原名原号**导入到 `999_Kautex` 也成功。结论：**导入按"全 PLC 名字/编号唯一"判断，override 不能跨组覆盖**。

**决定**：
- 新增 `target_group`（显式组路径，如 `999_Kautex` 或 `A/B`）：不存在时报 `group_not_found`（附可用组清单），
  除非 `create_group=true`（缺失时按层级创建）；
- 新增 `mirror_groups`（默认 `true`）：当 `import_paths` 给的是**目录**时，每个文件的子目录即它的组路径
  —— 这正是导出写出的布局，于是"导出到目录树 → 导入该目录树"能自动回到原位；镜像组不存在时**回退根组并告警**（不硬失败）；
- 计划里为每个文件报 `targetGroup`，已存在但组不一致时报 `existingGroup` + `groupMismatch:true`；
- 写后验证新增 `expectedGroup` 与组一致性差异项；
- 外部源生成块时，若目标是非根组，改用 `GenerateBlocksFromSource(PlcBlockUserGroup, GenerateBlockOption)` 重载。

**同时发现并记录的另一条 TIA 约束**：**成功导入后立刻导出该块会被拒绝**（"refused all 1 block(s)"），
**编译（errors=0）之后同一导出成功**。因此"改 → 导入 → 重新导出对比"的顺序必须是
**导入 → 编译 → 重新导出**；插件本身不受影响（它的写后验证读的是块集合与属性，不是重新导出）。
往返脚本已按此排序。

**残留**：`Override` 跨组失败的确切规则来自实验（3 次失败 + 3 次成功对照），Siemens 手册未如此明说；
`docs/verification.md` §D 记录了原始输出以便复核。

---

## D16. 设备遍历必须覆盖"设备用户组"（真实项目暴露的第二个致命缺陷）

**背景（真实项目实测）**：`PEI_SinoARP_Master_V4.1.3` 打开成功，但报告 **PLC 软件 0 个**，
`ExportBlocks` 直接以 `plc_software_not_found` 失败。

**根因**：V17 的设备模型有三处来源，我的 `ListPlcSoftware()` 只看了第一处：

| 来源 | 含义 |
|---|---|
| `Project.Devices` | 扁平设备组合 |
| `Project.UngroupedDevicesGroup.Devices` | "未分组设备"系统组（`DeviceSystemGroup`） |
| `Project.DeviceGroups` → `DeviceUserGroup.Devices` / `.Groups` | **设备用户组**（可嵌套） |

**决定/修复**：三处全部遍历（用户组递归 `Devices` + 嵌套 `Groups`），PLC 以 `ReferenceEquals` 去重；
并把 `plc_software_not_found` 的错误升级为**诊断**：附上 `devices[]`
（name / group / deviceItemCount / hasSoftwareContainer / softwareType）与 `deviceGroups[]`，
因为"项目里只有 HMI 设备"是完全正当的输入，调用方需要看到项目里到底有什么。

**实测效果**：同一项目从"PLC 0 个、导出失败"变成"PLC 1 个（`Sino_PEI`）、**1151/1152 个块导出成功**
（1 个 Safety F 块被 TIA 拒绝，逐块报告）、70.6 MB、22 个用户组目录层级完整"。

**教训**：`project.Devices` 不是"所有设备"。这类缺陷只有在"设备被分组"的真实项目上才会暴露——
另一个 237 块项目因为 PLC 未分组而完全看不出来。

---

## D17. 用 `categories` 把能力扩到 PLC 类型与标签表，而不是新增工具

**背景**：插件原本只做程序块，而真实项目里还有 **210 个 PLC 类型（UDT）** 与 **7 张标签表**
（对照另一份导出树的统计）。用户要求补齐这两类。

**备选**：
1. 新增 `export_types` / `import_types` / `export_tag_tables` / `import_tag_tables` 四个工具；
2. 保留两个工具，加一个 `categories` 参数选择对象族。

**决定：方案 2。** 理由：这三类对象的操作语义**完全同构**——同样的 dry-run 默认、同样的
`overwrite`/`import_options`、同样的"用户组层级镜像"、同样的写后读回验证、同样的逐对象容错；
差别只在"遍历哪棵组树"和"调用哪个 Export/Import"。四个新工具会让模型在六个近义工具里选，
并把已经验证过的写入流程复制四份。

**代价**：工具名 `export_blocks` / `import_blocks` 变成历史命名（描述里明确写了它们覆盖三类对象）。
默认 `categories: ["blocks"]` 保证旧调用行为不变。

**目录约定**：块保持 `<out>/<组>/<名>.xml`（向后兼容已有导出），类型与标签表放
`<out>/types/...`、`<out>/tag_tables/...`，三类永不撞名。清单 `_manifest.json`
增加 `categories`、`counts{blocks,types,tagTables}`、每个对象的 `category`。

**导入侧不加参数也能用**：文件的对象族由 XML 元素自动判定（`SW.Blocks.*` / `SW.Types.*` /
`SW.Tags.PlcTagTable`），并把组路径解析到**该族自己的组树**（块组 / 类型组 / 标签表组是三棵独立的树）。
`categories` 只在需要收窄时使用。

**实测**：真实项目 `PEI_SinoARP_Master_V4.1.3` 上 `categories: ["types","tag_tables"]` 导出
**210 个类型 + 7 张标签表**，`failed=0`、`verificationFailed=0`，数量与另一份导出树**逐一吻合**；
类型保持了 `999_Bibliotheque/Fonctions Procede/Twin_RTD/...` 的组层级。

---

## D18. 更正：我把另一份导出树误称为 "TIA 版本控制接口（VCI）"

**事实**：`docs/EXPORT-COMPARISON.md`（原 `VCI-COMPARISON.md`）分析的那份导出树位于
`…\AutomationWorkbench\…\worktrees\master\devices\Sino_PEI\source`。我**没有依据**就把它标注为
"TIA 自带版本控制接口（VCI）"，并据此推断"VCI 不支持 Safety 块，是其能力边界"。

**更正**：用户指出该导出**不是** VCI 做的。已把文档与脚本改为中性表述（"另一份导出树"、
生成工具未知），并把"为什么那 54 个 Safety 块不在里面"标注为**未知**（可能是该工具的过滤/配置，
也可能是它的能力边界——**我没有证据判断**）。

**保留下来的事实**（与生成工具无关，均可复核）：两边的块集合为 1097 交集 / 54 仅我有 / 0 仅它有；
那 54 个全是 Safety F 语言块；抽样 10 个共有块逐字节比对，唯一差异是
`<DocumentInfo><Created>` 时间戳。

**教训**：**能观察到的事实**与**对工具的归因**必须分开写；归因需要证据。文件已重命名
（`compare-exports.ps1`、`EXPORT-COMPARISON.md`），旧的 `-Vci` 参数改为 `-Other`。

---

## D19. 测试用运行时包：改从 `app.asar` 按运行版本抽取（取代 D2 的来源）

**背景**：D2 的"已知局限"是测试链到 `~/.dsh/profiles/node_modules` 的副本
（`dsh-tools 0.1.5-rc.2`），而宿主实际跑 `0.2.0-rc.2`。`docs/ECOSYSTEM-COMPAT.md` §5.2
记下了该副本随后被 `npm install` 的缓存回收删空（`_npx` 缓存内容消失），于是 5 个测试文件
全部无法启动。

**决定**：新增 `scripts/asar-read.mjs`（最小 asar 读取器）与 `scripts/dsh-runtime-cache.mjs`
（闭包抽取）。`link:runtime` 现在**优先**从已安装 app 自己的 `resources/app.asar` 里，
按 `dependencies` **加** `peerDependencies` 计算闭包（32 个包 / 约 8 MB / 0.9 s），解包到
`<DSH_HOME>/plugin-runtime`，再把仓库的 `node_modules/@deepseek-ai/*` 链到那里。
`runtime.json` 记下宿主版本，版本变化时自动重抽。

**为什么必须走 peer**：harness 包之间普遍以 peer 互相声明，而且**加载期就 import** ——
`@deepseek-ai/dsh-tools` 一进 `lib/index.js` 就取 `@deepseek-ai/dsh-scope`。只跟
`dependencies` 会得到一个"看起来完整、第一次 import 就炸"的缓存（已实测踩到）。

**为什么不再用 `~/.dsh/profiles/*/node_modules`**：那是 0.1.5-rc.2（`cosmokit` 1.8.3，
宿主是 1.8.5）。用它等于**用错版本验收**。现在它只作为兜底候选，排在抽取缓存之后。

**顺带消除的风险**：链接现在指向 `~/.dsh/plugin-runtime`（我们自己拥有、且只含真实目录），
不再指向 DSH 安装目录里的包，所以 §5.1 那类"跟进 junction 的删除会毁掉目标"的事故无法再
经由 `node_modules/@deepseek-ai/*` 传导到 DSH 自身。`linkRuntime` 的 `--force` 也改为：
目标是 junction/symlink 时只 `unlink`，绝不递归下降。

**结果**：`pnpm test` 从"5 个文件全部无法启动"变为 **45 测试 / 44 通过 / 0 失败 / 1 跳过**，
且验的是宿主真实版本（当时 `0.2.0-rc.2`；宿主升级后同一个机制自动重抽，2026-10-19 实测宿主
`0.2.1-rc.2` 下为 77 项 / 76 通过 / 1 跳过）。

**与 `ECOSYSTEM-COMPAT` §5.2 建议 A+C 的关系**：实现的就是那条路线；唯一差别是没按
"整段 `@deepseek-ai` 作用域一起解包"，而是精确抽取闭包（32 包 vs 289 包），实测足够。

---

## D20. 给工程上下文插件暴露 `engineeringAccess` 服务（发行版 D12 的"缝 A"）

**背景**：工程上下文插件需要**指纹**才能做工程级变更检测（发行版 D6），而指纹只能
在工程打开时经 Openness 读到。工程上下文插件的边界又明确规定"不与工控软件对话"—— 所以它只能**要**，
不能自己做。发行版 [`docs/decisions.md`](../../../docs/decisions.md) **D12** 因此定下"缝 A"：
由本插件注册一个可选服务，工程上下文插件按名取用、缺席即降级。

**决定**：新增 [`src/access.ts`](../src/access.ts)，`apply` 里构造 `EngineeringAccess`
（cordis `Service` 子类，名字 `engineeringAccess`），暴露五个方法：

| 方法 | 对应控制器操作 | 说明 |
|---|---|---|
| `status()` | 无（只读 `controller_status` 的快照） | 报告"值不值得试"：可执行文件在不在、Openness 探没探过；**从不启动控制器** |
| `openProject(path, opts)` | `OpenProject` | 与 `open_project` 工具同参；`allowUpgrade` 默认 false（唯一不可逆的写） |
| `closeProject(opts)` | `CloseProject` | **`dryRun` 是必填参数**，见下 |
| `listObjects(query)` | `ListPlcObjects` | 把每族的 `{count,items,truncated}` 信封**摊平**成一行一对象；默认 `max_items=1000` |
| `exportObjects(query)` | `ExportBlocks` | 与 `export_blocks` 工具同参；只写文件，不动工程 |

**四条刻意的设计**：

1. **与工具走同一条代码路径**：每个方法都构造与对应工具**相同**的操作与参数，并复用
   `runOperation`。两个面（模型面 / 服务面）因此不可能在默认值或错误形状上互相漂移。
2. **失败语义沿用 D4**：操作级失败（TIA 拒绝、块不存在）返回 `ok:false` + 结构化 `error`；
   传输级失败（找不到 exe、超时、协议不匹配）**抛出** —— 由调用方决定怎么大声报告。
3. **`closeProject` 的 `dryRun` 必填**：工具的默认是 dry-run，而服务调用方是代码。
   让它显式写下意图，比替它在任一方向上默认更安全（写错要么什么都没干，要么丢掉未保存的改动）。
4. **`listObjects` 默认抬高 `max_items` 到 1000，并如实报告 `truncated`**：
   控制器的 `max_items` **只能截断、没有 offset**
   （`controller/OpennessHost.Plc.cs:152,166`：继续累加 `total` 但停止添加 items），
   所以"翻页取下一页"根本不存在。抬高上限 + 如实说"没取全"是唯一正确做法，
   调用方看到 `truncated` 就带更大的值重试。

**为什么不走别的缝**（发行版 D12 已论证，这里只记结论）：让工程上下文插件用 `ctx.tools.execute`
间接调工具，会受 A15（原子工具可能默认隐藏）影响，且解析是**按可见性**的；纯文件契约则把
"谁触发指纹"推回给模型编排。服务缝两者都不占。

**代价与边界**：本插件因此多了一个对外契约面 —— 改 `access.ts` 的方法签名/参数属于**跨包
破坏性变更**，要同时改该包的 `ARCHITECTURE.md` §5.3 与工程上下文插件的镜像声明。
服务**不新增任何 C# 能力**：五个方法全部落在已有的白名单操作上（`OPENNESS_OPERATIONS` 仍是 25 条、
工具仍是 26 个，`matrix:check` 因此不受影响）。

**验证**：[`test/08-access-service.test.mjs`](../test/08-access-service.test.mjs) 9 项 ——
`apply` 注册服务且卸载后消失、五个方法各自发出的操作与参数、families 摊平与 `truncated` 传播、
指纹的 `{id,value}` 与 `{id,error}` 两种形态、`closeProject` 缺 `dryRun` 抛 `TypeError`、
操作失败作为数据返回而传输失败抛出。另：`test/helpers/harness.mjs` 的替身 ctx 补上了
`fiber` / `reflect.provide` / `get`，否则真实 `Service` 无法在替身上构造（这是这次改动**修掉的
一个测试基建缺口**，不是放宽断言）。

---

## D21. 给工程上下文插件的三个方法：另存 / 重建源 / 读会话；`source/` 布局归本插件

**背景**：工程上下文插件的 `create_engineering_project` 要一口气完成"另存进 workspace → 全量导出源文件"，
而它按架构**不允许自己与 TIA Portal 对话**。所以这三个动作必须由本插件以**服务方法**提供。

**决定**：

| 方法 | 做什么 | 关键约束 |
|---|---|---|
| `saveProjectAs(directory)` | `SaveProject` + `save_as_dir` | SaveAs **只认目录**、项目名不可改（D20 已实测）；**回读** `savedAs` / `requestedSaveAsDir` / `projectPath`，调用方必须记录实际落点，而不是它请求的路径 |
| `readTiaSession()` | 报"控制器在不在 + TIA 开着哪个项目" | **从不启动控制器**（停着就回 `running:false`，一个操作都不发）；没有项目时 `project_not_open` 是**状态**不是异常，回 `projectOpen:false` + reason；有项目时读 `attributes`（name/path/isModified）+ `software`（device/software/blockCount） |
| `rebuildSource(sourceRoot, opts)` | 每 device 全量导出 + 逐条报告被拒对象 | **`sourceRoot` 以下的一切由本方法定死**（见下） |

**`source/` 以下的布局（本插件独占，代码即权威）**：

```
<sourceRoot>/<device>/blocks/<group>/<name>.xml
<sourceRoot>/<device>/types/<group>/<name>.xml
<sourceRoot>/<device>/tag_tables/<name>.xml
```

**为什么是两次 `ExportBlocks` 而不是一次**：控制器**没有 layout 选项**，而 TIA 把 blocks 写在
传入 `output_dir` 的**根**上（只有 `types/`、`tag_tables/` 各占子目录）。要让 blocks 也落在
`blocks/` 这一层，就得把它单独导出到 `<device>/blocks`。代价很小：第二次只导 types + tag_tables
（真实项目里 210 个类型 + 7 张表，远快于 1151 个块那次）。**好处是不用改 C#。**

> ⚠️ **本节被 [D24](#d24-三类各占一个目录rebuildsource-收敛成每-device-一次调用) 取代**：
> 后来选择改 C#（`BlockFolderName`），让 blocks 与另两类对称，于是每 device 只需**一次**调用、
> **一份** manifest。下面"两次调用 / 最多两份 manifest"的描述是 D21 当时的事实，保留作历史。

**连带事实（消费方必须知道）**：

- 每个 device 最多**两份** `_manifest.json`（blocks 那次一份、其余那次一份），
  *（D24 起：每 device 一份，含三个 family。）*
  各描述自己写出的文件。消费方**读 manifest / 读服务返回**，**不要自己拼路径** ——
  这是防"约定失效"的机制：路径是运行时返回的事实，不是两边各自维护的约定。
- 设备名做文件系统安全化，撞名追加 `~2`（与控制器对对象名的做法一致）。
- 被 TIA 拒绝的对象**逐条**进 `failures`（device / category / name / code / message），不静默丢。
- `skipped` 与 `verificationFailed` 是**调用级**数字，因此如实标在 device 上；
  **不**硬拆到每个 family（拆了就是编数字）。family 级只给可精确归属的 `exported` / `failed` / `manifest`。

**不注册成模型工具**：三个方法都只走服务（`engineeringAccess`），接口插件族的模型面仍是 **26 个工具**。
模型只调工程上下文插件的 `create_engineering_project`，由它按顺序调这三个 ——
这样"何时建项目、怎么建"是一次可审阅的编排，而不是让模型自己拼步骤。

**验证**：[`test/08-access-service.test.mjs`](../test/08-access-service.test.mjs) 新增 6 项：
`saveProjectAs` 的参数与回读、`readTiaSession` 的三态（停着**一个操作都不发** / 无项目 / 有项目）、
`rebuildSource` 的两次调用与三段路径、被拒对象归属到 family、目录安全化与撞名消解、
设备过滤与 `missingDevices`、以及无控制器 / 无项目时**拒绝导出**。

---

## D22. `dry_run` 收敛到 7 个工具（其余 14 个删除）

**决定**：`dry_run` 只保留在**预览本身带信息量**的工具上，其余一律删除：

| 保留（7） | 删除（14） |
|---|---|
| `open_project`、`import_blocks`、`close_project`、`delete_plc_objects`、`write_tags`、`set_block_attributes`、`protect_blocks` | `export_blocks`、`compile_plc`、`create_project`、`save_project`、`archive_project`、`project_languages`、`project_texts`、`update_project`、`portal_settings`、`create_plc_objects`、`generate_source`、`watch_and_force_tables`、`software_units`、`set_safety_settings` |

（`project_info`、`list_plc_objects`、`safety_status`、`safety_signatures`、`controller_status` 本来就没有。）

**判据（两条同时成立才留）**：

1. **预览必须算出调用方自己算不出来的东西** —— `preview = f(inputs, world)`，而且 `f` 需要
   "特权限"（遍历对象树、解析名字/路径、跨对象比对）。若 `preview ≈ inputs`（只回一个
   `wouldWrite: true`），那是仪式；
2. **风险落在写入本身**（多对象、批量、不可逆），而不是"具名对象写错名，真的调用会在写入前干净失败"。

**理由（带实测数字）**：

- **代价**：`dry_run` 在工具面里占 **6,246 字符 ≈ 1,509 token**，即本插件工具块的 **12.3 %**
  （参数块 3,221 + 描述句 3,025），比那条 26 次重复的 `KNOWLEDGE_HINT`（2,834 字符）还大 2.2 倍。
  另外 14 个默认 `true` 的工具在正常路径上要求模型**调两次**，第二次把枚举/解析整跑一遍。
- **保留者为什么值**：`import_blocks` 的预览会逐文件解析、解析目标块名、给出
  `existsInProject` / `existingGroup` / `groupMismatch` / `action`（这条 `groupMismatch` 揭示的是
  "TIA 在**整个 PLC** 范围评估名字/编号冲突，住别处的块即使 Override 也覆盖不了"，别处看不到）；
  `delete_plc_objects` 给出解析后的 `planned` + 只数**存在**对象的 `wouldDelete`；
  `write_tags` / `set_block_attributes` 给出逐项 before/after；`protect_blocks` 给出当前
  `IsKnowHowProtected` 与 `protectionAvailable`；`close_project` 给出 `isModified`（会丢什么）；
  `open_project` 是唯一的**零 TIA 接触**预检（连 TIA Portal 都不启动）。
- **删除者为什么可以删**：它们要么只写一两个具名对象、真的调用会在写入前干净失败
  （`object_already_exists`、`group_not_found`、`language_not_found`、`setting_not_found`、`file_exists`），
  要么预览只是入参复述（`portal_settings` 的预览只有一个 `wouldWrite: true`；`save_project` 那份
  12 行 plan 的字段都能从 `project_info` + 入参推出）。`project_languages` 的预览虽然会解析语言名，
  但 `action=list` 这个**只读**分支本来就返回完整当前设置，且"写语言"是随时可改回的低风险操作。

**没有做（刻意）**：不加 plan hash / 两阶段提交。预览与提交之间**没有**凭据绑定，因此它仍是
"参考"而不是"契约"（这是它**固有**的局限，不是本次引入的）；要真做成契约需要
`expected_plan_hash` 一类的协议改动，那属于**增加复杂度**，在当前阶段（基本功能尚未在真实项目上
跑通）不做。若将来要做，`planned` 已经是 `JsonObject` 列表，`Hashing.Sha256OfFile` 也已在用。

**已知的静默行为（实测，必须记住）**：`defineTool` 编译出的参数 schema **不禁止多余属性**——
实测给 `export_blocks` / `compile_plc` 传一个已删除的 `dry_run`，校验结果是
`NONE (accepted and ignored)`，即**不报错、直接忽略**。后果：按旧文档/旧习惯传
`dry_run: true` 期待"预演"的调用，会**真的写入**。缓解办法（本次**未**实施，因为要加代码）：
在 `registerTools` 的共享 `register()` 里集中拒绝未声明的 `dry_run`（约 5 行），
把静默忽略变成一条自解释的错误。目前靠文档与模型读到的实时 schema 兜着。

**代价与例外（必须记住）**：

- `project_texts` 的 `action=import` **不包在事务里**（Openness 手册禁止事务内做 ProjectText 导入），
  所以它**无法回滚**；删掉 dry-run 后这一处没有确认步骤。若将来要补，正确机制是**用户审批**
  （DSH approval 门），而不是一个零信息量的预演。
- `set_safety_settings` 也是"一个布尔开关"型写入，删除的依据与 `portal_settings` 相同；
  它改的是 `SafetyModificationsPossible`，属于安全相关设置，但预览只是入参复述，删了不损失信息。
- **`project_languages` 的多项写入不是事务性的**：`SetProjectLanguages` 逐个
  `ActiveLanguages.Add/Remove`，`FindLanguage` 对未知 culture 抛 `invalid_params` /
  `language_not_found`，但它发生在**循环内部**，因此 `active_languages: ["de-DE","xx-XX"]`
  可能"改了一半才失败"。**这不是本次引入的**（写路径一直如此，直接传 `dry_run: false` 的调用者
  早就能撞上），但过去 `dry_run` 默认 `true`，预演会**先**把整列名字解析一遍，使默认路径是
  全有或全无。删掉 `dry_run` 后这条暴露面变成首次调用即可达。它没到"必须现在修"的程度
  （项目语言随时可改回，且 `data.added` / `data.removed` 如实报告已经改了什么），
  真要修，正确做法是**在写入前预解析整列**或把这段放进事务，而**不是**恢复一个入参复述式的预演。

**改动面**（本次一起改完，缺一处 `npm run check` 就会失败）：

- `src/tools.ts`：14 个工具的 `dry_run` 参数与参数搬运删除、描述改写；8 处因删除而变成死代码的
  渲染分支（export/compile/create/save/archive×2/createPlcObjects/generateSource）删除。
- `controller/Operations*.cs`：18 个 dry 分支 + 14 处 `p.Bool("dry_run", …)` 删除；
  `Add("dryRun", dryRun)` → `false`；`OperationsProject.cs` 的 `PortalSettings` 里
  `else if` 因为 `if (dryRun)` 被删而必须改回 `if`，`AccessPortalSetting(..., !dryRun)` → `true`。
- `src/access.ts`：`ExportObjectsQuery.dryRun`、`SaveProjectAsOptions.dryRun`、
  `RebuildSourceOptions.dryRun` 删除（它们映射的正是被删的三个操作，留着就是**说谎的选项**）。
- 测试：`01-load`、`04-tools`、`08-access-service` 中编码旧默认值的断言改为新策略；
  `04-tools` 新增"只有预览带信息量的工具保留 dry-run"一项，双向断言 14 个不发 `dry_run`、4 个默认 `true`。
- 文档：README §4 表格与 §4.2、`docs/EXTENDED-SURFACE.md`、`docs/PROTOCOL.md`、
  `docs/VERIFICATION-PLAN.md`、`docs/FUNCTIONAL-TEST.md`；覆盖矩阵用 `npm run matrix:build` 重建
  （`src/tools.ts` 的参数面变了，代码指纹随之变）。
- **D5 不修改**：它记录的是当时的划分（历史），其表已被本条取代。

**验证**：`npm test` = 77 项（76 通过 / 1 跳过 / 0 失败）；`npm run build` 与 C# `dotnet build`
（0 warning / 0 error）+ `--self-test` 全绿；`npm run matrix:check`、`npm run skills:check` 通过。

**回退**：`git checkout -- packages/dsh-tia-openness-v17-min`（本条与代码同一提交，无跨提交依赖）。

---

## D23. `rebuildSource` 的已知缺口（2026-10 复盘；🟡 待修，行号按 D22 之后的工作树）

**背景**：工程上下文插件上线了它的第一个工具 `create_engineering_project`（该包 **D22**），
它按顺序调 `readTiaSession` / `saveProjectAs` / `rebuildSource` —— 也就是说 `rebuildSource` 第一次有了
真实调用方。逐个核对 C# 之后的结论：happy path 是完整的（每 device 两次 `ExportBlocks`、三段布局、
每 device 最多两份 manifest、逐条 `failures`、`missingDevices`、按设备过滤），但有五处不完整，
其中第 1、2 条会产出**看起来正常的错答案**。

| # | 缺口 | 证据（当前工作树行号） | 后果 | 状态 |
|---|---|---|---|---|
| 1 | `exported == 0 && plan.Count > 0` 不区分"全被跳过"与"全被拒绝" | [`controller/Operations.cs:346-353`](../controller/Operations.cs#L346-L353)（跳过见 `:273-279`） | 对**已建好**的树重跑（`overwrite=false`）返回 `export_failed`，消息却写着 "Openness refused all N object(s)"，真实原因是"文件都已在"；文件和 manifest 其实都写好了（manifest 在抛错**之前**的 `:335-341` 写出） | 🟡 消费方已兜住（工程上下文插件把它读成"什么都没写"并提示 `overwrite=true`）；**manifest 部分已由 D32 修**（跳过行保留），但全跳过仍抛 `export_failed`，错误帧条件未改 |
| 2 | **Software Units 不被遍历** | `CollectBlocks` 只从 `software.BlockGroup` 递归（[`OpennessHost.cs:572-576`](../controller/OpennessHost.cs#L572-L576)、`:610`）；单元是另一棵树 `PlcUnit.BlockGroup`（[`OpennessHost.Plc.cs:1250`](../controller/OpennessHost.Plc.cs#L1250)）；`CollectTypes` / `CollectTagTables` 同理 | 用了软件单元的工程，源文件树**整整少一批对象而没有任何提示**（不报错、不 warning）—— 五条里唯一的**静默**错误 | ⬜ 待修（优先级最高） |
| 3 | **从不清理陈旧文件** | 导出路径里没有任何 `Delete`（全仓只有 [`SelfTest.cs:55`](../controller/SelfTest.cs#L55) 删临时目录） | 在 TIA 里删掉的块，XML 永远留在磁盘；`overwrite=true` 也只替换同名文件 → 树是**增量堆积**而非快照，P2 的变更检测与图谱 ingest 会把"已删除"看成"还在" | 🟡 D32 让 `overwrite=true` 真正原子替换同名文件；**陈旧文件 prune 仍待修**（删掉的块 XML 仍会留在树里） |
| 4 | 一个文件读不回来 → **整次调用**失败 | [`Operations.cs:365-371`](../controller/Operations.cs#L365-L371)（`verificationFailures > 0` 即抛） | 文件全写完了，只要有一个读不回来（被其它进程锁住等），这个 device 的调用就是失败 | ⬜ 待定（也可能就是刻意的严格） |
| 5 | 空集合被当成错误 | [`Operations.cs:243-249`](../controller/Operations.cs#L243-L249) | "这台设备没有块"或"没有类型也没有标签表"是**正常状态**，却报 `object_not_found`，还会中断后面的 device（本方法第一次失败就 return，见 `src/access.ts` 的两处 early return） | ⬜ 待定 |

**另一条报告口径问题**（消费方已自行修正，提供方也值得改）：
`counts[family]` 是 `CountByCategory(plan)`（[`Operations.cs:251`](../controller/Operations.cs#L251)，在写入**之前**算的），
**包含被跳过的对象**；而 `src/access.ts` 的 `RebuiltFamily.exported` 注释写的是 "Objects TIA wrote for this family"，
并不准确。真正写成功的数字是调用级的 `summary.exported`（`:326`），而它在**成功路径上没有**被服务暴露出来
（失败路径反而有，因为失败帧带着部分 `data`，见 `controller/Program.cs:545-550`）。
工程上下文插件因此自己算 `written = planned - skipped - refused`，并在失败帧里优先采信 `summary.exported`
（该包 `src/access.ts` 的 `RebuildTotals`）。

**与 D22 的接口**：`rebuildSource` 现在**没有** `dryRun` 了（随 D22 一起删）—— 重建一定写盘。
这不影响消费方：它的"只给计划"由 `readTiaSession` 单独算得出来，从不依赖控制器的 dry run。

**落地的机器约束**：动 `controller/*.cs` 必须重跑 `npm run matrix:build` 并让 `matrix:check` 通过
（本包 AGENTS.md §1），且 `npm run build:controller` 需要本机 TIA Portal V17 + NuGet 源 ——
所以这几条要留到**真机那一轮**一起做；现在改等于改一份编不了、也验不了的代码。

> 第 1、5 条与 D24 有交互：D24 把每 device 的导出从两次并成一次，于是"计划为空"的机会从两次
> 降到一次（只有整台设备三类全空才触发）；第 1 条（"全被跳过"被报成 `export_failed`）仍在。

---

## D24. 三类各占一个目录，`rebuildSource` 收敛成每 device 一次调用

**背景**：D21 的布局是 `<device>/blocks/…` + `<device>/types/…` + `<device>/tag_tables/…`，
但控制器只把 blocks 写到传入 `output_dir` 的**根**，types / tag_tables 各进子目录 ——
所以"blocks 也落在 `blocks/` 下"是靠**两次导出**换来的：第一次 `output_dir=<device>/blocks`（只导 blocks），
第二次 `output_dir=<device>`（导 types + tag_tables）。代价是每 device 两次 TIA 往返、两份 manifest、
两次超时暴露，而且**块组恰好叫 `types` / `tag_tables` 时会与另外两类挤进同一个目录**。

**决定**：让 blocks 与另两类**对称** —— 新增 `BlockFolderName = "blocks"`，
`BuildBlockExportPlan(blocks, Path.Combine(outputDir, BlockFolderName), …)`。
于是**一次调用**（`output_dir = <device>`、`categories: ['blocks','types','tag_tables']`）就得到：

```
<sourceRoot>/<device>/blocks/<group>/<name>.xml
<sourceRoot>/<device>/types/<group>/<name>.xml
<sourceRoot>/<device>/tag_tables/<name>.xml
<sourceRoot>/<device>/_manifest.json      ← 一份，counts 含三个 family
```

**代价（破坏性）**：`export_blocks` 的**输出布局变了** —— 以前 blocks 落在调用方给的那个目录的根下，
现在落 `blocks/` 子目录。任何"根目录下就是 blocks"的调用方/脚本都要跟着改
（[`OUTPUT-CONTRACT.md`](OUTPUT-CONTRACT.md) §2 已改，并标明该节的真实例子是 D24 之前测的）。

**收益**：① 三类的命名空间分开，组名撞目录的隐患消失；② 每 device 一次往返 ⇒ 超时暴露减半
（对默认 5 分钟的 `requestTimeoutMs` 是实质差别）；③ D23 第 5 条（计划为空即抛错）的机会从两次降到一次；
④ 每 device 一份覆盖三类的 manifest ⇒ 消费方不再需要自己合并，工程上下文插件因此**取消**了
原计划的"工具侧合并清单"。

**验证**：`test/08-access-service.test.mjs` 改成单次调用断言（`categories`、`output_dir`、
三个 family 报同一份 manifest、设备过滤后仍是一次调用）；`npm test` 77 项（76 通过 / 1 跳过）；
`npm run build:controller` 成功且 `--self-test` 全绿（本机 TIA Portal V17 的 PublicAPI 解析正常、
Openness 用户组 `isMember: true`）；`npm run matrix:build` + `matrix:check` 通过。

**未验证**：真机上的一次调用导出（需要 TIA Portal 里打开一个真实项目）。**注意**：
`controller/bin/*.exe` 是随包出货的交付物，已按本条重新构建 —— 源码与二进制必须一起提交。

---

## D25. 工具注册拆成第二个 Loader 行（`./tools`），宿主行改为不含工具

**背景**：DSH 按**声明作用域**决定工具对谁可见。原来 26 个工具与控制器在**同一行**（`src/index.ts`）
里注册，于是它们落在**宿主（全局）平面**：任何 agent —— 包括被派生的子 agent —— 都继承。
发行版要引入两个 agent preset：`leader`（主 agent，保留全部 26 个工具）与 `expert`
（子 agent，**不应**看到任何 TIA 工具）。只要工具还挂在宿主行，preset 就无法把工具面收窄。

**决定**：把**模型可见的工具注册**拆成第二个 Loader 行，宿主行只留 composition 级资源。

| | 宿主行 | 工具行 |
|---|---|---|
| 入口 | `src/index.ts` → `lib/index.js`（`exports["."]`） | `src/tools-entry.ts` → `lib/tools-entry.js`（`exports["./tools"]`） |
| `name` | `tia-openness-v17` | `tia-openness-v17-tools` |
| `inject` | `[]` | `['tools', 'tiaOpennessRuntime']` |
| 内容 | `ControllerProcess` + `ctx.effect` 所有权、`engineeringAccess`（公开缝，D20）、`tiaOpennessRuntime`（**内部**缝）、bundled skill provider | 26 个模型可见工具（`src/tools.ts`，两份行共用） |

- 新文件 `src/runtime-service.ts` 提供 `TIA_RUNTIME_SERVICE = 'tiaOpennessRuntime'` 与
  `class TiaOpennessRuntime extends Service`，构造签名 `(ctx, dependencies)` 与 `EngineeringAccess`
  一致；它**只**暴露 `request` / `status` / `verbose` 三个成员（就是 `ToolDependencies` 里工具真正
  用到的部分），并且只以**类型**方式 import `tools.ts`，所以构造它不会注册任何工具。
- 工具行 `apply` 通过 `ctx.get('tiaOpennessRuntime')` 读回该缝，用
  `registerTools(ctx, { request, status, verbose, log: ctx.logger(name) })` 注册；工具名、顺序、
  参数与描述**一个字符都没改**。
- `src/tools.ts` 不动：它仍是唯一实现，工具行只决定这些工具**在哪里可见**。

**为什么不让工具行自己再起一个控制器（或有自己的一份配置）**：一个宿主进程只能有一个 Openness
客户端（D10），第二份 `ControllerProcess` 会开第二个 TIA Portal 会话并互相阻塞；而且配置应只有
一处（宿主行的 `Config`），工具行从缝里读归一化后的值即可。

**为什么这个缝不是公开接口**：它只服务本包的两行。其它插件要驱动 TIA 仍只能走 `engineeringAccess`
（D20 / 发行版 D12），否则就等于给外部开了第二条绕过架构约束的通路。因此它不进 package 根导出，
文档里也明确标注"internal"。

**顺序**：工具行的 `inject` 含 `TIA_RUNTIME_SERVICE`，loader 会等到宿主行把它提供出来再调用
`apply` —— 所以两行在 composition 里的先后无所谓；反过来，**只声明工具行而不声明宿主行**时，
工具行会一直等不到该服务（`inject` 的语义），不会静默注册一堆够不到 TIA 的工具。
手工调用 `apply` 时会以该服务名抛错（`test/01-load.test.mjs` 有一项守着）。

**代价（破坏性）**：`inject` 变了。任何**期望宿主行自己带上 26 个工具**的 profile 都必须显式声明
`./tools` 行，否则模型看不到工具（`--dump-config` 不会报错，属于静默变化）；
`packages/` 之外的调用方（发行版蓝图）由本次改动的调用方负责同步。

**验证**：`npm test` 84 项（83 通过 / 1 跳过）；`npm run build`；`npm run matrix:build` +
`matrix:check`；`npm run skills:check`。测试改动：`01-load` 改为对两行分别断言并新增
"工具行注册同名同序的 26 个工具""宿主行不注册任何工具""缺宿主行时工具行报错"三项；
`02-lifecycle`、`06-skills` 改用 `withTools`（同 context 上先后挂两行）；`08-access-service`
新增内部缝的生命周期断言；新增 `09-two-rows.test.mjs`，在**真实** cordis 服务图上把两行当
兄弟插件挂载，证明跨行 `inject` / `ctx.get` 能解析到宿主行的缝、且宿主行一个工具都不注册。

**未验证**：真实宿主里把 `./tools` 行写进 agent preset 后的实际可见性
（需要在物化 profile 里声明两行并观察 leader / expert 的工具面）。本次只到包内单测与
构建/矩阵/知识库校验。

---

## D26. 版本管理取证下沉到控制器：`PlcChecksum` 与 `SyncScan`（S0/S1）

**背景**：版本管理方案（发行版侧）把五个库分成"证据产生"与"记账"两半：TIA 插件必须能读
**PLC 级 checksum**、**逐块/逐 UDT 指纹**，并把"变了什么"算出来；工程上下文插件只做
状态机、STAGE/DRAFT、git 与模型判断。真实项目有 1152 块，`listObjects` 又有 1000 条上限
且没有 offset，所以"把全部指纹拉回 TS 再比"既慢又会被截断。

**决定**：

1. **新增两个服务专用操作**（`OperationCatalog` 与 `src/protocol.ts` 同步，追加在末尾）：
   - `PlcChecksum`：读 `PlcSoftware.GetService<PlcChecksumProvider>().Software`。
     **V17 的实际属性名是 `Software`，不是新手册/技能库里的 `Checksum`**（已用本机
     `Siemens.Engineering.dll` 反射核对）。空字符串表示"未编译，或改动后未再编译"，
     以 `checksum_unavailable` 回报——这是状态，不是传输错误。
   - `SyncScan`：读一次 checksum；与上一版 evidence 的 `plcChecksum` 相同则直接返回
     `unchanged`，**不枚举、不导出**；不同则自己遍历块/类型/标签表（因此不受 1000 条上限
     影响），逐对象比对指纹，标签表全部导出后比对归一化内容哈希，只把差异写进
     `stage_dir`，并在那里写下一版 `_evidence.json`。
2. **evidence 是控制器写的**：`controller/Evidence.cs` 定义 schema v1（`schemaVersion` /
   `hashAlgo` / `device` / `software` / `plcChecksum` / `stateId` / `objects` /
   `unexportable` / `tombstones`）。块/类型按 `FingerprintProvider` 的全部面；标签表按
   `xml-norm-v1`（剥 `<DocumentInfo>`、统一换行）；删除写墓碑；被 TIA 拒绝导出的对象只进
   `unexportable`，**绝不当作删除**。文件里不写时间戳（时间进提交信息），保证同一组事实
   产生同样字节。
3. **不新增模型工具**：模型面仍是 26 个。逐块比对指纹是工作流的一步，由
   `engineeringAccess.readPlcChecksum()` / `syncScan()` 暴露给工程上下文插件；
   `test/04-tools.test.mjs` 因此把"工具数 = 操作数"改成"工具数 = 操作数 − 两个服务专用操作"。
4. **C# 只做 TIA 侧事实**：它不知道 STAGE/SOURCE 的语义，也不碰 git；`source_root` 只回显，
   文件写到调用方给的 `stage_dir`。账本最终提交进 `source/` 由上下文插件负责。

**为什么 checksum 只读一次**：一次读取 5–8 秒（用户实测），两次不值得；导出期间 TIA 被
独占，不存在"导出中途被改"的窗口。checksum 相等就说明编译后的软件一致（用户已在 V17
实测：改注释也会让它消失），所以相等时连指纹都不拉。

**验证**：

- 控制器自测 17 项全过，新增 `evidence_roundtrip` / `evidence_diff` /
  `evidence_xml_normalization`；
- `npm test` 101 项（100 通过 / 1 跳过）：`08-access-service` 新增 4 项覆盖两个服务方法，
  `04-tools` 改一项守住"服务专用操作没有工具"；
- `npm run matrix:build` → 操作 27 / 工具 26，`matrix:check` 通过；
  覆盖矩阵里 "Functions for accessing PLC service" 与 "Accessing Software Checksum"
  从 `none` 改为 `done`。

**真机验证（2026-10-22，`PEI_SinoARP_SWT2`）**：

- `OpenProject` 可见窗口 68–79 s；`PlcChecksum` 返回 `C0 01 C3 13 58 AC 0E 50`（3.2 s）。
- `SyncScan` 全量：1155 块 / 215 类型 / 7 标签表，1376 个文件 / 74.8 MB / **121–231 s**
  （两次实测；TIA 缓存冷热差异明显）。evidence 671,737 字节，`unexportable` 1 个
  （`FOB_SAFETY`，TIA 明确拒绝导出，未误判为删除）。
- **慢路径（checksum 不一致）**：把上一版 evidence 的 `plcChecksum` 改成假值、并改一个块的
  `Comments` 指纹，制造“1 块变化”：`SyncScan` 用时 **48.3 s**，导出 **8 个文件**
  （1 个变化块 + 全部 7 个标签表），`changed=1`、`added=0`、`removed=0`。
  其中枚举 + 全部指纹约 30 s，其余是 8 次导出、标签表哈希与 evidence 写入。
- 同一账本第二次 `SyncScan`：`unchanged: true`，**1,635–2,993 ms**（checksum 快路径生效）。
- `CloseProject` 7.9 s。
- **headless 的坑**：2026-10-21 用 `with_window: false` 对同一工程，600 s 未返回；
  可见窗口 68–79 s 成功。`create_engineering_project` 默认可见窗口是对的，S2 不要默认 headless。
- 仍未由本仓实测：编辑后 checksum 变空、编译后恢复（用户已在 V17 上验证过）。

**S3 还缺的服务方法**（本次未做）：`importObjects`、`compilePlc`、`saveProject`。
`CompilePlc` / `SaveProject` 操作已存在，只差 `access.ts` 的方法；`ImportObjects`
需要一个"每文件带目标组、单事务"的新操作。

---

## D27. 清单改名为 `_manifest.json`：evidence 记账，manifest 做派生清单（同一次 `SyncScan` 生成）

**背景**：`_tia-openness-manifest.json` 之前是**每次导出调用一份**、随调用覆盖写；
`SyncScan` 只导出变化块，如果继续沿用这个语义，UI 与图谱引擎会看到一份"局部清单"。
同时它的字段（`bytes` / `sha256` / `simaticType` / `declaredName` / `declaredNumber` /
`programmingLanguage` / `verified`）是 evidence 没有的，且必须保持最新；而
`generatedAt` / `outputDir` / 绝对 `file` 是会制造无意义 diff 的字段。

**决定**：

1. **改名为 `_manifest.json`**，并同步所有消费方：图谱引擎 `DeviceManifest.FileName`
   （重建 `engine/bin`）、UI 的 `MANIFEST_FILE` 常量与测试、上下文插件测试、文档。
   不双写旧名——双写会多一份 ~0.77 MB 文件并掩盖漏改。
2. **两个文件、一次 `SyncScan` 调用**：
   - `_evidence.json`：状态账本（指纹 / 归一化哈希 / 墓碑 / `plcChecksum` / `stateId`），
     是"是否同一状态、谁变了"的唯一权威；
   - `_manifest.json`：清单/审计视图（文件事实 + 展示元数据），可由 evidence + 源文件重建，
     **不参与等值判断**。
3. **manifest 增量维护**，不再按调用覆盖：
   - 变化/新增对象：从本次 `VerifyExportedFile` 的结果生成条目；
   - 未变化对象：从上一版 manifest 原样带过来，不重读、不重导；
   - 被删除对象：从清单消失；`unexportable` 进 `failures[]`；
   - **标签表**：全部导出到 scratch 算归一化哈希，只有内容真的变了的才提升到 STAGE；
     未变的从 scratch 删除，清单沿用上一版条目。这样 1 块变化的同步只产生 1 个文件，
     不会因为 `<DocumentInfo><Created>` 让 7 张没变的表产生 diff。
4. **manifest 不写 `generatedAt` / `outputDir`，`file` 用相对路径**。时间进提交信息；
   图谱引擎本来就用 `deviceDir + category + group + name` 重算路径，不依赖绝对路径。
5. **`SyncScan` 新增 `manifest_path` 输入**；缺失/不可读时视为"需要重建"，把全部对象导出一次
   并从同一批导出记录生成清单，`data.manifestRebuilt = true`。checksum 快路径要求
   evidence 与 manifest 都可用，避免"状态没变但清单缺失"被跳过。
6. **`ExportBlocks` 的清单是 per-call 审计件**，仍写到它自己的 `output_dir/_manifest.json`；
   工程里提交的那份 `source/<device>/_manifest.json` 只由 `SyncScan` 写。

**验证**：全仓 `pnpm -r build` + `pnpm -r test` 全过（TIA 101 / context 56 / graph 115 /
ui 47+22 / git 33）；控制器自测 17/17；图谱引擎重建后 `--self-test` 通过。
真机对 `SyncScan` 的 manifest 生成与标签表 only-changed 提升，留到 S2 接上上下文插件后一起验。

---

## D28. 服务面补上 `retrieveProject`：`.zap17` 归档取回也走"缝 A"

**背景**：`archive_project` 工具早就能 `action=retrieve`（控制器 `OpennessHost.Project.cs` 的
`RetrieveProjectFrom` → `Projects.Retrieve` / `RetrieveWithUpgrade`），但工程上下文插件建工作区时
只会用 `.ap17`：`create_engineering_project` 的 `source_project` 只接受工程文件，遇到 `.zap17`
没有入口，只能让用户先在 TIA 里手工取回。取回与打开是同一件事的两种来源（工程文件 vs 归档），
所以它属于**服务面**，而不是再给模型加一个必须手工编排的工具。

**决定**：

1. **`engineeringAccess` 新增 `retrieveProject(archivePath, targetDir, opts)`**，映射
   `ArchiveProject` + `action=retrieve`，参数与 `archive_project` 工具的 retrieve 分支**逐字一致**
   （`archive_path` / `target_dir` / `upgrade` / `project_open_mode` / `with_window`），
   复用 `runOperation`，与既有方法同一套失败约定（操作级失败回数据，传输级失败抛出）。
2. **回读 TIA 的实际落点**：结果里显式带上 `archivePath` / `targetDir` / `projectName` /
   `projectPath`。取回**保留归档里的工程名**（TIA 解包归档里的工程文件夹），与另存
   "用目录名命名"不同，调用方必须记录返回值而不是自己拼路径。
3. **`upgrade` 默认 false**：只有更早版本写的归档才需要 `RetrieveWithUpgrade`，而它会把解包出来的
   副本改写成 V17（归档本身不动）。是否同意由调用方决定，服务不替它默认。
4. **不新增模型工具**：模型面仍是 36 个工具；取回由上下文插件在建工程时按文件类型自动选择。
   覆盖矩阵的 `TOOL_GAPS` 不需要新条目（该能力早已通过 `archive_project` 暴露）。

**验证**：`test/08-access-service.test.mjs` 新增 2 项（参数逐字一致 + `upgrade`/窗口/打开模式透传、
操作级拒绝保持为数据、控制器省略路径时回填请求值；方法清单覆盖 `retrieveProject`）。
真机对 `.zap17` 的取回尚未验证 —— README §10 把"archive_project 的取回"列在待实测清单里，
在工作流里默认采用它之前，需要先按 `docs/VERIFICATION-PLAN.md` §2.5 跑一次。

---

## D29. 块编辑器操作 `ShowBlocksInEditor`：能开，但只在带界面的会话里开

**背景**：使用者的诉求是"agent 按要求打开某个程序块时，在 TIA 里把块编辑器打开，并支持批量"。
Openness 里这件事只有一条路：`Siemens.Engineering.IShowable.ShowInEditor()`。V17 的
`Siemens.Engineering.dll`（17.0.0.0）反射实证：该接口只有一个成员、无参、返回 `void`；
13 个类型实现它 —— `PlcBlock` 与 `OB`/`FB`/`FC`/`DataBlock` 各族，另有 `PlcTagTable`、
`PlcWatchTable`、`PlcForceTable`。**没有批量重载**，所以"批量"必须由控制器循环 + 一次请求承担。

**决定**：

1. **新增白名单操作 `ShowBlocksInEditor` + 工具 `show_blocks_in_editor`**，参数只有
   `block_names`（必填，`Name` 或 `Group/Name`）与 `device_name`/`software_name`。
   不复用 `list_plc_objects`：那个是读，这个是界面动作，混在一个操作里会让"有没有写"更难判。
2. **只支持块，不做标签表/监视表**。同样是 `IShowable`，但那三类的"打开"是另一组编辑器，
   与程序块的诉求不同；先做被真正需要的那个，别把三套 UI 语义塞进一个操作。
3. **无界面实例直接拒绝（`editor_unavailable`），不尝试"顺手起一个可见实例"**：
   工程属于打开它的那个 TIA Portal 实例，句柄不能跨实例搬，`ShowInEditor` 也只有在有 UI 的
   实例里才有意义。错误信息给出唯一可行的补救：`close_project` → `open_project(with_window=true)`，
   或 `adopt_open_project` 接管操作者已经开好的窗口。为此 `OpennessHost` 记录
   `HasUserInterface`（创建时的模式；附加到运行中实例时读 `TiaPortalProcess.Mode`），
   `open_project`/`create_project`/`archive_project(retrieve)` 回报的 `withUserInterface`
   也改成**实际**模式而不是请求值 —— 否则"请求可见但附加到了无界面实例"会撒谎。
4. **先解析、后打开；重名即报错**。`block_not_found` 与 `block_ambiguous` 都在第一个编辑器
   打开之前抛出：打错一个字不该让界面上留下半批页签；裸名字在多个用户组里存在时，宁可要求
   `Group/Name` 也不"取第一个"（那是会打开错块的静默错误，现有 `FindBlock` 的取首个语义在这里不合适）。
5. **逐块容错，只有全败才失败**。被 TIA 拒绝的单块（典型：know-how 保护块的密码框）进
   `data.failed`，其余继续；`editor_show_failed` 只在 `opened` 为空时抛出，并带上完整失败清单。
6. **上限 100 块**（`too_many_blocks`）。参考工程 1155 个块，一个块一个编辑器页签，
   不设上限等于给"把界面埋掉"留了一条一键路径。
7. **没有 `dry_run`**（沿用 D22 的判据）：它不写工程，预览只是复述名单；真正的风险（弹框挂住）
   不在参数里，而在界面里，预演救不了。
8. **`changes` 记 `block shown_in_editor`**。它不是工程改动，但它是这次请求在界面上**实际
   发生的事**，而 `changes` 正是消费方（`/tia-*` 卡片、ui-tia-console）读的那条流。

**验证**：`npm run build` + `npm test`（112 项，111 通过 / 1 跳过）；`controller/build.ps1`
重编 + `--self-test` 全过（白名单 39 条逐一比对）；`matrix:build` 后 `matrix:check` 通过，
覆盖矩阵把手册条目 "Starting the block editor" 从"未适配"改为"已适配"（仍带前置条件 D=界面）。

**真机实测（2026-11-04，V17）**：接管一个带界面的 TIA Portal 会话里已打开的工程
`PEI_HF_M4L_ZRW_Test_V5.1`（782 块，`data.withUserInterface:true`）后：

| 调用 | 结果 |
|---|---|
| `ShowBlocksInEditor(["Main_Cav_A"])` | `ok`，3.1 s，1 块：`kind:"OB"` / `group:"01_Cavité_A/"` / LAD / number 123；`changes` 一条 `block shown_in_editor` |
| `ShowBlocksInEditor(["Time error interrupt", "999_Bibliotheque/Fonctions méthode/1001_SCP_IN/SCP_IN", "Default_SupervisionDB"])` | `ok`，5.2 s，3 块全成功（OB/LAD、FB/SCL、InstanceDB/DB），`kind` 分别报 `OB`/`FB`/`InstanceDB`；组路径里的空格与非 ASCII（`méthode`、`Cavité`）都能解析 |
| `ShowBlocksInEditor(["NoSuchBlockXYZ"])` | `block_not_found`（1.9 s），`data` 为空、**一个编辑器都没开**，`details.availableCount:782` |

结论：`IShowable.ShowInEditor()` 在带界面的 V17 上确实把块开进编辑器；逐块约 1.7 s；
"先解析后打开"在真机上兑现（未命中不会留下半个页签）。**尚未验证**：`editor_unavailable`
（无界面会话，被前置检查挡住没有触发过）与保护块弹框（需要刻意给块加保护再试）。

---

## D30. 默认带界面：`with_window` 的默认值从 false 翻成 true

**背景**：使用者反馈"打开 TIA 项目时经常是 headless 打开，需要看界面的时候看不到"。根因是默认值
分布在三层且都写了 false：工具层（`open_project` 等干脆不传，交给控制器）、服务层
（`openProject`/`retrieveProject` 的 `?? false`）、控制器层（`p.Bool("with_window", false)`）。
任何一层漏掉，上层再想"默认可见"都无效；而模型调用 `open_project` 时几乎不会显式传这个参数。

**决定**：

1. **三层默认值统一为 true**：`src/tools.ts` 的每个 `with_window` 参数都显式发送
   `args.with_window ?? true`（不再省略）；`src/access.ts` 的 `openProject`/`retrieveProject`
   同样 `?? true`；控制器 `Operations*.cs` 的 `p.Bool("with_window", true)`。
   因此**只有显式 `with_window: false` 才走 headless** —— 这就是"极少数指定的情况"：
   无人值守/批处理/没有交互桌面的机器。
2. **可见请求绝不附加到 headless 实例**：`EnsurePortal` 原实现附加到
   `TiaPortal.GetProcesses()[0]`，只要排在第一的是无界面实例，`with_window=true` 也会落进
   一个看不见的窗口。现在 `FindVisibleProcess()` 只挑 `TiaPortalProcess.Mode == WithUserInterface`
   的实例；只有 headless 在跑时记一条日志并**新起一个可见实例**，而不是静默附加。
3. **附加对象按用途挑，且一次只能装一个工程**：V17 一个实例只允许一个 primary 工程。操作者
   常常开着一个带界面的 TIA 窗口做别的事，若把"打开工程"附加到它，`Projects.Open` 必然报
   "Another project is already open"。所以可见请求带一个用途枚举：打开/新建/取回要
   `FreeInstance`（优先 `ProjectPath == null` 的可见实例；都被占用时**新起一个**可见实例；
   只有路径正好就是请求的工程时才附加它），设置/安全读用 `Any`（占用的窗口也能读全局设置，
   不为读一个设置再开一个窗口），`adopt_open_project` 用 `OpenProject`（要那个已经开了工程的
   窗口）。附带一条更准的错误：附加到的窗口已经持有工程时，`open_project` 直接回
   `project_already_open`（details 带 `openProject` 路径与 `hint: adopt_open_project`），
   而不是让 `Projects.Open` 抛 TIA 的泛化文案。
4. **回报实际模式**：`open_project`/`create_project`/`archive_project(retrieve)` 的
   `data.withUserInterface` 用 `HasUserInterface`（创建时的模式；附加时读 `TiaPortalProcess.Mode`），
   不再复述请求值。与 D29 的实现共用同一个字段。
5. **headless 仍然是一等公民**：`with_window: false` 的语义、参数与返回不变，只是从默认变成显式。

**为什么不做成配置项**：本仓库的 profile 配置是给部署方调超时/路径这类环境参数的；"要不要看见
窗口"是**这一次调用**的意图，写进工具参数比写进 profile 更准确，也避免一个 profile 里两种默认值
并存。若将来出现"整台机器永远无桌面"的部署，再讨论 `defaultWithWindow` 配置项。

**验证**：`npm run build`、`npm test`（`04-tools` 断言默认 true + 显式 false 的 opt-out；
`08-access-service` 断言服务层同样发送 true）、`controller/build.ps1` 重编 + `--self-test`（20 项全过）、
`matrix:build` 后 `matrix:check` 通过。

**真机实测（2026-11-04，V17，PEI_SinoARP_SWT2）**：机器上已有一个操作者开着的带界面 TIA
（`Siemens.Automation.Portal.exe` pid 21224，主窗口标题是另一个工程 `PEI_HF_M4L_ZRW_Test_V5.1`）。
直接用控制器 stdio 发 `OpenProject`（**不传** `with_window`）：

| 观察点 | 结果 |
|---|---|
| `progress` 第一行 | `Starting TIA Portal V17 (with user interface)` —— 没有附加到那个已占用工程的操作者实例，而是新起了一个 |
| 新进程窗口 | `Siemens.Automation.Portal.exe` pid 15908，`MainWindowHandle != 0`，标题从 `Siemens` 变为工程路径 |
| `result` | `ok=true`，44.3 s，`data.withUserInterface=true`，`projectName=PEI_SinoARP_SWT2`，1155 块 |
| `CloseProject{close_portal:true}` | `closed=true` / `portalClosed=true`；只关掉了测试实例，操作者的 21224 未受影响 |

顺带发现并固化：重建 exe 后**第一次**附加/启动可能因 Openness 白名单（哈希变了）卡住约 200 s 并报
`EngineeringSecurityException: Security error. The operation has timed out.`，重试即通过 —— 与
`HANDOFF-PLCSIM-DOWNLOAD.md` 记录一致，不是本次改动的回归。两个**未**在真机覆盖的分支：
"只有 headless 实例在跑时新起可见实例"（当时没有 headless 实例）与 `project_already_open` 的
新文案（附加到已占窗口的分支被 `FreeInstance` 策略绕开了）。

## D31. 项目库：补到 Openness 能给的上限，类型版本发布明确交给 TIA UI

**背景**：V17 项目库（`Project.ProjectLibrary`）里有两棵语义不同的树——版本化的 `Types`
（`LibraryType`/`LibraryTypeVersion`，状态 `InWork`/`Committed`）与无版本的 `Master copies`
（`MasterCopy`）。此前控制器完全没有引用 `Siemens.Engineering.Library*`（覆盖矩阵里 0/47 类型），
模型既看不到类型/版本，也拿不到主副本。

**决定**：

1. **一个控制器操作 `ProjectLibrary` + 一个工具 `project_library`**，用 `action` 分六个子面
   （`browse`/`read`/`write`/`publish`/`organize`/`use`）。理由与 `archive_project` 的
   `action=archive|retrieve` 相同：这些子面共享同一套类型/版本/主副本定位逻辑，拆成 10+ 个工具
   只会让模型在工具表里迷路；控制器侧仍是一个白名单操作，矩阵的"操作/工具"对照不变。
2. **类型版本只做 Openness 存在的动作**：枚举、`Export`、`SetAsDefault`、`Delete`、
   `FindInstances`、`Dependencies`/`Dependents`。V17 的 `LibraryTypeVersion` 没有
   Import/CreateVersion/Release，`State` 只读；因此 `publish/write kind=type_version`
   返回 `library_type_version_publish_unsupported`，`details.uiSteps` 给 TIA UI 步骤，
   `details.fallback` 给"导出→编辑→作为主副本发布"的可执行闭环。**不伪造一个 `State=Committed`**。
3. **"编辑并发布新版本"落在主副本上**：主副本无版本号，所以 `mode=new_version` 只是命名约定
   （`<name>_v<label>`），`mode=replace` + `keep_previous=true` 把旧副本改名保留。发布流程在
   一个事务里"改暂存名→导入→Create 主副本→处理旧名→删除暂存对象→Commit"；目标名在工程里空闲
   时直接用目标名导入，保证主副本的**内容名**正确（否则会留下 `dsh_lib_…`，实测抓到）。
4. **库版本 XML 要剥壳**：`LibraryTypeVersion.Export` 的根是
   `SW.Types.PlcTypeLibraryTypeVersion`（或 `SW.Blocks.CodeBlockLibraryTypeVersion`），
   真正的对象在 `<ObjectList>` 的 `ContentObject`。`SimaticMl.ReadHeader`/`RewriteObjectName`
   识别包装层并剥掉 `LibraryConformanceStatus`/`LibraryTypeGuid`/`VersionNumber` 等库元数据，
   否则导入工程会失败。
5. **主副本导出在事务里实例化后回滚**：读主副本没有直接 `Export`，只能先 `CreateFrom` 成工程对象
   再导出；用事务包住且**不 Commit**，工程不落临时对象。PLC 块/类型/标签表可路由；HMI/硬件对象
   返回 `*_unsupported`，不猜目标。
6. **全局库不接线**：`TiaPortal.GlobalLibraries`（`.zal`/`.zap`、跨库 `UpdateLibrary`）是另一套
   对象，不在本次范围；`browse` 的 `library` 固定 `"project"`。

**为什么不是"让模型直接改 .ap17 里的库文件"**：项目库不是磁盘上的一组文件，它嵌在工程持久化里；
Openness 是唯一受支持的入口。把 `.ap17` 当文件改既没有格式契约，也会绕过 TIA 的一致性检查。

**验证**：`controller/build.ps1` 重编 + `--self-test`（20/20）；`npm run check`（119 项测试、
`matrix:check`、`skills:check` 全过）；真实 `PEI_SinoARP_SWT2.ap17` 副本上 browse 280 类型 /
424 版本 / 8 主副本，导出 `UDT_MotionPara@0.0.2`，编辑后作为主副本 `UDT_MotionPara_vTest` 发布并
清理；一个不一致 `GlobalDB` 主副本与一个 HMI 标签表分别返回 `library_master_copy_inconsistent` /
`library_master_copy_export_unsupported`。完整复盘见 `docs/PROJECT-LIBRARY.md` §8。

**副作用**：重建 exe 后哈希变化，V17 会弹 `Openness access`；非管理员选 Yes 只对当次会话有效，
要持久化得用管理员选 Yes to all（写 HKLM 白名单）。这一点已写进 README §0。

---

## D32. 导出清单与 overwrite：跳过不丢行、替换走临时文件（2026-11-11）

**背景**：0.2.5 验收里 `create_engineering_project` 的一次"无操作重试"（文件都在、0 写入）
把 `_manifest.json` 重写成 `"blocks": []`，并把它提交成基线；随后的 `overwrite=true` 修复尝试
又被 Openness 以 "file already exists" 拒绝全部 10 个对象，manifest 变成 `failureCount: 10`。
根因是 D23 #1/#3。

**改动**（`controller/Operations.cs`）：

1. `RunExportPlan` 对"文件已存在且 `overwrite=false`"的对象不再只计数后 `continue`：按导出
   同样的读回路径校验现有文件，并把这一行放进 `ExportRun.ManifestFiles`；`_manifest.json`
   改用它写。清单描述的是**树**，不是本次调用写出的文件；全跳过时保持 10 行 / `failureCount: 0`。
   `data.files` 仍只列本次真正写出的文件，跳过数在 `summary.skipped`。
2. `overwrite=true` 先导出到同目录 `<name>.<guid>.tmp.xml`，成功后 `File.Replace` 原子换入；
   TIA 拒绝或替换失败时删临时文件、保留原文件。旧实现把已存在路径直接交给 Openness，必然被拒。
3. 校验失败信息按 `skipped` 区分 "the existing file" / "the written file"；异常路径清理临时文件。

**未改**：全跳过仍抛 `export_failed`（消息 "Openness refused all N object(s)"）。工程上下文插件
靠 `written=0 && skipped>0 && refused=0` 识别这个状态，改错误帧条件要两边一起改，单独改会让
消费方的 `nothingWritten` 分支失效。陈旧文件 prune 也未做（见 D23 #3）。

**验证**：`dotnet build`（net48/x64）0 warning / 0 error；`--self-test` 全绿；
`npm run matrix:build` 已重生成。真机功能回归（fresh → 全跳过重跑 → overwrite 重跑）因本机
Openness 无法启动 TIA（`Connection to TiaPortal failed`）暂未执行，环境恢复后补测。

**回退**：`git checkout -- packages/dsh-tia-openness-v17-min`（本条与代码、重建的 exe 同一提交）。

## D33. refresh 就是会话对账：外部关掉 TIA 后清空记忆，且不阻碍下一次 open（2026-11-13）

**背景**：0.2.5 现场，两个工作区（`0.2.5\pilot` 与 `0.2.5\reference`）共用一个控制器。09:37 在
pilot 会话 `/tia-open` 打开的可见 TIA 实例，11:44:43 被使用者直接从 TIA 关掉；随后 reference 会话
`/tia-open` 报 `A project is already open ('pilot')`，`/tia-info`、`/tia-close` 报
`EngineeringObjectDisposedException: … 'Siemens.Engineering.Project'`；只有杀掉控制器进程才能恢复。
12:53（重启控制器、打开并再次关掉 reference 之后）pilot 会话的 `/tia-save` 又报同一异常。

**根因**：控制器把 `_project` 当长期句柄，只判断 `!= null`（`DescribeSession`/`EnsureProjectOpen`），
从不验证它是否已被 TIA 释放；`ResetPortal()` 只清 `_portal`、不清 `_project`；`ProjectInfo`/`Save`/
`Close` 先撞上 disposed，`Program.MapFailure` 统一映射成 `internal_error`，调用方无法据此恢复。
使用者关可见窗口是正常操作，必须由"refresh/状态读"来对账。

**决定**（`controller/OpennessHost.cs`、`Operations.cs`、`OperationsProject.cs`）：

1. **对账函数 `ReconcileSession()`**：`_project != null` 时做两次廉价读——`_portal.Projects.Count`
   （实例没了 / 实例里没有工程）与 `_project.IsModified`（句柄本身已 dispose）。失败即丢掉
   `_project` + `_adoptedProject`；**活着的 TIA 窗口保留**（使用者只关了工程时，下一次 open 复用窗口，
   而不是顺手把窗口也关掉）。无关的读失败不销毁会话。
2. **对账点是 refresh / 状态读**：`DescribeSession()` 与 `EnsureProjectOpen()` 先对账。
   `/tia-info`（TIA 控制条上的"刷新"）走 `ProjectInfo`，因此任意工作区的刷新都会清掉共享控制器的
   陈旧记忆；清空后返回 `project_not_open`（状态，不是 `internal_error`），控制台 `model.js` 本来
   就把 `tia-info + project_not_open` 折叠成 idle，Open 按钮恢复可用，无需改面板。
3. **open 自愈**：`OpenProject` 的 `project_already_open` 守卫先对账——即使没人点刷新，死句柄也不
   再挡路。`AdoptOpenProject`、`OpenProject` 的 dry-run 计划、`CreateProject`/取回（`EnsureNoProject`）、
   `CloseProject` 同样先对账。
4. **兜底**：`Invoke()` 把任何 Openness disposed（包括已被 `OpennessFailure` 包成 operation 专有 code
   的，靠它写进 details 的 `exceptionType` 识别）统一转成 `project_not_open` +
   `details.reason=project_closed_externally` / `recovered=true`，并调用 `ForgetDisposedSession()`
   清空记忆。以后任何操作撞到 disposed 都不会再出现不可恢复的 `internal_error`。
5. **相关缺陷一并修**：`ResetPortal()` 同时清 `_project`/`_adoptedProject`；`_adoptedProject` 在
   `open`/`create`/`retrieve`/`close` 之后复位（此前一旦 adopt 过，之后正常打开的工程在控制器退出时
   不会被关闭）。
6. **不自动 adopt**：refresh 只对账控制器自己持有的那个实例，不接管别的可见窗口里的工程；接管仍是
   显式的 `adopt_open_project`。

**未做**：没有新增公开操作或工具，没有自动重启控制器，也没有改 `readTiaSession` 的契约（它仍以
`ProjectInfo` 为准，只是不再被 disposed 卡住）；控制器进程仍是"每次请求串行、一个宿主一个"。

**验证**：`dotnet build`（net48/x64）0 warning / 0 error；`--self-test` **22 项全过**（新增
`disposed_session_is_classified`：包装前后的 disposed 都被识别，无关异常不误判）；`npm test`
**121 项全过**（新增 `/tia-info` 对"外部关闭"返回状态文案、不再渲染 `ProjectInfo FAILED.` 的断言）；
`@automation-suite/ui-tia-console` **23 项全过**（新增 refresh 清空旧工程、Open 恢复的折叠断言）；
`npm run matrix:build` 后 `matrix:check`、`skills:check` 通过。真机未复测：需要再走一次
"开可见窗口 → 直接关 TIA → 在另一个工作区点刷新 → 打开工程"，环境恢复后补。

**环境备注**：本机 `.NET Framework 4.8` 控制器进程在默认 `%TEMP%`
（`C:\Users\Ansel\AppData\Local\Temp`）下创建自检目录被拒（`UnauthorizedAccessException`，与本次
改动无关）。跑 `npm test` 前把 `TEMP`/`TMP` 指到工作区内目录即可复现全绿；不要为此改自检逻辑。

**回退**：`git checkout -- packages/dsh-tia-openness-v17-min packages/dsh-ui-tia-console`。


---

## D34. 导入前的本地预检 + 编译消息的可见性（2026-11-28）

**背景**：两次真实会话（`session-3faa591a`、`session-575ebcf8`）在改同一类块时丢掉导入：
`UId="7F"`（十六进制写进 Int32 属性）、`UId` 重复（含 `OpenCon` 端点，它与 `Access`/`Part`/`Wire`
共用一个 id 空间）、同一节点做两条线的源（"used multiple times at the cables"）。这些 TIA 都要等到
**事务已开**才报，并且报一条就整批回滚；而 `dry_run` 当时只校验文件级事实，还会把同一个文件报成
"validated"。同一批会话里另有一处：编译报 `0 error / 1 warning`，两次（`max_messages` 80 与 400）
都取不到那条 warning 的原文，最后只能在报告里写"告警文本未出现"。

**决定 1：`import_blocks` 增加写侧预检（`precheck`，默认开，`precheck=false` 可绕过）**。
规则只收"真实语料支持"的：UId 必须十进制 Int32；每个 `CompileUnit` 内 `Access`/`Part`/`Call`/
`Instance`/`Wire`/`OpenCon` 共用一个 id 空间且唯一；一个节点只能做一条 `Wire` 的源（扇出写在同一
条线的多个目标上）；`IdentCon`/`NameCon` 必须解析到已定义节点；`time_type`/`Card` 的
`TemplateValue` 形态。命中即 `xml_precheck_failed`，**不进 TIA**，报 file / CompileUnit / network /
UId 与改法。
**不做的**：指令的必需引脚、分支拓扑。这两类语料没有定论，判错会拦下合法导入——比不预检更糟。

**证据**：SWT2 + HF48e 真实导出 527 文件 / 7725 个 FlgNet 网络 / 244495 个 id，**零报告**；而
三处真实失败形态逐个命中（`test/19-lad-precheck.test.mjs` 12 项 + 真实导出注入冒烟）。预检通过时
在结果里回 `data.xmlPrecheck`，"dry run validated" 从此有实义。

**决定 2：编译诊断对模型必达**。控制器按源序切 `max_messages`，一条警告会落在几百条 Success 之后
被切掉，渲染又只印前 20 条。现在控制器**无条件收集** Warning/Error 并排在最前（只对 Success/Information
设上限 2000），payload 增加 `messagesByLevel`；渲染端先印全部问题（Error 先于 Warning）、再用剩余
额度印 Success、注明省略条数，并且在"报了问题却没收到文本"时**明说**，而不是让结果看起来干净。

**待验**：控制器那半只在自检与 TS 渲染测试下验过；真实编译路径由下一次 TIA 真机运行确认。
**回退**：`git revert 5e2e9d2 cf648c1`。

**真机验收（2026-11-29，三轮，环境 = `dsh-automation-suite-test` + HF48e 工程）**

跑法：启动测试环境 → Playwright 驱动 Web UI 新建会话发指令 → 读会话日志核对工具返回原文。三轮都通过 `session-6d83eae9` / `session-4ac422c4` / `session-49568770` 记录。

- 预检拦截（坏 UId）：`xml_precheck_failed`，四条坐标齐全（`temp\verify\171_bad.xml` · CompileUnit B · network 1 · `<Wire UId="7F">`），`nothing was sent` —— **通过**。
- 编译告警：`[Warning] Inputs or outputs are used that do not exist in the configured hardware.` 排在最前，`By level: Information 84, Success 8, Warning 1` —— **通过**。
- 预检成功路径：第一轮**没有**任何 `Pre-check:` 行 —— 缺陷：`xmlPrecheck` 只写进了 `data`，而模型只看得到 renderer 的返回（D23 的同一课）。已补 renderer，第三轮返回 `Pre-check: 30 FlgNet network(s) in 1 file(s) — 0 structural problem(s) (486 UIds)` —— 修后**通过**。
- 同批修正 `messageCount` 的语义：真机上一轮报 `messages: 211` 而实际只有 93 条叶子消息（211 是 TIA 消息树的全节点数）。现在 `messageCount` = 叶子数，新增 `messageNodes` = 全节点数。

**运维教训**：不要在工程处于打开状态时直接杀掉宿主进程——TIA 会留下 `System\~PEData.1` 锁，下一次 `open_project` 以 `EngineeringSecurityException: The operation has timed out` 失败并耗掉 ~500 s。正确顺序是先 `close_project`（`close_portal=true`）再停宿主；已遗留时删掉那一个字面锁文件即可恢复（实测 44 s 重新打开成功）。

---

## D35. 0.2.8 · 指令文档离线索引进包，版本只做 V17（2026-11-29）

**背景**：0.2.8 第 1 项要让 agent 按需求"先挑指令、再读文档、再写 XML"。F1 帮助在本机 TIA 安装目录
`Portal V17\Help\en-US\*.zip`（HTML 主题页，结构为 Description / Parameter 表 / Example）里找得到，但
依赖本机装了 TIA、且路径随安装变化，不能作为插件的可靠数据源。

**决定**：
1. 把帮助文档做**离线二次处理**（解包、去 HTML、按指令切分、生成索引），**挂载进插件包**，插件运行时不依赖
   TIA 安装目录。
2. **版本只做 V17**。帮助索引的版本与插件支持的 TIA 版本一一对应；V20 等帮助不纳入，换版本时另建同构索引。

**与仓库约定的冲突（须在发布前确认，本条不替用户定）**：`AGENTS.md` §1 的覆盖矩阵约定是"只引用目录标题与
短引用，不搬运手册正文"，手册著作权属 Siemens AG。把帮助正文打进可分发的 bundle，性质比覆盖矩阵更重。
用户已明确要求挂载进插件；本条记录这一选择，并把"正文能否随发行版分发"列为发布前的待决项。
若结论是不能分发正文，退路是：包内只放索引（名称、简述、适用 CPU、页内结构化字段的**我们自己的摘要**）与
增强层（D36），正文仍只从本机 Help 读。

**待验**：V17 帮助里指令名称与 V17 工程里实际可用的指令是否一致（以 D36 的实验室项目为准）。

## D36. 0.2.8 · 指令文档分两层：西门子原文（只读）+ 增强层（我们的 XML 用法）（2026-11-29）

**背景**：帮助页讲操作数和引脚的含义，**不讲 XML 怎么编码**（`Instruction Name/Version`、`Component`、
`TemplateValue`、连线 UId）。agent 写对 XML 仍然要靠模仿已有块。

**决定**：
1. 在**单独的指令实验室 TIA 项目**（D39）里，逐条放置常用指令，导出 XML，由 agent 分析每条指令的 XML 形态，
   把结论写进该指令的**增强层**：最小可用 XML 范例、必填引脚与默认值、常见错误形态、与相邻指令的组合方式。
2. 增强层与原文**分开存放**，原文不被改写；增强层标注来源（实验室项目的哪次导出、TIA 版本 V17）。
3. 增强层的每条结论要带"已在编译中验证"或"仅由导出分析得出"的标记，两者不混写。

**不做的**：不把增强层做成"从语料自动推断的规则"——语料里看不到的写法不推断。

## D37. 0.2.8 · 段落批注由 agent 自己写，工具只做约束与清理（2026-11-29）

**背景**：批注要判断"这一段为什么改、改成什么意图"，只有最懂程序逻辑的 agent 能写对。工具自动生成的批注
只会复述操作，没有业务意图。

**决定**：
1. **不做"导入即自动批注"的工具**。批注由 agent 在改动的时机与上下文合适时自己写。
2. 工具只提供两样东西：(a) 格式约束：批注带固定前缀（含时间与 `agent` 标记），便于识别；(b) 清理：按段、按块、
   全部列出并删除 dsh 批注，**用户保留的注释原样不动**。
3. 可选辅助：`import_blocks` 的结果里列出"本次改动了哪些段（按 CompileUnit ID 比对）"，作为 agent 补批注的
   提醒，**不替它写**。这一条是否做，待 0.2.8 开工时再确认。
4. 批注语言 follow 对话语言；用户明确指定其他语言时按指定语言（D38）。
5. 同一段多次修改**累积**：每次追加一条，不替换旧条（D39）。

**待验**：TIA 里批注写入哪个语言项（[VERIFICATION-PLAN.md](VERIFICATION-PLAN.md) 第 8 条未验证）；
`CompositionName="Comment"` 的元素结构须对照真实导出确认。

## D38. 0.2.8 · 批注语言：follow 对话语言，用户指定则按指定（2026-11-29）

- 默认与对话语言一致；用户在会话里指定语言（如"批注用英文"）时按用户指定生成，并沿用到该会话后续批注。
- 不在工具里写死语言。

## D39. 0.2.8 · 批注累积；L2 验证用单独 TIA 项目（2026-11-29）

**批注累积**：同一段多次修改，批注**往下累积**（每次追加，保留历史），不替换、不合并。

**L2 验证用单独项目**：指令的编译验证（D36 的"已编译验证"标记、以及 XML 范例的导入→编译闭环）
**只在单独的指令实验室 TIA 项目里做**，不碰用户工程，也不借用 [AGENTS.md](../../../AGENTS.md) §7 的统一源项目。
实验室项目由用户建立；验证用的临时块在实验室里建、用完即删，并把删除前的绝对路径留在对话里。

## D40. 0.2.8 · 指令索引：散文正文默认不进包（2026-11-29 起，待用户最终确认）

**背景**：D35 已定"帮助文档离线索引进包、只做 V17"。落地时正面撞上仓库自己的合规约定：
`AGENTS.md` §1 对覆盖矩阵写的是"只引用目录标题与短引用，不搬运手册正文"，手册著作权属 Siemens AG。
把 F1 的帮助正文整段打进一个可 `npm publish`、可随桌面安装器分发的 bundle，性质比覆盖矩阵更重。

**当前口径（安全一侧）**：

| 内容 | 是否随包 |
|---|---|
| `index.json`：名称、一句功能（来自 TOC 标题）、适用 CPU、语言、帮助包与主题路径 | ✅ |
| `pages/<id>.json`：参数表结构化字段（名称 / 声明 / 数据类型 / 存储区 / 说明） | ✅ |
| `Description` / `Example` 散文段 | ❌ 只在 `--with-prose` 时写到 `instructions/.prose/`，该目录进 `.gitignore`，**从不提交** |
| 我们自己写的中文摘要（将来） | ✅（属我们的文本） |

**为什么参数表算"事实"而散文不算**：参数表是"这个引脚叫什么、要什么类型"的机械事实，去掉手册的措辞后
就是字段；散文段是作者的表达，照搬即复制作品。这条界线也是测试 `35-instruction-index.test.mjs`
断言的：任何页面出现 `description` / `example` / `prose` 字段即失败。

**这不是最终决定**。用户在 #20 里明确要求"挂载进插件确保能访问"，所以整件事的取向是随包；但"正文能否
随发行版分发"需要用户给结论。三种可能：正文随包（则删掉 `.prose` 的 gitignore、测试改为允许）、
只随桌面安装器不进 npm、或维持现状。**改结论时改的是本节与那条测试，不是悄悄放宽构建器。**

**其它落地口径**（同一天定下，写在这里免得散落）：

1. 索引的 `id` 由指令名 slug 而来，符号命名的指令（`---| |---`、`>=1`、`&`、`/=`）先映射成
   `contact-no` / `or` / `and` / `assign-negated` 这类可读 id —— `topic-380918b9` 这种哈希 id 人读不懂，
   而检索工具的结果是要给人看的。同名的多条（LAD / FBD / 300-400 各一份）按帮助包加后缀消歧。
2. 帮助包按 `PACKAGES` 声明驱动，某包缺失时 `--build` **报错退出**而不是跳过：残缺的索引比没有索引更糟，
   模型会以为"这条指令不存在"。`--check` 完全离线，只校验已提交的产物与 manifest 计数一致。
3. 中文帮助目录（`Help/zh-CN`，115 个 zip）**不含任何 `Prog*` 指令包**，所以指令原文只有英文。README 已写明，
   不要做"看起来支持中文其实是英文"的假象。

---

## D41. 0.2.8 · legacy 指令：不学习、没有源 XML 不主动使用（2026-12-08）

用户决定：**面板里归为 legacy 的指令全部不学习**，且**在没有源 XML 的情况下不主动使用**它们。

**判据不是主观划分**，而是代码里已有的 `isLegacy()`（`src/instruction-tools.ts`）：
帮助页的 `tocPath` 面包屑里有任何一段以 `Legacy` 或 `SIMATIC Timers` 开头，即为 legacy。
另加面板自己的 `Legacy` 文件夹。按此规则，V17 Basic instructions 的 166 条里有 **41 条**是 legacy：

- 旧式定时器 10（`S_PULSE` `S_PEXT` `S_ODT` `S_ODTS` `S_OFFDT` 与 `--(SP/SE/SD/SS/SF)--`）
- 旧式计数器 6（`S_CU` `S_CD` `S_CUD` 与 `--(SC/CU/CD)--`）
- 移动 5（`FieldRead` `FieldWrite` `BLKMOV` `UBLKMOV` `FILL`）
- 转换 2（`SCALE` `UNSCALE`）
- Legacy 文件夹 9（`DRUM` `DCAT` `MCAT` `IMC` `SMC` `LEAD_LAG` `SEG` `BCDCPL` `BITSUM`）

**为什么这条要单独记**：其中 7 条（`BLKMOV`/`UBLKMOV`/`FILL`/`SCALE`/`UNSCALE`/`FieldRead`/`FieldWrite`）
**在 SWT2 语料里是有样本的**。也就是说"有样本"不等于"该学"。如果不写下来，下一轮很可能因为
"语料里有现成的 XML"就把它们补进去，与这条决定直接冲突。

**落地**：实验室占位块 `FB_BasicInstructions_LAD` 里这 32 个占位已删除；剩余待补 68 条
（全部是 live 指令）保留占位。渲染 legacy 指令时 `online`/`retired` 标记保持现状。

---

## D42. 0.2.8 · 实验室块改动的持久化：必须显式 `SaveProject`（2026-12-08）

`close_project({save: true})` 在本机**不写盘**。实测证据：块替换后 `.ap17` 的 mtime 不变
（停在改动前），重新打开仍是旧内容，而 `DeletePlcObjects` / `ImportBlocks` / `CompilePlc`
三步全部报成功、会话内导出也确实是新内容。

改为：**先显式调 `SaveProject`，校验 `.ap17` 的 mtime 已变，再 `CloseProject`，最后重开导出核对**。
`SaveProject` 之后 mtime 确实更新（实测从改动前跳到当时时间），重开导出也拿到新内容。

**不要**因为"会话内导出正确"就认为已落盘 —— 这是本轮真实误判过一次的地方：
连续三次"导入成功 + 编译通过 + 导出 112 个 network"，但工程文件一个字都没变。

---

## D43. 0.2.8 · 增强层的版本号与引脚名不可按分组类推（2026-12-08）

在补 68 条增强层的过程中反复撞到同一类错误：**同组指令的写法不统一，且没有规律可循**。

实例（全部来自实测导出物，不是推断）：

- **元素名**：`MOVE_BLK`→`MoveBlockI`、`UMOVE_BLK`→`MoveBlockU`（菜单的 `U` 前缀在元素名里是后缀）、
  `FILL_BLK`→`FillBlockI`、`ROUND`→`Round`、`MUX`→`Mux`、`MOD`→`Mod`、`SEL`→`SEL`、`?=`→`?=`（字面符号）。
- **版本号**：`SEL` 是 `1.4`（写 1.0 会被拒）；`MUX`/`ROUND` 完全不带 `Version`；
  `TON` 的语料样本是 `1.4` 但那是**故障安全变体**（带 `f_user_card`/`codedbool_type`），标准 `TON` 是 `1.0`。
- **引脚大小写**：`MoveBlockI` 是 `en/in/count/out`；`SCATTER`/`GATHER` 是 `en/IN/OUT`；
  `ReadFromArrayDB` 是 `en/db/index/Ret_Val/value`。
- **同族不同名**：`GATHER_BLK` 的计数引脚叫 `COUNT_OUT`，`SCATTER_BLK` 的叫 `count`；
  `SCALE_X` 的输入引脚叫 `value` 而不是 `in`；`OutRange` 是小写 `min/max` 而 `LIMIT` 是大写 `MN/MX`。
- **方向会翻转**：`value` 在 `ReadFromArrayDB` 是输出、在 `WriteToArrayDB` 是输入。
- **类型参数两种写法**：算术盒（`Add`/`Sub`/`Mul`/`Div`/`Mod`）用 `<AutomaticTyped Name="SrcType" />`，
  其余数学/转换盒用 `<TemplateValue Name="SrcType">`。

**结论**：缺样本时版本号是"未知"，**不是"默认值"**；引脚名必须逐条从导出物抄，
**不能从一个相似指令推**。增强层的 `verified` 三态（`compiled` / `export-only` / `unverified`）
就是对这条的兜底——没有样本时渲染明确警告"不要凭本文档写 XML"。
