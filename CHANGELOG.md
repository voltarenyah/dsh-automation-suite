# Changelog

本文件记录 **dsh-automation-suite 发行版**（distribution）的版本。它和
**插件版本**（`packages/*/package.json`）以及 **DSH 宿主版本**（0.2.1-rc.x）是三套独立的版本号。

格式参考 [Keep a Changelog](https://keepachangelog.com/)；日期为本地日期；版本从
GitHub Releases 与 git tag `v<version>` 对齐（发布流程见 [`docs/releases.md`](docs/releases.md)）。

## [0.2.8] - 2026-12-08

本版把 TIA 侧的覆盖面从「读改 PLC 程序」扩到**人机界面与用户自定义网页**：经典 HMI 有了整屏 XML
的导出/导入/属性编辑，S7-1500 的 AWP 用户页面有了生成与验收闭环；同时让模型能在写程序前先查指令文档，
并在改动处留下可清理的批注。

### Added

- **经典 HMI 的第八个工具 `hmi_edit_property`（L2-a 属性算子）**：纯本地、不需要控制器，按
  几何/派生属性算子写 XML。真机结果（2026-11-30，同一工程副本）：`Bouton_1` 的 `Top`/`Left`
  改成 120/40 导入后按原值读回，`compareReadBack` 0 处意外差异（14/14 步）；只写
  `Ligne_2.EndTop=380` 时 `Height` 由算子补成 126，只写 `FormatPattern=????` 时 `FieldLength`
  补成 4，两组都被 TIA 接受、编译 0 错误（16/16 步），面板实例 9/9 守恒。
- **AWP 用户页面（`/web` 行，5 个工具，D45/D46）**：`web_page_check` / `web_tags_precheck` /
  `web_page_generate` / `web_server_config_check` / `web_page_live_check`。这一行
  **不持控制器**（`inject: ['tools']`），在没有 TIA Portal 的会话里也能生成与校验页面；
  2026-12-01 真机跑通全链路：页面 HTML → 生成 Web DB + 片段 DB → 下载 → 取回真值
  （`:="ReadProgramAlarm_DB".OperateMode:` 渲染为 `3`）。**不生成 Web DB、不下载、不配用户管理**
  ——那三件 Openness V17 没有接口，由操作员在 TIA 里做，分工见该包 `docs/AWP-WORKFLOW.md`。
- **`templates/awp-site/`**：一套可直接进 TIA 的示例站点（`build.mjs` + 四页，每页约 9 KB），
  渲染器在 `src/web/template.ts`，与 `web_page_generate` 的 `layout` 参数共用。
- **指令文档随包（D35/D40）**：TIA V17 `Help/en-US` 离线索引 1466 主题 / 1235 指令 / 848 条带参数表；
  散文正文**不随包**（`instructions:check` 会拦住任何把正文写进页面的改动）。
- **`instruction_search` / `instruction_doc`**：按名称、XML 元素名或**功能描述**查索引，再取参数表
  与我们自己写的 XML 用法；别名表 83 组，`unconfirmed` 已清零。
- **指令增强层 68 条，全部 `verified: compiled`**：SWT2 语料 29 个块（70 种 `<Part>` 全覆盖）、
  用户手写 `LGF_Demo/FB_BasicInstructions_Gap`（5 条缺口）与 `FB_BasicInstructions_LAD`（17 条 Move 组）；
  每条都对应一次 TIA 导入 + 编译（零错误零警告）。
- **网络段批注（D37）**：固定 `[dsh …]` 前缀约定 + `network_comments`（`list` / `remove`，
  `dry_run` 默认 true，只删 dsh 批注）。清理工具按段 / 块 / 全部三个粒度。
- **`project_commit` 支持 `scope: 'hmi' | 'hardware'`**：三类产物各自成提交（默认仍是 `'source'`），
  HMI/硬件重新导出不会和义务上的程序改动混在一个提交里；两类产物提交不带 `Tia-*` trailer、
  不进版本库，`plan` 列出真实文件而不是 git 折叠的目录行。
- **`create_engineering_project` 的忽略规则增加 `hardware/*.log`**：`hardware/` 里只有
  `globalHardware.aml` 是硬件组态的可读快照，日志随每次导出变化；已有工作区只追加、不改写。

### Changed

- **`start-env.ps1` 每次启动同步 profile 的政策层**（`scripts/sync-profile-patch.mjs`）：此前只在
  首次创建 profile 时拷贝 `cordis.patch.yml`，之后写进蓝图的每一行与每一段 persona 都留在仓库里、
  **从未真正生效**（`leader-tia-web` 行与 HMI/auditor 政策文本都中过这一枪）。现在逐块比对：
  蓝图的 `- insert:` 块整块优先、应用自己写回的 `- id:` 行保留、只由应用写入的行保留，行尾随活文件，
  已经一致的 profile 不重写。
- **工具面扩到 42 个（`/tools`）+ 8 个（`/hmi`）+ 5 个（`/web`）+ 7 个 `/tia-…` 斜线指令**；
  控制器白名单 48 个操作（含 7 个 HMI 操作与 1 个 AWP 生成操作，后者故意不注册模型工具）。
- **`skills/tia-openness/SKILL.md` 同步到实际工具面**：工具数与 HMI/AWP 指引按代码重写。

### Fixed

- **知识图谱的风险提示被更正**：0.2.8 的批注约定原文警告「图谱会把网络 `Comment` 当业务意图读」，
  实测不成立——引擎只取 `CompositionName="Title"`（三处调用点），全仓 `[dsh` 在 `engine/**/*.cs`
  零命中。没有代码要改，结论记进该包 `decisions.md` 的 **LAD-09**，约定文档的「不要写工艺意图」
  限制随之撤销。

### Verification

- 全仓 `pnpm -r build` / `pnpm -r typecheck` / `pnpm -r test`（`DOTNET_ROOT=%USERPROFILE%\.dotnet10`）
  全部 exit 0：**1112 通过 / 1 跳过**。分项：TIA Openness 441（440 / 1 skip）、engineering-context 133、
  engineering-graph 136、engineering-version-control 62、`dsh-tool-git` 51、ui-changes 48、
  ui-plc-source 47、pdf-drawing 38、ui-project-dashboard 35、ui-prompt-guide 25、plcsim-advanced 24、
  ui-tia-console 23、tia-todo-bridge 18、ui-versions 15、ui-hardware 9、engineering-knowledge 8。
- `matrix:check`（391 条能力条目）、`skills:check`、`instructions:check`（1466 主题 / 1235 指令）全部 current。
- 真机验收见 `docs/acceptance/2026-12-01-awp-real-machine.md`（AWP 全链路）与该包
  `docs/HMI-L2-PRECONDITIONS.md` §6.1–§6.2（HMI 往返与属性算子）。

### Known limitations

- **端到端「无参照写程序」验收未达成**：issue #26 的三个任务没有完整执行过（会话日志里零命中），
  0.2.8 只能声称「68 条增强层逐条编译验证过、检索工具能按描述选到正确指令」。
  残留跟踪见 issue #33。
- **剩余 68 条指令没有 XML 用法**（41 条 legacy 决定不学）：数学 14、程序控制 12、比较 VARIANT 11、
  字逻辑 7、移动 6、位逻辑 6、IEC 定时器 5、移位 4、转换 3。实验室块里已有占位 network，
  需操作员在 TIA 里逐条调用后导出。
- **`ListPlcObjects` / `ExportBlocks` 看不到系统块组**：agent 无法自己确认刚生成的 Web DB 是否存在，
  只能靠 `web_page_live_check` 从 PLC 侧反证。
- **AWP 的相关文件（外置 CSS/JS）与 64 KB 片段切分未在真机验证**；`WebserverEntryPage` 设为 AWP
  需要额外授权且要求 CPU 在 RUN。
- **安装器仍未签名**，SmartScreen 可能提示「未知发布者」；F-CPU 的下载与仿真仍需在 TIA Portal UI 完成。

## [0.2.7] - 2026-11-29

本版是插件 scope 统一（D39）后的第一个发行版：版本历史拆成独立的第③层插件，知识图谱按接线读 LAD，
编译的问题不再被成功消息淹没，新增工程知识库（`kb/`）工具；桌面壳接管最后一处页内品牌。

### Added

- **`@automation-suite/version-control`（新插件，10 个工具，54 项单测）**：版本/提交/差异从
  `engineering-context` 移到独立的第③层包，按权限拆成 `/record`（4 个写工具）、`/read`（5 个只读）、
  `/diff`（1 个）。宿主行不注册模型工具，只提供 `versionControl` 服务；`create_engineering_project`
  的基线提交改由 `planBaseline` / `recordBaseline` 完成，插件缺席时导入仍成功（fail-soft）。
  `project_commit` 改为从磁盘解析设备，**TIA 关闭也能提交**（D41、D42）。
- **`@automation-suite/engineering-knowledge`（新插件，8 项单测）**：`kb_recall` / `kb_read` 挂给
  leader + expert，`kb_propose` / `kb_set_status` / `kb_reindex` 只给 leader；`scripts/kb.mjs`
  （22 项测试）校验 front matter、设备锚点、标签、替代链与文件名，并重建 `kb/INDEX.md` 与
  `.dsh/kb/index.json`。
- **知识图谱的 LAD 接线视图**：`knowledge_network(view='ladder')` 从拓扑生成梯形图文本（AND/OR
  路径、每个线圈一行、Box/Call 的引脚/实例/使能条件）；`knowledge_call_sites` 一次回答“谁调用这个块”
  （含网络与实例 DB，0 行也给出解释）；`knowledge_variable_usage` 增加扫描顺序（本扫描 / 上一扫描 /
  谁写入）。旧库没有 `ladderViewVersion` 时明确标 `STALE` 并要求重新 ingest。
- **编译问题可见**：`compile_plc` 先列全部 error/warning（带 `messagesByLevel` 计数），只截断
  Success/Information 尾部，并在“编译器报了问题但没有消息文本”时明说，而不是看起来干净。
- **导入前本地检查**：`import_blocks` 在交给 TIA 前检查 Simatic ML（UId 十进制、共享 id 空间、
  每个节点单源、引用可解析、定时器模板值），失败为 `xml_precheck_failed` 且不碰 TIA；干净的
  dry run 带 `xmlPrecheck`，`validated` 不再是文件级空话。
- **桌面壳接管首页品牌**：hero 标题、徽标与 128 px 品牌图由 `BrandScript.js` 在 document-created
  注入（与标题栏同一条通道），不再包装 DSH 私有的 `locale.translate`；Web profile 因此不再改首页。

### Changed

- **全部插件迁到 `@automation-suite/*`（D39，破坏性）**：`@voltarenyah/*` 与裸名 `dsh-*` 全部改为
  `@automation-suite/<域名>`（`dsh-tool-git` 是例外，保留 `dsh-` 以对照上游 fork）。四处语义变化：
  `dsh-tia-openness-v17-min` → `tia-openness-v17`（去掉 `-min`）、`dsh-drawing` → `pdf-drawing`、
  `dsh-ui-project-dashboard` 的 Loader id `project-dashboard` → `ui-project-dashboard`、skill provider
  `tia-openness-v17-min` → `tia-openness-v17`。`package.json` 的 `name` 与 `cordis.patch.yml` 的
  `insert[].name` 同步修改，蓝图的 `dependencies` / `dsh.profile.bundles` 与 preset 行一并更新；
  15 个可发布包补 `publishConfig.access = "public"`。
- **已物化的 profile 必须重建**：`~/.dsh/profiles/dsh-automation-suite` 与
  `%USERPROFILE%\dsh-automation-suite-home` 里仍是旧包名依赖，`start-env.ps1 -Reset`（或
  `cmd /c rmdir /s /q` 后重建）才会加载新包；桌面安装器会替换固定 profile。按 Loader id 落的设置/状态
  （如 project-dashboard 的 tags owner）会随 id 变化重新开始。
- **`@automation-suite/ui-brandmark` 下线（D40）**：原实现要包装客户端的 `locale.translate`
  （非文档 API）才生效，DSH 一改名就静默失效，而它只交付 3 个视觉元素。现在由桌面壳
  `desktop/DshSuite.Shell/BrandScript.js` 在 document-created 时注入（纯 DOM）。**Web 版 profile
  因此不再有首页品牌**；本地可发布包先减到 14，再由 `version-control` 与 `engineering-knowledge`
  补到 16。
- **测试环境与桌面发布版的 DSH_HOME 彻底分开**：`scripts/start-env.ps1` 的默认 home 从
  `%USERPROFILE%\dsh-automation-suite-home` 改为
  `%USERPROFILE%\Documents\dsh-automation-suite-test`，并拒绝把 `-DshHome` 指到安装器
  `install.json` 记录的发布版 home + profile。起因是 2026-11-25 的真机验收用同一个 home 重写了桌面
  0.2.6 的 profile（发布包被换成仓库 `link:` 安装，图谱引擎变成 framework-dependent 的 net10 开发版），
  用户侧 `knowledge_ingest` 因此报 `engine_exited`。脚本现在还会在存在 `%USERPROFILE%\.dotnet10`
  时给 dsh 设 `DOTNET_ROOT`，让开发版引擎在只有 .NET 8 的 apphost 上也能启动（发布版引擎是
  self-contained，不受影响）。同一个改动里 `-Reset` 从“递归删除 profile”改为“改名归档为
  `<profile>.reset-<时间戳>`”：旧设置可恢复，脚本正文也不再含递归删除。
- **preset 工具面**：leader 9 / auditor 19 / expert 6。leader 不再持有三个版本写工具
  （reindex / annotate / doc index），写面按 D30 归 auditor；`version-control` 宿主行保持启用，只提供
  `versionControl` 服务。
- **发布就绪整理**：16 个包全部带 `repository` / `homepage` / `bugs` 与 MIT `LICENSE`；补上
  `ui-hardware` 缺失的 README；`files` 排除 `**/*.pdb`、`controller/bin/*.inuse-*`、
  `engine/bin/fixtures`，并删掉控制器遗留的 `.inuse-34948`；`clean:build` 后重建清掉了 tool-git
  里陈旧的 `lib/runner-*.mjs` 共享块。
- **npm 权限已就绪，发布尚未执行**：本机 `yuanheng` 现为 `automation-suite` 组织的 owner
  （`npm org ls automation-suite` → `{"yuanheng":"owner"}`），包名在 registry 上仍全部空闲；
  `npm publish --dry-run` 对 `ui-versions` 与 `tia-openness-v17` 均通过（public access）。
  **发布必须从 `scripts/build-distribution.mjs` 的 release 产物走**——graph 包的 `engine/bin`
  在工作树里是 framework-dependent 开发构建（含多 RID SQLite 原生库，解包 33 MB），发布物必须是
  self-contained 单文件。流程见 [`docs/releases.md`](docs/releases.md) §7。

### Fixed

- **LAD 投影不再丢接线信息**：Box 实例的数组下标（`S_IEC_Timer[0]` 与 `[1]` 不再压成同一个）、
  串联链中间的线圈（原来一行都不渲染）、Box 的操作数与方向（`[Move Src -> Dst]`）、调用名取自
  实例 DB、边沿指令保留内存位、参考图的符号节点保留数组下标。
- **rung view 可达且说明正确**：expert persona 不再声称 LAD 接线缺失，leader persona 点明该用
  ladder 视图的场景，记号图例随包发布，默认 logic 回复会提示存在另一视图。
- **实机验收发现的三处“数据对但模型看不到”**：导入预检只在 `data` 里、旧 rung 视图没有 STALE
  标记、`knowledge_call_sites` 不在主 agent 的 `inspect` 面上；`messageCount` 也不再按消息树节点
  计数（`messageNodes` 保留树大小）。
- **导入后 Versions 面板没有基线**：store 的 replay 分支现在会刷新 `versions-view.json`。

### Verification

- 全仓 `pnpm -r build`、`pnpm -r typecheck`、`pnpm -r test`（`DOTNET_ROOT=%USERPROFILE%\.dotnet10`）
  全部 exit 0：TIA Openness 137（136 通过 / 1 跳过）、engineering-context 133、
  engineering-graph 136、version-control 54、engineering-knowledge 8、drawing 38、
  plcsim-advanced 24、ui-changes 48、ui-plc-source 47、ui-project-dashboard 35、ui-prompt-guide 25、
  ui-tia-console 23、ui-versions 15、ui-hardware 9、tia-todo-bridge 18、`dsh-tool-git` 51。
- `build-app-layer --version 0.2.7`：16 个 tarball、17 个依赖，app layer 141.2 MiB
  （node_modules 106.2 MiB），离线 `--dump-config` 2399 行 / 48 个 `# ==` 行，
  doctor 12 ok / 1 warn / 0 fail（唯一 warn 是临时验证 home 没有模型凭据；
  `testedDshVersion` 已更正为 0.2.2-rc.3），图谱引擎 self-test OK。
- `build-shell.ps1 -Version 0.2.7 -SmokeTest`：`{"ok": true, "navigation": "completed"}`（15.8 s）。
- 安装器：`build-installer.ps1 -Version 0.2.7` 成功（约 112 MiB）；从 `C:\temp` 的字节一致副本
  静默安装 exit 0，固定 profile / `install.json` / `current.txt`（`0.2.7`）写入、pnpm 元数据已归一化；
  安装后的壳 `--smoke-test` 为 `ok=true navigation=completed`（14.8 s），doctor 13 ok / 0 warn / 0 fail。
- 2026-11-29 三轮实机验收（Web UI）：坏 UId → `xml_precheck_failed` 并给出文件/网络/UId 且未发送；
  编译把 warning 列在最前（`By level: Information 84, Success 8, Warning 1`）；干净 dry run 打印
  `Pre-check:` 行；171[6] 的 ladder 视图带 Boxes 段与实例/引脚；`knowledge_call_sites` 由主 agent
  直接回答。

## [0.2.6] - 2026-11-23

本版没有新的用户功能：修掉在 DSH 0.2.2 宿主上一直红的测试门禁，补齐交接（handoff）
的发布级追溯，并把含本机绝对路径的源索引移出版本控制。插件运行期行为不变（交接导入的
下一步提示与新建工作区的 `.gitignore` 除外）。

### Fixed

- **`dsh-tool-git` 的 35 项测试在 DSH 0.2.2 上必然失败**（开发门禁，不是用户可见故障）：
  DSH 从 0.2.2 起把 `ctx.tools.execute()` 改成「批次 + 作用域内必须已装载 executor」，
  测试脚手架仍按 0.2.1 的单调用 API 调用，且组装上下文时没有装载
  `@deepseek-ai/dsh-tool-executor-native`，因此全部报
  `ToolExecutorUnavailableError`。现在测试按真实组合装载 native executor，并通过批次 API
  调用；`src/dsh-runtime.d.ts` 按 0.2.2-rc.3 的真实签名重写。**生产插件代码未改**。
- **多个包的测试并行跑时会互相删掉共享运行时缓存**：`dsh-tool-git` 与
  `dsh-tia-openness-v17-min` 各自从 `app.asar` 抽取 `<DSH_HOME>/plugin-runtime`，但 root
  集合不同（后者需要 `dsh-skill`，前者需要 `dsh-tool-executor-native`）。任一方发现缓存
  "不完整"都会删掉整棵树重建，于是并发跑 `pnpm -r test` 时会出现 `ENOTEMPTY`、以及刚被
  对方抽出的包消失。现在**同版本的补齐是增量的**：不删除已有缓存，只补缺的包并写入并集
  清单；只有宿主版本变化才整树重建。已存在的文件按大小跳过，避免在读者眼皮下截断重写。

### Changed

- **`source/_dsh-engineering-context.json` 不再入库**：它是本机提示（记录 `savedAs`、
  取回归档、设备目录等绝对路径），且 `handoff_import` 每次都会重写它；提交它等于把本机
  路径写进历史，并让每次导入都留下未提交改动。新建工作区的
  `create_engineering_project` 会追加忽略规则
  `source/_dsh-engineering-context.json`；**已经物化过的旧工作区需要一次性
  `git rm --cached source/_dsh-engineering-context.json`** 才能停止跟踪（忽略规则不会
  自动把已跟踪文件移出索引）。读者仍然把它当提示：缺失时按 `source/<device>/_evidence.json`
  与目录结构回退。
- **交接提交必须带 `Reference:` 追溯**：`handoff_import` 的下一步提示现在明确要求
  `project_commit(reference: "handoff:<id>")`；`leader` / `auditor` 的 preset 政策同步要求
  这样做。`handoff/` 及其 `handoff.json` 仍然 gitignore（交付物 + 本机记录），因此提交里的
  `Reference: handoff:<id>` 是历史与交接包之间唯一持久的链接。
- `packages/dsh-engineering-context/docs/PATH-RULES.md` §6 的 git 边界表与忽略清单同步了
  上述索引规则。

### Verification

- 全仓 `pnpm -r build`、`pnpm -r typecheck`、`pnpm -r test`（`DOTNET_ROOT=%USERPROFILE%\.dotnet10`）
  全部 exit 0；`dsh-tool-git` 51/51、engineering-context 168、engineering-graph 128、
  TIA Openness 120 通过 / 1 跳过。
- 图谱引擎对真实回导后的源树（931 文件）实测：`--self-test` 的 Ingest 路径
  `filesFound=931 filesImported=931 nodes=88918 edges=223190`。之前那次
  `knowledge_ingest` 失败是本机缺 .NET 10 运行时，不是本次回归；重建图谱需要设置
  `DOTNET_ROOT=%USERPROFILE%\.dotnet10`。

## [0.2.5] - 2026-11-11

修复桌面安装包「Plugins 页无法安装插件」，并更新 PLCSIM 与 TIA 插件；安装流程不变（仍为
per-user setup），但 profile 现在随安装包保留自带的 tarball 与 lockfile。

### Fixed

- **桌面版无法从 Plugins 页安装任何插件**（0.2.0–0.2.5）：两个独立阻塞。(1) app layer 在
  staging 目录里物化后把 pnpm 的 `node_modules/.modules.yaml`（`storeDir` / `virtualStoreDir`
  指向构建机路径）原样复制出去，pnpm 在解析依赖前就报 `ERR_PNPM_UNEXPECTED_VIRTUAL_STORE`
  （换用户名时是 `ERR_PNPM_UNEXPECTED_STORE`）。(2) build 又删掉 `tarballs/` 与 `pnpm-lock.yaml`，
  把 15 个私有插件改写成裸版本号 —— 它们不在任何 registry 上，`pnpm add` 重新解析直接
  `ERR_PNPM_FETCH_404`。现在 app layer 保留 `tarballs/`、`pnpm-lock.yaml` 与 `file:` 规格；安装器
  复制后用 `scripts/normalize-profile-pnpm.mjs` 按本机 pnpm 实际使用的 store 重写
  `.modules.yaml` 与 workspace state（写后校验，失败回滚），Inno 脚本一并携带该脚本；doctor 新增
  插件安装检查，元数据与本机不符时 **fail** 而不是 warn。
- **只在安全程序里改动时无法进入同步闸门**：PLC checksum 只覆盖编译后的标准程序，仅改 F 程序时
  `project_sync` 的 checksum 快路径回 `unchanged`，`project_commit` 报 "Nothing to commit"。现在
  `project_sync` 接受 `force`（传给控制器 `force_scan`，跳过快路径）；快路径被跳过时结果会明确
  标注，`project_status` 用 `checksum-matches` 与 "Safety program: NOT compared" 取代误导性的
  `in-sync`。
- **导出清单丢失被跳过对象**：一次全部跳过的导出不再把 `_manifest.json` 写成空块表，被跳过的
  对象保留原有行并按盘上文件核对；`overwrite=true` 改为写同目录临时文件后 `File.Replace`，
  Openness 拒绝覆盖时原文件保持不变，而不是被替换成失败记录。
- **新会话创建失败（`agent-preset/invalid`）**：DSH `0.2.2-rc.1` 起
  `@deepseek-ai/dsh-tool-subagent-control` 只剩默认导出（`list_agents` 并回默认导出），
  `preset-leader` 里按 0.2.1 写的 `tool-subagent-list-agents`
  （`…/dsh-tool-subagent-control/list-agents`）行导致整个 preset 校验失败，
  点「New Session」报 `agent-preset/invalid: … never started`。已删除该行，
  并把 `tool-subagent` 的 `modelSelectionSettings: true` 换成 0.2.2 的
  `modelSelection: true` + `modelDiscovery: true`。

### Added

- **PLCSIM Advanced 快照按工作区保存**：快照根目录由会话工作区推导
  （`<workspace>/.dsh/simulation/`），并以 `snapshot_root` 随每次请求传给控制器；
  `snapshotRoot` 留空即按工作区，显式赋值仍固定共享目录。`simulation_instance(action="snapshots")`
  与 `simulation_status` 列出工作区快照和 Runtime Manager 里仍活着的实例；存在快照时 `create`
  以 `snapshots_available` 拒绝，除非 `confirm_new=true`，让用户先选「resume 旧快照还是新建」。
  工具说明明确证书规则：新虚拟设备（新 MAC）首次连接需在 TIA Portal UI 点一次 Connect，
  resume/restore 沿用原身份则跳过。结果始终带 `Key facts:` 行（name/state/cpuType/ip/snapshots）。
- **F-CPU 仿真型号**：`cpu_type` 增加 `1511F`…`1518F`，`cpu_model` 接受订货号/型号名
  （A = 标准，F = 故障安全）；`unspecified` 仍可用。PLCSIM Advanced V7 不能把 F 工程数据下到
  标准 CPU 实例（手册 §7.4），V17 Openness 对 F 激活 PLC 一律 `download_unavailable`，因此这一步
  必须由用户在 TIA Portal UI 完成。
- **TIA 接口族多成员路线（D36）**：新增 `docs/tia-version-members.md`，冻结 V17/V18 的共存与替换
  路线：一族多包、插件页 bundle 开关激活、同一时刻只激活一个、切换后重启客户端。本版无代码变化。

### Changed

- 站点统一使用桌面壳的品牌图标作为 favicon 与页头 mark；安装页增加 Releases 下载指引；Git CLI 行
  链接到 Git for Windows 官方下载页；首页文案改为 "Free, Open source, customizable by yourself."。
- 仓库忽略 `.scratch/` 与仓库内的 `.pnpm-store/` 等机器本地产物。

### Verified

- `build-app-layer --version 0.2.5`：15 个 tarball（33.8 MiB）、16 个依赖、离线 `--dump-config`
  2205 行 / 47 个插件行、doctor 11 ok / 2 warn / 0 fail、图谱引擎 self-test OK。
- 壳 `build-shell.ps1 -SmokeTest` 与安装后的 `DshSuite.Shell.exe --smoke-test`：
  `{"ok": true, "navigation": "completed"}`。
- 0.2.5 静默安装（隔离目录与 DSH_HOME）：exit 0，`install.json` / `current.txt` / profile 物化，
  `normalize` 重写 virtual store，doctor 11 ok / 2 warn / 0 fail；0.2.4 → 0.2.5 升级：备份旧
  profile、三方合并、doctor 通过。
- 安装后的 profile 里 `dsh plugin add` 连续两次成功，自带 `file:` 依赖未丢，`--dump-config`
  仍能组合（2207 行 / 48 行，含新增插件）；`scripts/test-plugin-add.mjs` 13 项全通过。

## [0.2.4] - 2026-11-10

桌面壳交互修正与问题反馈入口；插件与 profile 与 0.2.3 相同，安装流程不变。

### Added

- **`Application → 报告问题…`（Report Issues…）**：桌面壳标题栏菜单新增一项，用默认浏览器打开
  <https://github.com/voltarenyah/dsh-automation-suite/issues>，方便用户提交 bug；托盘菜单同时
  增加 `Report issues`。点击会写一条壳日志（`opening the issue tracker: <url>`），取消不了浏览器
  启动时弹框给出可复制地址。

### Fixed

- **桌面壳最大化后任务栏点不动**：无边框窗口（`WS_POPUP` 家族）最大化时按整个显示器取尺寸，
  窗口盖住任务栏，外壳的全屏启发式再把任务栏降级为非置顶，于是任务栏"看得见、点不动"。
  壳现在接管 `WM_GETMINMAXINFO`，把最大化矩形钉到工作区（含副屏换算）；实测最大化后点时钟
  弹快捷设置、点开始弹搜索、任务栏图标可切换应用。

## [0.2.3] - 2026-11-08

首页品牌、中文界面与桌面交互修正；插件与 profile 有更新，安装流程不变。

### Added

- **首页 hero 品牌**（`dsh-ui-brandmark`）：标题改为 `dsh-automation-suite`，徽标改为 `TIA-V17`，
  左侧图标改为桌面壳的 app 图标（`desktop/DshSuite.Shell/app.ico` 的 128 px PNG，构建期内联为
  data URL）。文案只覆盖 `conversation` 命名空间的 `hero.headline` / `hero.preview`，其余翻译
  原样落回字典；图标占用单座 `conversation.hero.brand.mark`，替换默认的鱼形 fallback。
- **侧栏插件中文名**：`Prompt Guide` → 提示词引导，`Project Dashboard` → 项目看板；提示词引导页
  的标题、`<h1>`、元信息与「从侧栏打开」的提示随语言切换。
- **右侧栏起始页的独立图标**：PLC 块 / 版本 / 变更 / 硬件组态 / 图纸 各有自己的 36-viewBox 图标，
  不再共用起始页的通用方块。

### Changed

- **目录选择器固定为应用内浏览**：profile 关闭上游 `directory-picker`（auto），改为显式挂
  `dsh-host-directory-picker-browse` + `dsh-client-ui-directory-picker-browse`。本地回环与
  远端/SSH 都弹应用内「选择工作区目录」，不再弹 Windows 系统文件夹对话框；安装器与 `start-env`
  共用同一份 profile patch。

### Fixed

- 中文环境下侧栏两个插件入口仍显示英文。
- 本地桌面/开发环境添加工作区时弹系统文件夹对话框（改为应用内 Miller 列对话框）。

### Verified

- `pnpm -r test`（16 个包全绿）、`pnpm -r build`、`pnpm -r typecheck`。
- `build-app-layer.mjs --version 0.2.3`：离线 `--dump-config` + doctor。
- 0.2.3 静默安装 + 固定 profile + doctor + 壳 `--smoke-test`。
- 浏览器实测（zh-CN）：首页品牌、侧栏中文、应用内目录选择、五个 tab 图标。

## [0.2.2] - 2026-11-08

标题栏与窗口外观版本；插件/profile 内容与安装流程不变。

### Added

- 桌面壳改为与 DeepSeek Harness 桌面版一致的无边框标题栏：40 px 标题条与侧边栏同色，
  左侧侧边栏开关 + `Application` / `Edit` 菜单，右侧最小化/最大化/关闭；颜色全部使用
  DSH 主题 token，浅/深色自动跟随。
- 标题条拖动、双击最大化/还原、右键系统菜单由 WebView2 非客户区拖动支持完成；
  `Application` 提供关于/打开日志/运行诊断/退出，`Edit` 提供撤销/重做/剪切/复制/粘贴/全选
  （粘贴经 WebMessage 读取宿主剪贴板，保留撤销栈）。
- 启动期改为覆盖客户区的加载层；移除原来的 30 px 状态行与 `Ready`。
- 初始窗口改为工作区的 90% 并居中（高 DPI 下旧的 1440×900 物理像素只有约 740 CSS px，
  DSH 布局会自动收起侧边栏）。

### Fixed

- **浅色/深色标题条上方的黑边**：`WM_NCCALCSIZE` 让客户区铺满整个窗口，不再保留系统
  8 px 尺寸边框；`DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE` 关闭 DWM 1 px 边框；主题判断
  以应用自己的 `data-ds-dark-theme` 为准，不再用系统深色兜底。
- 客户区铺满后左/右/下边缘缩放改由 `TitleBarScript.js` 命中后调用系统缩放循环；
  最大化时客户区固定为监视器工作区。

### Verified

- `pnpm -r test`（设置 `DOTNET_ROOT` 到 `.dotnet10` 后）、`pnpm -r build`、`pnpm -r typecheck`。
- 0.2.2 静默安装 + 固定 profile + 壳 `--smoke-test`。
- 手工验收：拖动/双击/缩放、窗口按钮、Application/Edit 菜单、复制/粘贴、关闭到托盘、
  Exit 清理 DSH 子进程、浅/深色主题。

### Known limitations

- 窗口按钮为网页自绘，Windows 11 的贴靠布局浮出（悬停最大化按钮）不会出现；
  顶部 40 px 为拖动区，缩放从左/右/下边缘发起。

## [0.2.1] - 2026-11-08

0.2.0 的 DPI 与图标热修复，不改变 profile/插件内容与安装流程。

### Fixed

- 壳显式调用 `Application.SetHighDpiMode(HighDpiMode.PerMonitorV2)`；此前
  csproj 的 `ApplicationHighDpiMode` 未生成实际调用，导致 Windows 位图缩放、
  WebView2 界面模糊。进程 DPI awareness 已验证为 `2`（per-monitor）。
- 新增 `desktop/DshSuite.Shell/app.ico`（16–256 多尺寸），并用于 exe、窗口、
  托盘、安装器、桌面快捷方式与卸载项。

### Verified

- 0.2.1 静默安装 + 固定 profile + 壳 smoke 通过；图标可从 exe 与 setup 提取；
  本机视觉确认 DPI/图标正常。

## [0.2.0] - 2026-11-08

首个桌面安装包版本。

### Added

- **桌面打包前置件**（2026-11-07）：`build-app-layer.mjs`（真实 `node_modules` 物化 +
  离线 `--dump-config`/doctor 验收）、doctor JSON 契约（`schemaVersion: 1`）、
  固定 profile 三方合并 `merge-profile.mjs`、DSH 直接启动/清理探针 `probe-dsh-web.mjs`、
  安装器 runtime bootstrap 探针 `probe-dsh-runtime.ps1`。见 `desktop/README.md`。
- **Phase 1 WebView2 壳**（`desktop/DshSuite.Shell`）：独立窗口、托盘、单实例、日志、
  `--smoke-test` 隐藏导航；Job Object 持有 DSH 进程树，退出无残留。尚未打包安装器。
- **Phase 2 安装器**：Inno 安装器稳定 shell + 版本化 app layer；`install-profile.ps1`
  复制固定 profile、备份并三方合并旧 `cordis.patch.yml`、写 `install.json`、跑
  `doctor.ps1 -Json`（fail 则恢复旧 profile）。壳读取 `install.json` 的 DSH_HOME/profile。
  沙箱安装/模拟升级/卸载已验。
- **Phase 2c DSH/WebView2 bootstrap**：DSH 缺失时从官方 feed 下载，校验 SHA-512 +
  DeepSeek Authenticode，静默安装并等待 `dsh.cmd`；WebView2 缺失时安装 Evergreen
  Bootstrapper。干净 Windows 11 LTSC 2024 VM 分别验收“无 DSH（WebView2 存在）”与
  “无 WebView2（DSH 已装）”两条路径：DSH 0.2.2-rc.1、WebView2 157.0.4341.42、
  profile/doctor（8 OK / 4 WARN / 0 FAIL）、壳 smoke `ok=true`、卸载干净。

### Known limitations

- 安装器未签名，SmartScreen 会提示未知发布者。
- 无自动更新；升级 = 运行新版 setup，固定 profile 会备份并三方合并用户覆盖项。
- DSH 版本策略未实现（已装 DSH 直接复用，doctor 只警告版本差异）。
- Windows 10 未单独验收；干净 VM 验收用的是 Windows 11 LTSC。
  设计已定稿、尚未实施：[`docs/desktop-packaging.md`](docs/desktop-packaging.md)。

## [0.1.5] - 2026-11-07

**最后一个以 Web 方式启动的版本。** 安装后仍是本机 Web UI（浏览器标签页 + 控制台窗口），
桌面壳与安装器从下一阶段开始。

### Added

- **`doctor.ps1` / `doctor.cmd`**：安装末尾自动运行，也可随时双击重跑。检查 DSH/profile/插件行、
  图谱引擎 `--self-test`、.NET Framework 4.8、TIA V17 + Openness 组、PLCSIM API 4.0、git、
  PDF/Excel 的 npm 依赖与模型凭据；输出 `[ OK ]` / `[WARN]` / `[FAIL]`，`-Json` 供桌面安装器复用。
- **`dsh-ui-changes`（P1）**：右侧栏 **Changes** 标签页 + 只读状态路由
  `GET /changes/api/status`。真实 git 状态（宿主按会话 `header.cwd` 找仓库，
  `status --porcelain=v1 -z` + `diff --numstat -z -M HEAD`，未跟踪文件按行数计），
  面板可见时每 5 s 自刷新。**提交区（P2）尚未实现** —— 面板目前只读。
  设计与 P0/P1 验收记录见 [`docs/ui-changes-panel-plan.md`](docs/ui-changes-panel-plan.md)。
- 把 0.1.4 之后新增/登记的插件全部纳入发行版：`dsh-drawing`、`dsh-ui-versions`、
  `dsh-ui-hardware`、`dsh-ui-prompt-guide`、`dsh-ui-project-dashboard`，加上 `dsh-ui-changes`，
  共 **13 个本地插件** + 公共 `dsh-opencode-go`。

### Changed

- **图谱引擎升到 .NET 10 LTS，并在发布包里自包含**：`dsh-engineering-graph` 的 tarball 现在带一个
  win-x64 单文件引擎（约 39 MB），**用户不需要安装 .NET 8/10**；`engine/bin` 仍保留
  framework-dependent 的开发构建。理由与实测见 `docs/decisions.md` D33。
- 安装器在 `install.json` 里记录 `dshExe`；安装末尾自动跑 doctor。
- 蓝图增加 `dsh-ui-changes`；`--dump-config` 为 **2090 行 / 14 个插件行**（DSH 0.2.1-rc.2，
  全新 profile）。

### Notes

- profile：`dsh-automation-suite-v0.1.5`；专用 home 不变。
- 首次安装仍需网络：十三个 tarball 来自 GitHub Release（约 34 MiB），npm 依赖来自 registry。
- TIA 部分仍需 Windows + TIA V17；PLCSIM 需 PLCSIM Advanced API 4.0；git 插件需 `git.exe`。
  这些外部能力由 doctor 报告，不会被安装器静默假装可用。
- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.5>

## [0.1.4] - 2026-10-26

### Changed

- 四个内置 preset（Standard / PTC / Minimal / Creator）默认 `disabled: true`；选择器只保留
  发行版的 `leader` / `auditor` / `expert`。它们不声明工程工具行，切过去会静默丢工具。
- 只改 profile 政策层；插件资产与 0.1.3 相同。

### Notes

- profile：`dsh-automation-suite-v0.1.4`；`--dump-config` 2036 行。
- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.4>

## [0.1.3] - 2026-10-26

### Added

- 发布版默认使用**专用 DSH_HOME**：`%USERPROFILE%\dsh-automation-suite-home`。
  workspace 注册表、sessions、设置、模型凭据与日常 desktop 完全隔离。
- `start.cmd` / `start.ps1`：读取 `install.json`，设置 `DSH_HOME`，从 3093 起自动挑空闲端口，
  启动并打开浏览器。
- `install.ps1` 在解压目录写 `install.json`，记录本次安装的 home 与 profile。

### Changed

- 默认安装位置从 `~/.dsh` 改为上述专用 home；7 个插件 + `dsh-opencode-go`。
- `--dump-config` 2033 行（全新 profile）。

### Notes

- profile：`dsh-automation-suite-v0.1.3`。
- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.3>

## [0.1.2] - 2026-10-26

### Added

- `install.cmd`：可双击安装。它用进程级 `-ExecutionPolicy Bypass` 调用 `install.ps1` 并
  `pause`，避免下载标记（MOTW）+ `RemoteSigned` 导致的“窗口一闪而过”。

### Notes

- 仅打包入口变化；插件与 profile 内容与 0.1.1 相同。
- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.2>

## [0.1.1] - 2026-10-26

### Changed

- 发布版 profile 名带版本号：`dsh-automation-suite-v<version>`，每次发布一个独立目录，
  与开发版 `dsh-automation-suite`、其他发布版并存。
- 安装器拒绝写入 junction/symlink（即使 `-Force`）。
- `-Force` 覆盖真实 profile 前，备份 `package.json` 与 `cordis.patch.yml` 为
  `.bak-<timestamp>`。
- 首次把 `@voltarenyah/dsh-plcsim-advanced` 纳入发行版（7 个插件）。

### Notes

- `--dump-config` 2033 行。
- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.1>

## [0.1.0] - 2026-10-23

### Added

- 首个公开版本：GitHub Release 提供 zip，解压后 `install.ps1` 把 profile 装进
  `~/.dsh/profiles/dsh-automation-suite`，插件以 Release tarball 的**直接 URL 依赖**安装
  （不需要 npm 账号）。
- 6 个插件：TIA Openness V17、工程上下文、工程知识图谱、git、PLC Blocks UI、TIA console UI，
  外加 `dsh-opencode-go`。
- `--dump-config` 1872 行。

### Notes

- Release：<https://github.com/voltarenyah/dsh-automation-suite/releases/tag/v0.1.0>
