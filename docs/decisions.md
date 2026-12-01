# 决策记录（发行版级）

> 这里记录**已经定下来的取舍**：为什么这么定、连带约束是什么、哪一条还等着验证。
> 与 [`open-questions.md`](open-questions.md)（还没定的）互为反面；架构的**当前形态**描述在
> [`architecture.md`](architecture.md)，进度在 [`roadmap.md`](roadmap.md)。
>
> 各插件自己的技术取舍写在各自的 `docs/decisions.md`（如 TIA 包的 D1–D19），本文件只记**跨插件/发行版级**的决定。

状态图例：✅ 已定 ｜ 🟡 已定但有待验证项 ｜ ⏳ 有条件（条件满足即生效）

---

## D1 · 接口插件的能力层级按「能力范围」划分 ✅

**背景**：min / std / pro 需要一个划分依据，否则"更多更全"无从判断。

**决定**：按**能力范围**划分，维度包括 ——

| 维度 | 取值 |
|---|---|
| 读写性质 | 只读 PLC 数据 / 带**回写**能力 |
| 对象域 | 硬件 / 软件 |
| 连接状态 | 离线 / 在线 |
| 覆盖范围 | PLC only / 含 HMI |
| 工程结构 | 是否含软件单元（SW units）、多用户、项目库 / 全局库 |

**当前策略**：**只维护 min**（实现基础功能）；后续增加功能时**在 min 的基础上扩展**。
每个层级具体囊括哪些能力**日后再详细定义**。

**后果**：`std` / `pro` 不是现在要落地的交付物，而是能力的延伸方向；
[`roadmap.md`](roadmap.md) §2 的"能力装配"一栏按此维护。
**（2026-10-23 补：D31 之后不再有 std / pro 包，本条只保留"按能力范围分组"这一半。）**

---

## D2 · min / std / pro 默认"一档一个包"，但有一个前提条件 ⏳ → 已被 D31 取代

> **2026-10-23 更新：本条已被 D31 取代。** 接口插件族**不拆包**：能力写在同一包里，
> 由 preset 装配。下面保留原文，作为当时的判断依据与约束记录。

**背景**：分层形态决定包名、发布方式与 profile 蓝图条目数。

**决定**：**倾向一档一个包**（`-min` / `-std` / `-pro`）；**若"min 加能力后同步到其余档"的成本
不可接受，则改为"内核包 + 能力包"**。

**本仓补充的两条硬约束（会直接影响这个判断）**：

1. **同族两个档不能在同一个 profile 里同时生效**：一个宿主进程只允许一个控制器子进程
   （见 `architecture.md` §2），两档各自 `apply()` 会拉起**两个控制器 / 两个 TIA 会话**。
   所以多档共存必须靠 profile 的 patch 层**互斥启用**（disable 一档、启用另一档），
   或者根本上走"一个包 + 层级配置"。
2. **公共协议与控制器骨架不能复制三份**：std/pro 应当**以包依赖的方式复用 min**
   （或抽内核包），而不是拷贝代码 —— 这样 min 的能力增量会自然流向其余档。

**待验证**：把 min 作为依赖被 std 复用后，插件行、控制器生命周期与配置 schema 是否仍然干净
（一次 TIA 会话、一套配置）。

---

## D3 · 多 TIA 版本先只做 V17，第二个版本到来时抽公共包 ✅

**决定**：现在集中做 V17；等增加第二个 TIA 版本时，把公共部分（协议、帧、命令骨架、验证流程）
抽成 core 包。

**后果**：`packages/` 目前只有 V17 一个成员是**预期状态**，不是缺口。

---

## D4 · 接口能力的"文档"按 description + skill 交付，并做一致性校验 ✅

**背景**：光暴露接口不算达成 —— 模型必须能搞清**何时调用 / 怎么调用 / 调用后的数据怎么用**。

**决定**：

| 载体 | 承担什么 |
|---|---|
| 工具 description | "何时用"（触发条件）与一句话说明 —— 模型一定会读到 |
| 随包 skill | 细节：参数与顺序、约束、典型组合、**结果怎么解读** |
| 一致性校验 | 像 `matrix:check` 那样：工具签名/枚举变了而文档没变就**失败** |

**且需要提前考虑**：后续要支持**用户根据自己的项目特点自己写 skill** 供 agent 调取 ——
见 [`open-questions.md`](open-questions.md) **A12**（形态未定）。

---

## D5 · session 绑定 workspace，workspace 是工程作用域的一级概念 ✅

**决定**：参照 DSH Web 左侧导航栏的组织方式：

1. 用户要做一个工程项目，**先新建一个 workspace**；
2. 在 workspace 下**启动 session**；
3. agent 把源 TIA 项目**打开并另存到 workspace 目录**下；
4. 再打开 workspace 里的这个本地 TIA 项目，把源文件**导出到项目路径下**；
5. 按一定规则维护这个 workspace 的项目路径。

**因此**：**session 与工程项目绑定**；新启动的对话**原则上只能访问自己 workspace 下的工程项目**。

**后果**：

- 作用域隔离从"约定"变成"结构"（不同 workspace 不串味）；
- 工作副本与源项目分离：agent 动的是 workspace 里的副本；
- 路径规则（workspace 里放什么、怎么放）成为工程上下文插件的**交付物**，见
  [`roadmap.md`](roadmap.md) §3（B7 仍待细化到字段级）。

---

## D6 · 变更识别以 TIA 指纹为硬依据 ✅

**背景**：`.ap17` 是二进制工程文件，mtime 不可靠；自研内容哈希与外部工具算法都不可复现。

**决定**：**用 TIA 提供的 fingerprint provider 识别块是否被更改**，以它为硬依据。

**技术口径（已核对本仓 `skills/` 语料）**：

- `Siemens.Engineering.SW.FingerprintProvider.GetFingerprints()` —— 手册主题
  "Changing blocks using fingerprints"；
- **仅块（FB/FC/OB/DB）与 PLC 数据类型（UDT）可用，标签表没有**；
- 每项形如 `{id, value}`，`id` ∈ `Code` `Comments` `Interface` `LibraryType` `Texts` `Alarms`
  `Supervisions` `TechnologyObject` `Events` `TextualInterface` `Properties`
  —— 即**能区分"改的是哪一部分"**，不只是"有没有变"；
- 同族还有更粗/更专的粒度可用：`PlcChecksumProvider`（整个 PLC 程序是否变过）、
  `SafetySignatureProvider`（Safety 专有）、项目级时间戳（`LastModified`）。

**后果**：变更检测**必须开项目**（指纹来自 Openness，不是文本分析）；
"离线判断变没变"不再是本方案的路径，离线能力留给图谱层。

**待验证**：指纹在 V17 上的实际可得性与粒度（本仓 `skills/` 语料是 V21 时代语义，
V17 子集需实测确认；该包 `docs/EXTENDED-SURFACE.md` 已在接线 `include_fingerprints`）。

---

## D7 · 工程对象的身份键 = TIA 提供的唯一 id ✅

**决定**：TIA 在**导出源文件时提供唯一的 id**，跨版本关联（"这还是同一个对象吗"）**以它为身份键**。

**补充（本仓语料核对结果）**：

- Openness 有 `ObjectIdentifierProvider` —— "stable, project-unique identifier per object"，
  但**自 TIA Portal V21 起才可用**，对本项目要做的 **V17 不可用**；
- 所以 V17 走**导出物携带的 id**，V21+ 可以再切换到 `ObjectIdentifierProvider`。

**待验证（重要）**：导出物里的 id 在**改名 / 编辑 / 重新导出 / 另存副本**之后是否稳定。
本仓 `docs/MANIFEST-GAP-ANALYSIS.md` 曾对某个外部工具的 `id` 做过推断（"疑似内容派生的稳定标识"）
并明确记下"无法验证跨导出是否稳定"—— 身份键错会让跨版本关联**静默断链**，所以要单独验一次。

---

## D8 · 图谱底座：SQLite + Graph DB ✅

**决定**：采用 **SQLite + Graph DB** 这条技术路径（已在另一个代码库中验证可用），不引入服务型图数据库。

**后果**：**无需用户额外部署服务**；原先随之收窄的两个问题已由 A10 / A11 答定 ——
分区与更新策略见 **D13**，PLC 语法翻译深度见 **D14**（答复见 [`open-questions.md`](open-questions.md)）。

---

## D9 · 真相源是 `.ap17` 项目本身 ✅

**决定**：**`.ap17` 是真相源**。用户可以**直接修改 `.ap17` 项目**，改完之后做对比，
然后**导出更新过的对应块** —— 导出物是派生的视图，不是源头。

**后果（把 D6 串起来）**：工作循环是

```
用户在 TIA 里改 .ap17  →  指纹比对找出变化的块  →  只导出这些块  →  更新图  →  交给模型
```

- 变更检测**必须先于**导出，否则要么全量重导（慢）、要么拿旧内容回答（错）；
- "全量重建 vs 增量更新"这个问题在图与导出物两侧都会出现（见 A10）。

---

## D10 · 各插件之间先各自独立，不抽共享包 ✅

**决定**：公共类型、协议、作用域标识**暂不**抽 core 包，各插件独立，靠文件契约对接。
出现第三处重复时再抽。

---

## D11 · 先做深 TIA；之后按 Rockwell 排，其他暂无计划 ✅

**决定**：除 TIA 外**只规划 Rockwell**，其他厂商（Beckhoff / 三菱…）**暂无计划**。
跨厂商统一中间表示（IR）**暂不做**，先把 TIA 一家做深。

---

## D12 · 工程上下文插件：作用域锚定宿主 workspace，状态落 workspace 内 ✅

**背景**：工程上下文插件进入设计（产出：[`packages/dsh-engineering-context/docs/ARCHITECTURE.md`](../packages/dsh-engineering-context/docs/ARCHITECTURE.md)）。
设计前核对了运行中的宿主，发现 **D5 的 workspace 模型在宿主里已经存在**：
服务 `ctx.workspaceRegistry`（`@deepseek-ai/dsh-workspace`），
而会话归属判定 = session 的 `header.cwd` 归一后**等于** workspace 路径
（`dsh-workspace/lib/index.js:122`；服务注册见 `:374`），工具调用期可读到该 cwd
（`dsh-tools/lib/index.js:1423`）。

**决定**（三条，细节与该包的编号决策见其 `docs/decisions.md` D1–D14）：

1. **作用域锚定宿主的 workspace，不自建**：作用域根 = `exec.agent.session.header.cwd`；
   宿主身份用 `ctx.workspaceRegistry.resolveByPath()` 认领；**只读**注册表 ——
   从不 `create` / `attachSession` / `archiveSession`（建 workspace 是用户在 GUI 的显式动作）。
   ⇒ **D5 不需要这个插件实现一遍**，"不串味"由"每次调用从 cwd 重新解析 + 路径包含性校验"结构性保证。
2. **状态落 workspace 内**：`<workspace>/_dsh-eng/`（工程注册表、**指纹基线**、变更集、变更台账），
   可携带、可进 git；宿主 `ctx.storageDomain` 只承担**可再生**的作用域指针。
   `ctx.spillStore` 因按会话归属且工件会过期，**不用于基线**。
3. **与接口插件族的接缝 = 服务，不抽包**：接口插件族注册一个可选的 cordis `Service`
   （只读能力：状态 / 开关项目 / 列对象含指纹 / 导出），工程上下文插件可选注入，缺席时降级读旧工件并**报过期**。
   与 **D10**（先各自独立、不抽共享包）不冲突 —— 这是**服务契约**，不是共享包；
   且它不经过接口插件族的工具面，所以 **A15** 怎么定都不影响这条路径。

**随设计一并定的两条口径**：变更键**只用 TIA 指纹**，manifest 的 `sha256` 只作完整性审计
（它含 `<DocumentInfo><Created>`，每次导出都变，见
[`MANIFEST-GAP-ANALYSIS.md`](../packages/dsh-tia-openness-v17-min/docs/MANIFEST-GAP-ANALYSIS.md) §3）；
对象身份键在 `tiaObjectId` 拿到之前走"复合键 + `rename-candidate`"降级路径，
并在结果里**显式标记**"身份按名字推断"（身份键错会让跨版本关联**静默断链**，见 D7）。

**后果**：

- 落地位置定为 `packages/dsh-engineering-context`；
- 新增两个**接口插件族侧**的工作项：注册该服务；补 `tiaObjectId`（后者仍待实测）；
- 开放问题 **A8 / B7 / B8 / B9** 已答（见 [`open-questions.md`](open-questions.md)）；
- 状态同步：[`roadmap.md`](roadmap.md) §1/§3 与根 [`README.md`](../README.md) §2 两处。

**进展（2026-10-14）**：

- **D12 第 3 条的"缝 A"已落地**：接口插件族注册了 **`engineeringAccess`** 服务
  （`packages/dsh-tia-openness-v17-min/src/access.ts`，该包 `docs/decisions.md` **D20**），
  接口面镜像在工程上下文插件的 `docs/ARCHITECTURE.md` §5.3。**消费代码已落地**：
  工程上下文插件的 `create_engineering_project` 就是这条缝的第一个（也是目前唯一）消费者 ——
  D21 交付的三个方法（另存 / 读会话 / 重建源）由此第一次连成一条可审阅的编排。
- **实现进度（2026-10 更新）**：工程上下文插件原先的 P0（作用域 + 工程注册表）与
  P1（内部 git 版本层、4 个工具）**已删除**（该包 **D22**）：注册表全仓没有第二个消费者，
  版本层用用户自己的 git 就能替代。现在它只有 **1 个工具**（`create_engineering_project`），
  布局是 `<workspace>/tia/` + `<workspace>/source/<device>/`（无项目名层）；
  本包 37 项单测全通过。`.ap17` 仍由 `.gitignore` 的 `tia/` 一行挡在库外，规则由新工具维护。
- **指纹可得性**：**用户报告已在另一个代码库验证可用**（用户侧证据，**不是本仓实测**）——
  本仓第一次在 V17 真机跑 P2 时仍需留下证据（见待办清单第 1 条）。
- **一处实测更正**：控制器的 `max_items` 只能截断、**没有 offset**，所以"按片翻页"不可行
  （工程上下文插件 `docs/decisions.md` **P0-15**）；这条同时更正了 `docs/tool-surface.md` §5.1 的措辞。

---

## D13 · 图谱分区与更新（工程知识图谱插件的数据模型）🟡

**背景**：[A10](open-questions.md) 问"图怎么分区、怎么更新"；图底座已由 **D8** 定为 SQLite + Graph DB。

**决定**（三条，答复原文见 [`open-questions.md`](open-questions.md) A10）：

1. **分区 = 一个 workspace 下每个 PLC device 一张图**；**一个 workspace 下的多个分支暂不考虑**
   —— 不为分支建多份图。
2. **更新 = 初次全量重建，之后增量更新。**
3. **变更键 = 每个块各自的 TIA fingerprint**；**没有 fingerprint 的对象用 contentHash 兜底**
   （D6 已记：标签表没有指纹）。

**后果**：

- **全量重建保持离线**：它只读 `projects/<id>/export/`，符合 D6"离线能力留给图谱层"。
  **但增量路径需要开项目** —— 指纹来自 Openness（D6），与工程上下文插件的工作循环
  （[`roadmap.md`](roadmap.md) §3 第 8 项）是**同一条依赖**，不是工程知识图谱插件自己能满足的。
- ⚠️ **contentHash 兜底必须归一化**（先剥掉 `<DocumentInfo>` / `<Created>`），否则标签表
  每次重新导出都会被判为"变了"。**D6 / D12 已经因为同一理由拒绝把 manifest 的 `sha256`
  当变更键**，依据见 [`MANIFEST-GAP-ANALYSIS.md`](../packages/dsh-tia-openness-v17-min/docs/MANIFEST-GAP-ANALYSIS.md) §3。
- ⚠️ **"用 fingerprint 区分块有没有变"本来就是工程上下文插件的职责**（D6 + 工程上下文插件 P2 的指纹基线
  `_dsh-eng/<id>/fingerprints.json`）。所以工程知识图谱插件有两条落地路径：**① 消费工程上下文插件的变更集**
  （默认 —— 避免两处各自算指纹导致口径漂移）／**② 自己经接口插件族的 `engineeringAccess` 服务取指纹**
  （工程上下文插件缺席时的降级）。**这一条仍需拍板**，见文末待办清单。
- **db 的具体路径仍未定**：它是工程知识图谱插件的状态，**倾向** `_dsh-eng/<project-id>/` —— 因为
  [`PATH-RULES.md`](../packages/dsh-engineering-context/docs/PATH-RULES.md) §2 的哲学是
  `projects/` 属用户、`_dsh-eng/` 属插件。**无论选哪里，都要回写该文件 §2/§8** ——
  那里现在没有它的位置。

---

## D14 · 图谱的 PLC 语法翻译深度（A11）✅

**背景**：[A11](open-questions.md) 问翻译做到多深 —— "块级结构"与"语句级语法树"差着一个编译器前端。

**决定**：**SCL 与 LAD/FBD（含 Safety 的 `F_LAD` / `F_FBD`）做到语句级；其他块语言暂不支持。**
且**深度随结果标注**：每个网段带 `confidence` ∈ `exact` / `partial` / `untranslated` 与 `notes[]`；
未覆盖的指令**泛化渲染并显式标注**，**不猜**。

**依据**：移植物（另一代码库的 FlgNet → SCL 翻译器 `ProgramBlockLogicYamlWriter`）已在此深度上
跑过真实 V17 导出物；**STL（AWL）与 GRAPH 没有处理路径**，落入显式失败分支 ——
所以"暂不支持"是**已知边界**，不是待办。

**后果**：

- [`roadmap.md`](roadmap.md) §4 第 2 项的口径按此定：覆盖范围以**实测过的指令目录**为准；
- **B14（"准确"如何验收）因此可按 `confidence` 分级统计**，而不是只有"对 / 错" ——
  与 §4 验收口径"宁可明确报'不支持这种写法'，不要猜"一致。

---

## D15 · 图谱的关系边只来自 XML 解析（A13）✅

**背景**：[A13](open-questions.md) 问边从哪来 —— 自己解析 XML，还是取 TIA 的 `CrossReferenceService`。

**决定**：**只解析 XML，不取 TIA 交叉引用**（答复原文："A，纯 XML 解析，离线可用"）。
图谱层保持**离线**：不依赖 TIA Portal、可在 CI 跑。

**代价（必须写明）**：跨块、跨 UDT 的深层引用闭包（unused / used-by）靠 XML 推断，
**可能漏或错**；`CrossReferenceService` 是**权威答案**而**不用**它。

**后果**：在线对账**降级为后续可选项**，不作边的主来源。与 [`roadmap.md`](roadmap.md) §4
"**离线可 CI**"这条验收口径一致。

---

## D16 · 图谱能力的暴露形态（B16）✅

**背景**：[B16](open-questions.md) 问图谱能力是走工具族、随包索引文件，还是 skill 资源。

**决定**：

1. **图谱工具走工具面暴露，不用 skill 交付** —— 用户理由：skill 是静态文件，
   可能不按需、不最新；工具读的是活数据。
2. **面向"回答特定工程问题"的子 agent 必须能看到图谱工具**，而**操作层面的工具在那个子 agent 里隐藏**。
3. **先把工具暴露出来**（先可用，收口后置）。

**后果**：

- **`get_schema` 类能力保留为工具**（返回活的 DDL / 词表），**不做成 bundled skill**。
  这与接口插件族的 skill 形态（`packages/dsh-tia-openness-v17-min/src/skills.ts` / **D4**）**不冲突** ——
  那一条服务的是**静态手册知识**，两者载体不同。
- **子 agent 的 preset 已落地**（**D23**）：`expert` 拿图谱工具、拿不到操作层工具。
  按根 [`AGENTS.md`](../AGENTS.md) §1，preset 必须**整份重述** `config.plugins` ——
  漏写会让该 agent 的工具**静默消失**（不报错）。
- **工具目录成本不再由主 agent 承担**，所以 B16 **不再需要**"工作流层 / 原子层两层收口"
  来省常驻字符。但 `query`（任意只读 SQL）**是否进子 agent 面仍是独立取舍** —— 见
  [`architecture.md`](architecture.md) §6「不向模型暴露任意代码执行」。
  本轮的决定：**进**（`expert` 有 `knowledge_query`）；它只读，写不了任何东西，
  而"不暴露任意代码执行"约束的是**任意代码**，不是参数化查询。
- **"按 agent 隐藏工具"的机制已查实并落地**（见 **D23** 与待验证清单 #9）。

---

## D17 · 工程知识图谱插件的包名与 C# 命名照接口插件族的规则 🟡

**背景**：工程知识图谱插件开工前定包名与 C# 工程命名。第一次 vendoring 时**沿用了来源库的
`Mcp.Knowledge.*` 命名空间**，理由是"最小偏离、便于与来源库 re-sync"——**该理由被否决**，
要求按**本仓既有风格**取名。

**旁证（支持这条否决）**：移植物中最大的那个文件的**来源头注释自己就写明放弃了 re-sync 约束** ——
`Parsing/ProgramBlockLogicYamlWriter.cs` 原文 "mcp-knowledge is now the home of this translator;
**the re-sync constraint is dropped** and the two copies may diverge"。
所以"保留原命名空间以便 diff"对它本就不成立。

**决定**：

1. **包名** `@automation-suite/engineering-graph`（与工程上下文插件的 `@automation-suite/engineering-context` 平行）。
2. **C# 目录** `engine/`，项目文件 `EngineeringGraph.Engine.csproj`。
3. **`AssemblyName` = `RootNamespace` = `EngineeringGraph.Engine`** —— 规则同接口插件族的
   `<产品 PascalCase>.<角色>`：产品取自包名去掉 `dsh-` 前缀，角色取自目录名
   （该族当前成员 = 包 `@automation-suite/tia-openness-v17` + 目录 `controller/` → `TiaOpennessV17Min.Controller`，
   见其 `.csproj` 的 `AssemblyName` / `RootNamespace`）。
4. **12 个 vendored `.cs` 全部拍平为单一命名空间 `EngineeringGraph.Engine`** ——
   照接口插件族的**实际做法**（该族当前成员的 14 个 `.cs` 共用一个扁平命名空间，**不按子目录再分子命名空间**）。
   改名后的文件用**文件级** `namespace EngineeringGraph.Engine;`
   （net10 + `LangVersion latest` 允许；该族当前成员因 `LangVersion 7.3` 只能用块级）。
5. **默认引擎路径** `engine/bin/EngineeringGraph.Engine.exe`。

**后果**：

- 与来源库的 re-sync **不再是"可 diff"**，而是一次**显式重命名**：将来同步时须重新套用本条规则，
  并以 `dotnet build` 验证（拍平后的撞名会立刻暴露）。
- 首次以来源命名空间建立的包**已删除**——未提交、未进蓝图 `dsh.profile.bundles`、
  `pnpm-lock.yaml` 未变，且删除前已核实 **0 个 reparse point**。重建时按本条执行。
- 该包的 `.gitignore` **必须覆盖 `engine/bin/` 与 `engine/obj/`**：第一次建包时只忽略了
  `lib/`、`node_modules/`、`*.log`，此时 `git add -A` 会把 .NET 构建产物一起提交。

**已验证（2026-10-15）**：12 个文件拍平到单一命名空间 `EngineeringGraph.Engine` 后**没有撞名** ——
`dotnet build` **0 error / 0 warning**；全包 37 个顶层类型声明中**没有重名**。
同一次构建还跑通了 `--self-test`，这是编译证明不了的两件事：**原生 `e_sqlite3` 在运行期确实加载成功**
（SQLite 往返：写图 → 读回 → 2 节点 / 1 边），以及**真实导出物能被解析成图** ——
crawl 模式 7/7 个 fixture、**72 节点 / 153 边**，节点种类覆盖
`Project` / `OB` / `FB` / `FC` / `Network` / `Instruction` / `Variable` / `Global DB` / `Instance DB` /
`DB Member` / `UDT` / `UDT Member` / `Data Type` / `PLC Tag` / `IO Address`。
另外核过：12 个文件的正文**逐个等于**对来源文件施加同一条可逆变换的结果（纯变换，无夹带）；
包内**没有**残留对来源库其他工程的引用（`Contracts.*` 等）与绝对路径。

---

## D18 · 多会话并发时，共享文档文件的改动怎么提交 ✅

**背景**：本仓可能同时有多个会话在改，而"做到哪了"的状态集中在少数几个根文档里
（`README.md`、`docs/roadmap.md`、`docs/decisions.md`）。两个会话的改动会**落在同一个文件内**，
`git add <file>` 无法只提交其中一份 —— 于是要么连带提交别人的内容，要么把正确的状态留在工作树里。

**已发生的两次**（记在这里，免得下次重新踩）：

1. 接口插件族的稳定对象 id 待办（本会话写的 `roadmap.md` §2）被上一会话的提交 `b69ae24` 连带带入；
2. 工程上下文插件的 P1 状态同步（上一会话写的 `README.md` 多处 + `roadmap.md` §1/§3）留在工作树未提交，
   最后由本会话的 `2c1dc1e` 带入 —— 其中 README 的"对话"行由**两边共同改动**
   （先 `38 → 41`，再 `41 → 42`），是**同一个 hunk**，无法干净拆分。

**决定（约定）**：

- **能拆就拆**：按 **hunk** 切分提交。本会话的做法是 `git diff -U3` 取全文，
  按 `@@ -<起始行>` 把对方的 hunk 单独写成补丁，再 `git apply --cached` 只暂存那一份
  （实例：`5dc2c26` 只含工程上下文插件的三处 hunk，本会话的内容留在后续提交）。
  注意 `-U0` 的补丁需要 `git apply --unidiff-zero`，用默认 `-U3` 更省事。
- **拆不开就在提交信息里写明**：同一个 hunk 被两边共同改动时，接受混在一个提交里，
  但**必须**在提交信息里指出哪部分不是本会话写的（实例：`2c1dc1e` 的 `ATTRIBUTION` 段）。
- **不因归属问题阻塞**：文档状态与代码不一致本身就是缺陷（根 `AGENTS.md` §1 要求
  `roadmap.md` 与 `README.md` §2 同步），宁可带着说明提交，也不要让**正确的状态**留在工作树里。
- 提交一律**本地**，不 `push`。

---

## D19 · 工程知识图谱插件的引擎协议、操作与工具命名 ✅

**背景**：工程知识图谱插件的引擎（vendored `Graph`/`Parsing`/`Import`）能解析、能建库，但**没有任何操作入口**，
所以插件一个工具都注册不了。这一步把入口打通，并把"协议长什么样"固定下来。

**决定**：

1. **协议照接口插件族的 NDJSON 帧模型**（`packages/dsh-tia-openness-v17-min/controller/Protocol.cs`）：
   一行一个 JSON 对象；`ready` 帧宣告就绪并列出操作目录，每个请求恰好一个 `result` 帧，
   中间可有 `progress` 帧；请求形如 `{id, type:"operation", operation, params}`。
   **操作目录是安全边界**，不在此列的名字一律 `unsupported_operation`。
   两处**刻意偏离**：net10 直接用 `System.Text.Json`（接口插件族因 net48 无依赖才手写）；
   错误对象在接口插件族的 `code`/`message`/`details` 之外**保留来源库的 `remediation`** ——
   是超集，不丢信息，两个消费端都能渲染。
2. **引擎四个模式**：无参 = stdio 服务；`--call <Op> [json]` 一次性执行并打印结果帧
   （人工排障与不走 TS 的端到端验证）；`--self-test [exportRoot]`；`--version` / `--help`。
   stdout **只承载帧**，一切人类可读说明走 stderr。
3. **本切片只有三个操作**：`GetSchema` / `Ingest` / `Query`。
   SQL 与只读校验**逐函数**从来源库的工具层搬来、语句未改（来源行号记在各函数注释里）。
   **`status` 刻意不做**：来源库里根本没有这个操作，新鲜度逻辑住在消费端应用里 ——
   它属于 D13 的第 4 步（freshness），本切片不凭空造一个。
4. **工具名带 `knowledge_` 前缀**：`knowledge_schema` / `knowledge_ingest` / `knowledge_query`。
   裸名 `query` 在共享会话里太泛，将来必然与别的插件撞。`knowledge_query` 是唯一的
   "逃生舱"（任意只读 SQL），按 **D16** 先暴露、收口后置。
5. **工具返回本仓的 canonical envelope**（`ok` / `operation` / `summary` / `data` /
   `changes` / `diagnostics` / `error` / `durationMs`，见接口插件族 `docs/OUTPUT-CONTRACT.md` §1），
   而不是直接把引擎的错误对象交给模型。**只有传输层失败**（找不到可执行文件、超时、
   进程中途死亡、协议不匹配）才抛；操作失败一律 `ok:false` + `error.code`。

**临时口径（待 D13 落地时替换）**：`Ingest` 的 `dbPath` 缺省为
`<exportRoot>/plc-knowledge.db`（照搬来源库）。这是**过渡值**：D13 已定"每个 PLC device 一张图"，
但 db 的具体位置仍未定（见待办清单第 6 条），定下来后要改这里并回写 `PATH-RULES.md` §2/§8。

**验证（2026-10-15）**：`dotnet build` 0 warning / 0 error；`--self-test` 覆盖四项 ——
原生 SQLite 往返、真实导出物 crawl（7/7、72 节点 / 153 边）、
**经真实分发的 `Ingest` → `Query`**（查询出 15 种节点种类）、以及**只读闸门拒绝 `DROP`**（`QUERY_REJECTED`）。
stdio 通道实测：`ready` 帧列出三个操作，`GetSchema` 返回 34 字节十六进制版本哈希，
`Ingest` 产出 3 条 `progress` 帧后 276 ms 返回，四条错误路径
（`DB_PATH_REQUIRED` / `unsupported_operation` / `unsupported_frame` / `bad_request`）都按契约返回。

---

## D20 · 图谱数据库的位置与命名 ✅

**背景**：族 3 的库落在哪里、叫什么，工作流与 `knowledge_ingest` 必须一致 —— 否则建出来的库没人知道在哪。

**决定**：**`<项目根>/knowledge/<设备名>/<设备名>_knowledge.db`**。

- `knowledge/` 与 `source/` **同级**；一台设备一个文件夹，装它自己的**全部**生成物；
- `knowledge_ingest` 的 `device_dir` 指向 `<项目根>/source/<设备>`，路径由设备目录**往上两级**推出，
  所以与工作区叫什么无关；显式传 `db_path` 时以传入为准；
- **`*.db` 不进 git**（包内 `.gitignore` 已含 `*.db` / `*.db-wal` / `*.db-shm` / `*.db-journal`）。
  ✅ 工作区自己的 `.gitignore`（写 `tia/` 的那一处）**已加上 `knowledge/**/*.db*`** ——
  它是族 2 的写入范围，随族 2 **D25** 的接入一起做。尾随的 `*` 是刻意的：它把 SQLite 自己的
  旁挂文件（`-wal` / `-shm` / `-journal`，建库被超时杀掉时会留下）一起挡住 —— 只忽略数据库文件，
  不忽略整个 `knowledge/`，因为目录里将来的文本产物与 `source/` 有同样的入库理由。

**验证**：临时树实测 `…/source/Sino_PEI` → `…/knowledge/Sino_PEI/Sino_PEI_knowledge.db`，返回 `device=Sino_PEI`；
真实工程 `source/Sino_PEI` **1376 个源文件全部入库**（29.5 s），**117,922 节点 / 287,620 边**，库 **450 MB**。

---

## D21 · 族 3 暴露 `knowledgeGraph` 服务（族 2 的接缝）✅

**背景**：目标是让 ingest 嵌进 `create_engineering_project` 工作流。只提供工具的话，就得指望模型
"记得"导出后再调一次 —— 不确定、可能漏。

**决定**：族 3 注册一个 cordis `Service`，**名字是字符串 `knowledgeGraph`**，消费方用 `ctx.get` 查找、
**不 import**（D10：插件各自独立，靠字符串 + 契约对接）。形状与族 1 的 `engineeringAccess` 完全同构。

- **构造即注册**：`new KnowledgeGraph(ctx, …)` 内部走 `ctx.reflect.provide`，注册归该插件的 fiber，
  卸载即消失（在 `apply` 里构造）。
- **接口**：`status()`（引擎可用性 + 那个路径约定）与
  `ingestDevice(deviceDir, { dbPath?, signal?, onProgress? })`。
- **与工具走同一条转换**（`outcomeOf`），所以服务与 `knowledge_ingest` 不可能在默认值或错误形状上分歧。
- **操作失败是数据，传输失败才抛**：缺目录 / 清单读不了 → `ok:false` + `error.code`；找不到引擎、超时 → 抛。

**族 2 侧（✅ 已接入，见族 2 的 [`docs/decisions.md` D25](../packages/dsh-engineering-context/docs/decisions.md)）**：
`ctx.get('knowledgeGraph')`，缺席即降级并报"图谱未建成"；`create_engineering_project` 写完源树后按族 1
`rebuildSource` 返回的 `devices[].directory` **逐设备**调用，那个目录就是 `device_dir`
（不自己拼路径，也**不传 `dbPath`**，因为库的位置是本服务自己的约定）。这一步是**软的**：
服务缺席 / 引擎未构建 / 引擎不可达都只报"图谱未建成"，工作流照常成功；`ok:false` 逐设备带上
`error.code` 与 `error.details.remediation`，`data.warnings[]`（含清单 `failures[]`）转成工作流诊断。
它是**全量重建**、没有新鲜度/增量，所以"每次导出后调一次"是唯一的刷新方式
（实测 1376 个源文件约 30 s、库约 450 MB —— 那一次的服务调用就把库建好了）。

**验证**：`test/09-service-and-manifest.test.mjs` 断言服务在预期名字下注册、缺目录是**编码失败而非抛异常**、
以及 **D24 清单树经服务入库**（`source=manifest`、id 无类别前缀、`folderPath` 是干净组路径、
跨组 `CALLS` 指向真身、清单 `failures[]` 进 warnings、db 落在 D20 约定的位置）。
该文件同时是**清单模式的第一个自动化回归测试** —— 在此之前所有测试都只走 crawl 兜底（扁平 fixtures），
清单路径只有手工证据，这正是上一轮"跨组调用落到占位符"能藏住的原因。
**族 2 侧的接入**由 `packages/dsh-engineering-context/test/02-create-project.test.mjs`（工具级）与
`test/04-knowledge-graph.test.mjs`（缝 B 级）的 19 项新用例覆盖（顺序、`device_dir`、省略 `dbPath`、
四种降级、`ok:false` 的 code/remediation、清单 warning 上限、取消重抛）。

---

## D23 · 两层 agent：`leader` 主 agent + `expert` 子 agent，工程工具按 preset 分发 ✅

**背景**：[B16](open-questions.md) 答复里提出"回答特定工程问题的 agent 会启用子 agent，
其中隐藏一些操作层面的工具，但图谱工具要暴露给子 agent"。D16 记下了这个意图，但把
"DSH 按 agent 隐藏工具的确切机制"列为**待验证**（[待验证清单](#待办验证清单由以上决策派生) #9）。
本轮把机制查实并落地。

**机制（实测 + 读宿主源码，`@deepseek-ai/*` 0.2.1-rc.2）**

工具可见性由 `dsh-tools` 的 `view(scope)` 解析：**继承面 = 全局层 + 作用域链上的每个祖先层
（不含"自己这一层"）**，逐层过 `admits`（即 `tools.restrict({allow|deny})` 铺的掩码）后才可见。
三个后果：

1. **preset 里"不写" ≠ 隐藏**。宿主面（profile 顶层行）注册的工具落在**全局层**，
   每个 preset 的 agent 都会继承 —— 包括子 agent。实测：改造前父子工具面**完全相同**（各 32 个）。
2. 上游就是这个形态：`dsh-web-app/cordis.patch.yml` 把宿主面所有工具行 `disabled: true`
   （含 `tool-subagent*`/`tool-todo`/`tool-web`），注释写明"what a preset chooses is which
   delegation TOOLS its agent sees"。
3. 模型面工具**不接受内联过滤**：`@deepseek-ai/dsh-tool-subagent` 的配置里写 `persona`/`toolFilter`
   会直接报迁移错误，要求"configure persona and tool plugins in an Agent Preset"。

**决定**

1. **方案 A：把模型面工具注册拆成独立 Loader 行**（`/<pkg>/tools` 子路径导出），
   宿主行只留**资源与服务**：
   - `@automation-suite/tia-openness-v17`：宿主行 = TIA 控制器子进程 + `engineeringAccess` + 随包 skill；
     `/tools` 行 = 26 个工具。
   - `@automation-suite/engineering-graph`：宿主行 = C# 引擎子进程 + `knowledgeGraph`；`/tools` 行 = 3 个工具，
     带 `includeIngest` 开关（`false` 时只给 `knowledge_schema` / `knowledge_query`）。
   - `@automation-suite/engineering-context`：**没有宿主面资源**，所以不拆包，只把它的行整个搬进 `leader`，
     宿主面那份 `disabled: true`。
2. **两个 preset**：`leader`（主 agent，内置 `standard` 的全部 + 上述三个工程工具行 + 派发政策）
   与 `expert`（子 agent）。preset id 由 `suite` 改名为 `leader`。
3. **`expert` 的工具面刻意极小**：图谱 `schema`/`query`（`includeIngest: false`）、
   `read`/`read_image`/`glob`/`grep`（`tool-fs` 配 `write: false`/`edit: false`）、
   `send_message`/`interrupt_agent`、`time-context`、`compaction` —— **8 个**。
   **不给**：任何 TIA 工具、工程上下文工作流、`pwsh`、`jobs`、`schedule`、`goal`、`plan`、
   `web`、`todo`、`ask_user`、`skill`。
   **仍会继承**宿主面仍是全局行的 13 个：`@automation-suite/dsh-tool-git` 的 12 个 + `working_directory`
   （上游本来就把 `dsh-tool-working-directory` 留在宿主面）。已知欠账，不是遗漏。
4. **接线**：`tool-subagent` 行配 `agentPreset: expert` + `allowedAgentPresets: [expert]`；
   深度沿用宿主设置 `subagent.maxDepth`（默认 1，`expert` 不能再派孙代）。
5. **`knowledge_ingest` 不给子 agent**（用户决定）：整库重建是重度写操作（实测 1376 个源文件约 30 s、
   库约 450 MB），属于主 agent 的建工程流程。
6. **git 的 12 个工具本轮不拆**（用户决定）：`@automation-suite/dsh-tool-git` 是 vendor 副本，拆 `/tools` 会成为
   **第 5 处与上游的差异**（现有 4 处见该包 `AGENTS.md` §1/§5），而它只是卫生问题。
   ⇒ **已知欠账：`expert` 也看得到 git 的 12 个工具。**

**后果与必须知道的事**

- **工程工具按 preset 分发**：切到没声明这些行的内置 preset（`standard`/`minimal`/…）时，
  TIA、工程上下文、图谱工具**不存在**。这是有意的，不是故障。
- **"子 agent 只读"只由工具面保证，不要指望沙箱**：子 agent 继承父会话的**显式**沙箱覆盖
  （本 profile 默认 `danger-full-access` 会原样继承），而审批策略被宿主钉死 `never`
  （`dsh-subagent` 的 `captureDelegatedPolicyOverrides`）——需要审批的操作自动拒绝、不弹给用户。
- **preset id 是稳定标识**：`suite` → `leader` 这次改名会让记录着旧 id 的会话、
  以及独立选过 preset 的子会话**无法恢复**（宿主明确"缺失/损坏的 preset 拒绝恢复、不回退"）。
- **维护成本**：`preset-leader` 必须整份重述上游 `standard` 的插件清单，升级宿主后要按
  [profile 蓝图 README](../profile/dsh-automation-suite/README.md) 重新生成；`preset-expert`
  只需核对它引用的包名。preset 清单从一份变两份。
- **用户插话的通道**：宿主不把子会话放进左侧会话列表（"The ordinary sidebar omits subagent
  conversations"），入口是父会话 header 的后代树 → 主区或**右侧栏分栏**；continuable 子会话有
  完整 composer，追问会回流给主 agent（源码依据：`subagents/prompt` 置 `announced`，
  结算通知的条件就是 `announced`；**端到端未实测**）。
- **行数基线会变**：`--dump-config` 的三个数要重测，见根 `AGENTS.md` §4。

**验证**（2026-10-19，本机）：

1. **真实解析器算出的工具面** —— 用真实的 `@deepseek-ai/dsh-tools` `ToolRuntime` + 真实的
   `@deepseek-ai/dsh-scope` 作用域链（`createScope` 建 preset 层、再建 agent 层，宿主面工具注册在
   global 层），工具名取自两个包**构建后的** `registerTools`（不是手抄）：
   - `expert` 可见 **21 个** = global 13（git 12 + `working_directory`）+ preset 8，逐项相等 ——
     **没有** 任何一个 TIA 工具、**没有** `knowledge_ingest`、**没有** `create_engineering_project`。
   - `leader` 可见 **43 个** = global 13 + 工程 30（TIA 26 + `create_engineering_project` + 图谱 3），
     26 个 TIA 工具全在。
2. **组合与解析**：`--dump-config` exit 0（1520 行；`default: leader`、两个 preset 行、
   宿主 `engineering-context` 带 `disabled: true`）；在**物化 profile 目录**里逐个 `import()`
   这 8 行，`name` / `inject` / `Config(...)` 全部按蓝图实参解析（含 `includeIngest:false`
   与 `write:false, edit:false`）。
3. **交付物**：两个包的 `pnpm pack` 产物都含 `lib/tools-entry.js`、`lib/runtime-service.js`
   与 `exports["./tools"]`（`-Mode pack` 那条验收链走得通）。
4. **实例**：`start-env.ps1` 起得来，`TiaOpennessV17Min.Controller` 子进程在（宿主行 apply 成功），
   启动日志无 preset 挂载报错。
5. **真实模型驱动的一次派发（2026-10-19，实测）**：在 `dsh-suite-env` 的 3092 实例里让 `leader`
   派发 `expert`，子 agent 自报的工具名**逐项等于**上面第 1 条算出的 21 个
   （git 12 + `working_directory` + `knowledge_schema`/`knowledge_query`/`read`/`read_image`/
   `glob`/`grep`/`send_message`/`interrupt_agent`），**没有**任何 TIA 工具、**没有**
   `knowledge_ingest`、**没有** `create_engineering_project`。
   会话头部出现"1 subagent"目录触发器，子会话标记为 **continuable**（带 token 数与耗时）；
   对**已结束**的子 agent 用 `send_message` 追问，宿主先回 `Message delivered to <id>`，
   随后子 agent 的结算通知作为新消息回到父会话 —— 续聊与回流都成立。
6. **暴露出来的两个真问题**（都在 live 跑第一次时炸出来，已修/已记）：
   - persona 里的 `{{cwd}}` **不是注册变量**，导致整轮失败
     （`unknown prompt variable "{{cwd}}" ... registered variables: provider, model`）。
     全局与两个 preset 的 persona 已改掉；机理记在根 `AGENTS.md` §1 第 5 条。
     这条**在本轮之前就存在**：`{{cwd}}` 是照抄来的，旧 `preset-suite` 同样会炸。
   - 子 agent 对"你有没有 TIA 或 git 写工具"答 **yes** —— 因为 git 的 12 个里含
     `git_commit`/`git_stage`/`git_checkout`/`git_stash`。**只读靠工具面保证这句话，
     目前对 git 不成立**。要么把 `@automation-suite/dsh-tool-git` 也拆成 `/tools` 行（第 5 处 vendor 偏离），
     要么接受"expert 能改 git"。

> **数字变更（D24，2026-10-19）**：图谱工具面新增 `knowledge_workspace`（本地工具，引擎无关），
> 两个 preset **都**声明了这一行，所以按 D23 的同一口径各 **+1**：`leader` **44**、`expert` **22**；
> 阶段 3 的四个下钻工具只给 `expert`（`includeDrilldown: true`），所以 `expert` 再 **+4 = 26**，
> `leader` 仍是 **44**。这是按 D23 的账目推出的（全局 13 + 该 preset 声明的工程行），
> **没有**重跑作用域链测量；上面的 43 / 21 是 D23 落地当次的实测记录，保留原样以便对照，不互相解释。

---

## D24 · 让"已有工程的 workspace 会话"查得到知识库：发现工具 + 可选 `db_path`，工具按 preset 最小化分发 ✅

**背景**：D20 定了库的位置、D19 定了 3 个工具，但**没有一条路能让模型知道该查哪个库**：
`knowledge_query` 的 `db_path` 是必填的绝对路径，而库路径只存在于会话记忆里 ——
`source/_dsh-engineering-context.json` 记工程身份与 `devices[]`，**不记 `dbPath`**
（族 2 `src/tools/create-project.ts` 的 `SourceIndexDocument`）。D22 删掉注册表之后，
"哪个工程"靠目录布局，库路径**没有任何工具能回答**。参照实现（`Mcp.Knowledge`）能 work 的原因是
**宿主把 `dbPath` 注入系统提示词**（它的 `SystemPrompt` 逐轮带 "Knowledge db: …"），而不是工具自己发现；
本仓没有那个宿主层，所以必须把这件事做成工具。

**决定**（用户 2026-10-19 拍板）：

1. **只在 suite profile 做与验收**，不装进日常 `desktop` profile。
2. **新增 `knowledge_workspace`**（本地工具，不经引擎）：读会话工作目录，回答"工程是谁、每台设备的库
   在哪、多大、什么时候写的、缺库时用哪个 `device_dir` 建"。**它声明自己的信封**，不复用引擎信封
   （引擎信封有 `operation`/`durationMs`，这里两者都不存在）。
3. **`knowledge_query.db_path` 改为可选**：恰好一个库 → 用它；零个 → `DB_NOT_FOUND`；
   多个 → `DB_AMBIGUOUS` 并列出候选。**零/多都是拒绝，绝不猜设备**；拒绝路径上引擎一次都不调用。
   相对路径按会话工作目录解析。
4. **工具按 preset 最小化分发**（延续 D23）：`expert` 拿全部下钻工具；`leader` 只留它真正需要的
   —— `knowledge_workspace` + `knowledge_schema` + `knowledge_ingest` + `knowledge_query`，
   深读一律派给 `expert`。
5. **实现位置的取舍**：下钻工具走 `/tools` 行；搜索类**先在 TypeScript 侧拼固定 SQL** 走现有 `Query`
   操作（零引擎改动），只有真正需要跨表复合的才加 C# 操作。理由：改 C# 要同时动协议白名单、引擎与 TS
   三处并重新提交 `engine/bin`，而 `knowledge_networks` / `knowledge_network_accesses` /
   `knowledge_search`(FTS5) 三张派生表**引擎早就建好了**（roadmap 第 226 行自己写着"还没有工具暴露它们"）。
6. **两阶段交付**：阶段 1+2（发现 + 提示）一次提交；阶段 3（预算改造 + 下钻工具）再一次提交。
   **新鲜度不在本轮**：它是 D13 第 4 步，仍未做；本轮只让报告如实给出 `modifiedAt` 与 `exportedAt`，
   并由 persona **禁止**"只凭库断言代码改了/没改"。

**后果**

- `knowledge_workspace` 是**第一个不依赖引擎**的工具：引擎没构建时它照常回答，其余三个仍以
  `engine_not_found` 失败 —— 这正好让"模型能自查为什么查不了库"。
- 提示词改动只落在 `preset-leader` 与 `preset-expert` 的 persona（全局那一行只对非 preset agent 有效，
  D23 已实测）；**不引入任何 `{{…}}` 变量**（AGENTS.md §1 第 5 条的事故）。
- 工具面数字**必须重测并回写**：D23 记的 leader 43 / expert 21 各自 +1（`knowledge_workspace`）。
- 库里没有 `knowledge` 目录是**正常状态**（还没建工程），工具报空报告而不是错误；
  索引损坏/陈旧只降级成 warning，仍然把磁盘上真实存在的库报出来。

**验证**：`packages/dsh-engineering-graph/test/11-workspace.test.mjs`（18 项）覆盖空 workspace、
单库、缺库、SQLite 旁挂文件、索引外的库、损坏索引、约定外的顶层 `.db`、解析的三种分支、
路径可携带化与大小渲染，以及两个工具体（含"拒绝时引擎零调用"）。工具面数字见 D23 的补充说明。

### D24 阶段 3（2026-10-19，同一决策的第二半）✅

**做了什么**

1. **四个下钻工具，全部走 `/tools` 行**（`expert` 用 `includeDrilldown: true` 全拿，`leader` 默认关）：
   - `knowledge_search`：FTS5 `knowledge_search` 索引（trigram，≥3 字符），短文本退化 LIKE；命中给
     `[kind] name (matchedIn) — snippet`，snippet 在 SQL 侧就 `substr` 到 240 字符。
   - `knowledge_block`：解析块名 → 属性 + 网段紧凑清单（索引 / 标题 / 语言 / 逻辑字符数），
     用来决定"读哪个网段"。
   - `knowledge_network`：一个网段的读写变量 + 逻辑**分块**（默认 3000，硬顶 6000，给
     `offset` / `nextOffset` / `hasMore`），续读是明确指令而不是让模型猜。
   - `knowledge_variable_usage`：READS/WRITES 边 + 逻辑文本 mention 合并，每行标 read/write/mention。
2. **实现位置**：TypeScript 拼**固定 SQL**，经现有 `Query` 操作执行 —— **零 C#、零协议白名单、
   `engine/bin` 未重发**。转义在 `src/drilldown.ts` 里集中做（`'` 双写、LIKE 的 `%_\` 转义、
   FTS 引号字面量），并且**拒绝含 `;` 的调用方取值**（引擎只接受单语句，否则整条被拒）。
3. **`knowledge_query` 的渲染预算化**：逐字段截断到 200 字符、整段 3500 字符预算、行渲染成**列名化的
   JSON 对象**；超出如实计数并给"用 `LIMIT`/`OFFSET` 翻页"的指引。**删掉了原先那句
   "其余在 `data.rows`"** —— 框架只把 `render` 文本交给模型，`data` 到不了它（D23 的实测）。
4. **本地信封抽成共享模块** `src/local-outcome.ts`：`knowledge_workspace` 与四个下钻工具同形
   （`ok`/`tool`/`summary`/`details`/`data`/`warnings`/`error`），**不含 `operation`/`durationMs`**
   —— 一个下钻工具可能发 3~4 次 `Query`，报"哪一次"都是错的。

**后果**

- 工具面：`leader` 仍是 4 个图谱工具（43/44 不变）；`expert` 从 3 个变 **7 个**（22 → **26**）。
  `docs/roadmap.md` §4 的"查询接口"由 🟡 转 ✅，"按需下钻尚未移植"这句话删掉。
- **没有引擎操作增加**：协议仍是 `GetSchema` / `Ingest` / `Query` 三个，`OPERATIONS` 未动，
  所以 `protocol.ts` 与 C# 的同步测试不需要改。
- 每个工具都自己限界，**不把"内容在 `data` 里"当作答复**；这是 DSH 只下发 render 的直接后果。

**验证**：`test/12-drilldown.test.mjs`（20 项）—— 转义与 `;` 拒绝、FTS/LIKE 分支与 kind 过滤、
`LIMIT n+1` 截断探针、clamp 边界、逻辑分块与越界取空、明细预算裁剪、四个工具的形状/拒绝/续读、
"解析失败时引擎零调用"、以及 `includeDrilldown` 的注册顺序与列名化渲染的长度上限。
包内合计 **104 项**全绿。

---

## D25 · 第一次真机复盘后的四件事：SCL 注释、长值读取、检查面、读源纪律 ✅

**背景**：2026-10-20 用真实工程（`CoolingCoupelleSWT2`，72 网络）跑了一次"查逻辑缺陷"的会话，
4 个会话合计 **19.7 M token**、3 个 expert 里 2 个被重启打断、只有 1 份报告交付。复盘
（会话 `session-f4c65979-…`；证据见下面各条）暴露了四类问题，本轮全部修掉。

**决定**

1. **SCL 注释不再当成可执行逻辑（引擎）**。Openness 把被注释掉的 SCL 语句放在
   `<LineComment>` 的 `<Text>` 里，注释标记只存在于元素名；`AppendStructuredTextElement`
   没有这个分支，于是整段注释被拼进源码、`StripSclComments` 无从识别，**整网注释的网络看起来像活代码**
   （本次 net 32 就是，直接导致一个假缺陷结论）。现在注释按行加 `//` 前缀，
   整网只有注释时 `logicStatements` 为空、另存 `logicCommented=true` + `commentedLogic=<原文>`。
   工具侧：`knowledge_network` 明说"no executable logic — the source is commented out"，
   `knowledge_block` 在列表里标 `COMMENTED OUT`。
2. **`knowledge_query` 能读长值**：新增 `max_field_chars`（默认 200，上限 3500）。原实现里 200 字符上限
   对任何结果生效，提示语却写"select one column to read a value whole"——**做不到**，
   实测 leader 因此改用 `substr()` 切片，34 次查询里 15 次花在手工分页一段逻辑文本上。
3. **主 agent 拿"检查面"而不是全量下钻**：`includeDrilldown` 由布尔改成
   `none | inspect | all`。`leader` 用 `inspect`（`knowledge_block` + `knowledge_network`），
   写 brief 时不必手写 SQL；`expert` 用 `all`（再加 search / variable usage）。
   旧的 `true`/`false` 仍然等价于 `all`/`none`。
4. **读源纪律（P1，policy 层）**：两个 preset 的 persona 都写死——
   - **不允许**为了回答程序逻辑问题直接读导出的 XML，也不允许对 `source/` 跑 `grep`/`glob`；
   - 只有图里**确实没有**的事（LAD 的触点/线圈连线、使能条件——翻译是语句级）才允许读，
     且必须先 `ask_user_question` 报上文件、精确行范围、缺的事实与理由，**用户批准后只读那一段**；
   - **默认相信图谱**：不得轻易断言"知识库不对"，更不得把数据质量警告广播给子 agent 或用户，
     除非用获批的 XML 片段证明了那一条；
   - 子 agent 的收尾必须带**覆盖清单**（自己负责的每个网络：读了/没读/为什么），主 agent 据此找漏网；
   - 主 agent 在**重启、长时间停顿或任何中断之后**必须先 `list_agents` 复核，**不得**在未复核时
     声称某条子任务"还在跑"（本次到收尾还以为两个已死的 expert 在跑）。

**后果**

- 引擎需要重建（`engine/bin` 随包提交）；SCL 网络的 `logicStatements` 可能变空、并新增两个属性，
  所以**旧库要重新 ingest** 才有这两个属性 —— 属性缺失时工具按"没有注释信息"处理，不会报错。
- 工具面：`leader` 图谱工具 4 → **6**（多 block/network），`expert` 保持 7；按 D23 口径
  `leader` 可见工具 **46**、`expert` 仍 **26**。
- "读 XML 要审批"仍是 **policy**，不是硬闸门：真要做成硬闸门，需要在宿主侧注册
  `tools/pre-execute` 策略对 `read`/`grep` 的 `source/**/*.xml` 拦截并转审批。
  本轮没做（成本与风险都更高），记在这里，避免下次以为已经拦住了。

**验证**

- 引擎：`--self-test` 通过；用真实块 XML 单独 ingest，确认 net 32 的 `logicStatements` 为空、
  `logicCommented=true`、`commentedLogic` 保留原文；其余 71 个网络不变。
- 包内 **110 项** `node:test`：新增"整网注释"与"字段预算"两类；`includeDrilldown` 的三档注册面
  （`none` 4 个 / `inspect` 6 个 / `all` 8 个）与旧布尔等价性；`knowledge_block` 的 `COMMENTED OUT` 标记。

---

## D26 · 第二次真机复盘：把数字说对、别轮询、别重复读 ✅

**背景**：2026-10-20 晚用另一个问题（`CoolingCoupelleSWT2` N50 的 DTR 与 VOC 门时序）复测。
结果比上一轮好一个量级（19.7 M → **6.06 M** token、258 → 103 步、XML 读取 88+31 → **0**、工具错误 4 → 0），
但暴露出四个问题，其中两个是**工具在说谎**而不是模型犯懒。

**决定**

1. **`knowledge_block` 报真实网络总数，不报分页大小**。原实现把 `shown.length` 当总数，于是
   模型看到 "50 network(s)"、加到 60、又加到 70（真实 72），并把 "60 networks" 写进给
   expert 的 brief、把 "all 70 networks" 写进交付文件。现在总数由**同一条语句**的子查询给出
   （`COUNT(*)` 与 `COUNT(commented)`），渲染成 `Networks: 50 of 72 (first page…)`，summary 用总数。
   这也回答了"要不要写进 manifest"：**不写** —— 总数是派生事实，DB 已经是唯一副本；manifest 会变成
   第二份、还要 TIA 插件去解析 XML 才能算。同语句 COUNT 是 0 额外往返、亚毫秒。
2. **截断必须写在第一行**。`knowledge_network` 原来只在明细末尾说"还有后续"，两个 agent 都读到
   6,000 字符就转去做别的（其中一个还在覆盖清单里自认 "first chunk"）。现在 summary 直接
   `PARTIAL 0–6000 of 93742`，并给一条可复制的 `NEXT: knowledge_network(block=…, index=…, offset=…)`；
   数据里另有 `partial: true`。**`max_chars=6000` 保持不变**：它是上限不是配额（短网络不会浪费），
   覆盖 94.9% 的网络一次读完，且结果仍在 Pruner 的 8192 之下。
3. **禁止轮询 `list_agents`**。8 次轮询全是 `[running]`，却花掉 **744 k token（leader 的 24.3%）** ——
   计费按请求不按结果字符。完成通知本来就会把消息投回来并开新一轮，所以"等"的正确做法是
   **结束本轮**（1 次请求），而不是轮询（N 次）。`list_agents` 只保留一个用途：重启/中断后确认
   子会话是否还活着。**定时提醒（automation）不解决这个问题** —— 到点也是一次新 turn，成本相同。
4. **并发子上限 = 2（硬限制，不是 persona）**。宿主的 `subagent` 行有 `maxActiveSubagents`（默认 8）
   与 `maxDepth`（默认 1），蓝图一直没覆盖；现在写 `maxActiveSubagents: 2`（一个主链 + 一个旁证）。
5. **brief 带"已读/禁读清单"，expert 先读 notes 工件**。本次 leader 读 29 个网络、expert 读 41 个，
   并集 47 → **23 个被两边各读一遍**（约 20–35% 的 expert 预算）。brief 必须列出已读的
   `(block, index)` 与一行结论，并说明"不要重读，除非你的结论依赖它"；expert 若被指向 notes 文件，
   先读文件再补未验证项。

**没做（有意）**：SCL 大块的结构级导航（REGION 偏移表）与"单网络分页熔断"留作后续。本轮把数据留下
供其设计：4550 个网络里 94.9% ≤6,000 字符，但 31 个（0.7%）>6,000，最大 83,742（`LAxisCtrl_Axis` N1）
—— 这类要靠导航，而不是整段分页。另：读 XML 的审批仍是 policy，不是硬闸门（见 D25 的后果）。

**验证**：包内 **111 项**全绿（新增"总数来自语句"与"PARTIAL/NEXT"两族）；蓝图 `--dump-config`
exit 0，`maxActiveSubagents: 2` 与三段新 persona 规则都在解析结果里。工具面没动，
所以 leader/expert 的工具数仍是 D23 的 46 / 26。

---

## D27 · 纯 SCL 块按 REGION 分段：段就是 network，读写与正文都按段落归属 ✅

**背景**：D26 记下的"SCL 大块的结构级导航（REGION 偏移表）"没有做，本轮把它做成真问题。
原因是数据侧的量级：真实工程（`PEI_SinoARP_SWT2`，1376 个源文件）里 **194 个纯 SCL 块中 192 个只有一个
CompileUnit**，也就是"一个 network 装下整块正文"；`LAxisCtrl_Axis` 的 N1 是 **83,742 字符**、514 条读写
（读 351 / 写 163），而工具一次只读 6,000 字符（**14 次调用**）且访问清单硬顶 200 条。模型既不知道该读哪一段，
也拿不到"这段读写了哪些 tag"，于是只能整段翻页——正是 D26 描述的那种"巨大失焦"。

**决定**（四条口径由用户拍定）

1. **`index` = 段序号**：纯 SCL 块不再按 TIA 网络编号，块内 1..N 连续编号即模型读的 `network_index`；
   `knowledge_networks` 的 `UNIQUE(block_id, network_index)` 不变，TIA 网络号另存 `tiaNetworkIndex`。
2. **嵌套 region 全深度展开**：任意深度的 `REGION` 都成段（父段只保留"自有正文"：第一个子 region 之前、
   子 region 之间、最后一个之后）。只切顶层时 `LAxisCtrl_Axis` 仍会剩 **56,801 字符**的单段，所以这条是必须的。
3. **无 REGION 的大块按语句边界切片兜底**：任何仍 > 6,000 字符的段，按 `;` 结束的语句边界切成
   `part (1/2)`…（控制结构深度 0 的边界优先，>`2×` 上限时强切）。实测 22 个 >6,000 字符的 SCL CompileUnit
   里 **19 个没有 region**，没有这条它们不会变好。
4. **父段自有正文单独成段**：读写归属按元素身份（一个 `Access` 只属于一段），不把父级代码算进子段。

实现上另有四条不成文但必需的规则：

- **按 CompileUnit 的语言判定，不按块语言**：`CoolingCoupelleSWT2` 是 72 个 CompileUnit 的 LAD 块，其中
  12 个是 SCL、2 个含 region —— 按块语言判会漏掉它们。LAD/FBD 路径一行未动（`segmentKind = 'network'`）。
- **`END_REGION` 后重复的 region 名必须跳过**：Openness 在开、闭两处各写一遍 `Blank + Text<名字> + NewLine`，
  不跳过就会把"刚关掉的 region 名"变成下一段的第一行（实测表现为一段叫 `Block info header` 的代码）。
- **新信息走节点属性、不加派生表列**：`segmentKind` / `regionPath` / `regionName` / `regionDepth` /
  `tiaNetworkIndex` / `enclosingControl` 都写在 `graph_node_properties`，读取面用相关子查询取。
  旧库缺这些属性时工具返回 `null` 并退化为"一块一网络"，不会因为少一列直接 SQL 报错（与 D25 同一模式）。
- **41% 的 region 开在 `IF`/`CASE` 内部**（实测 73/176），所以段正文经常是语法不完整的片段；
  `enclosingControl` 记下段起点处仍然打开的控制结构（`IF NOT tempEnable AND statEnableOld THEN`），
  工具渲染成 `Context: inside …`。没有这一行，模型会把半个 IF 当完整逻辑读——那是 D25 注释事故的同类陷阱。

**顺带修掉的三个渲染漏洞**（都在同一条 SCL 文本路径上，不修则"段落正文"仍然不可读）：

1. `<Constant Name="ZERO"/>` 与 `<PredefinedVariable Name="ENO"/>` 只有属性、没有文本，原渲染器把名字丢掉，
   于是 `IF frequency <= ZERO THEN` 变成 `IF frequency <=  THEN`、`ENO := TRUE;` 变成 ` := TRUE;`。
   现在两者都按名字渲染。
2. `<Comment>` 被渲染成 `/* … */`，但 `StripSclComments` 只认 `(* … *)`，于是纯文档段落会留下
   `/*` + `*/` 这 5 个字符，被当成"可执行逻辑"。现在剥离器同时认这两种块注释。
3. 段落外只含 `;` 或 `//-----` 分隔线的 run 不再产段：否则每个 region 间隙都会多出一行 1 字符的
   `Network 1`。正文里有文字的注释 run 仍然保留，region 外侧的文档不会丢。

**实测（同一份真实导出物，旧库 vs 新库）**

| 指标 | 旧 | 新 |
|---|---|---|
| 网络行 | 4,550 | **4,899**（module 295 / region 213 / part 133 / LAD network 4,258） |
| 块数 | 471 | 471（不变） |
| 最大 `logicStatements` | 83,742 | **7,561**（且只出现在 2 个 **LAD** 网络，本次未动） |
| SCL 段最大字符 | 83,742 | **5,809**（全部 ≤ 6,000，一次读完） |
| `LAxisCtrl_Axis` | 1 段 / 83,742 字符 | **103 段 / 最大 4,683**，首段 `HEADER`、次段 `ENABLE_FB / FALLING_EDGE_AT_ENABLE_FB` |
| 逐块"读/写变量并集" | — | 与旧库**完全相等**（0 个块有差异，无丢失无重复） |
| 重灌耗时 | — | 33–43 s / 1,376 文件 / 449 MB |

**模型面**：`knowledge_block` 每行变成 `[7] ENABLE_FB / FB_ENABLED (SCL region), 6,766 logic char(s)`，
`knowledge_network` 回 `Region:` / `TIA network:` / `Context: inside …`，读写只列本段变量。
同时把 `knowledge_block` 的网络清单预算从固定 900 字符提到 **3,500**：89 段的块用 900 字符只显示约 12 行，
即使把 `max_networks` 调大也不增加——那是"工具在说谎"，必须同批修。

**后果**：引擎需重建（`engine/bin` 随包提交，`pwsh engine/build.ps1`；本机 dotnet 在
`C:\Program Files\dotnet`，不在 PATH 上）；已有库要**重灌一次**（`knowledge_ingest` 是全量重建，
1376 文件约 30–45 s）才有段落信息；不重灌也能用，只是仍是"一块一网络"。旧库的 `index` 语义随之改变：
SCL 块的 `index` 从"TIA 网络号（恒为 1）"变成"段序号"，要追溯原网络看 `tiaNetworkIndex`。

**验证**：包内 **114 项**全绿（新增 `knowledge_block` 的 region/part 渲染、`knowledge_network` 的
region 上下文、以及 `test/13-scl-segmentation.test.mjs`：用真实引擎灌一个含嵌套 region、IF 内 region、
超大 region、region 外代码与纯注释 region 的块，断言 7 段、kind 序列、标题、`enclosingControl`、
每段 ≤6,000 字符与按段的读写归属）。fixture 增加 `SclRegions [FC11].xml`（`LGF_Impulse` 的
`<NetworkSource>` 逐字照搬），自检 crawler 计数 72 → **89 节点 / 198 边**。

**没做**：跨 REGION 的控制结构上下文（只报"起点处打开了什么"，不报"这一段关闭了什么"）；
`<Comment>` 的多语言正文仍按 Openness 原样拼出所有语言（文档段落会重复 2–6 份）。

---

## 待办验证清单（由以上决策派生）

| # | 待验证 | 来源 |
|---|---|---|
| 1 | V17 上 `FingerprintProvider` 的可得性与粒度 | D6 —— 🟡 **用户报告已在另一个代码库验证可用**（用户侧证据，不是本仓实测）；本仓首次真机跑 P2 时仍需留证据 |
| 2 | 导出物里的 id 在改名/编辑/重导/另存后的稳定性 | D7 |
| 3 | 以 min 为依赖被 std 复用时，插件行与控制器生命周期是否干净（一次会话） | D2 |
| 4 | ~~workspace 路径规则的字段级定义~~ → **已按 D22 重写**：[`packages/dsh-engineering-context/docs/PATH-RULES.md`](../packages/dsh-engineering-context/docs/PATH-RULES.md)（现行布局 `tia/` + `source/`；其 §10 是"已废止"清单） | D5 → B7 |
| 5 | ~~接口插件族的服务缝（服务名与接口面）~~ → **✅ 已定、已实现、已有消费者**：`engineeringAccess`（接口插件族 `src/access.ts` / 该包 D20），消费方是工程上下文插件的 `create_engineering_project`。**剩**：P2 的指纹消费仍未做 | D12 |
| 6 | 图谱 db 的具体路径（倾向 `_dsh-eng/<project-id>/`）+ 回写 `PATH-RULES.md` §2/§8 —— ⚠️ **需重新定**：`_dsh-eng/` 注册表层随 D22 删除，P2/P3 的状态路径待定 | D13（A10） |
| 7 | contentHash 兜底必须归一化（剥 `<DocumentInfo>`/`<Created>`）才可用作变更键 | D13 |
| 8 | 工程知识图谱插件取指纹的路径：消费工程上下文插件的变更集（默认）还是自己经接口插件族 `engineeringAccess` 服务 | D13（A10） |
| 9 | ~~DSH 按 agent 隐藏工具的确切机制（子 agent preset 如何排除操作层工具）~~ → **✅ 已查实并落地**：工具可见性 = 全局层 + 祖先层逐层过 `admits`；方案 A 拆 `/tools` 行 + 两个 preset，见 **D23** | D16（B16） |
| 10 | ~~工程知识图谱插件把 12 个文件拍平到单一命名空间后是否撞名~~ → **✅ 已验证无撞名**（`dotnet build` 0 error / 0 warning，37 个顶层类型无重名） | D17 |

---

## D28 · LAD 逻辑与网络"脱钩"的回归：修 `#segmentIndex` 键 + 给引擎自检加一条守卫 ✅

**背景**：2026-10-23 的会话（`session-b788de08…`，工程 `SWT2_PEI_FJib_Wait`）里，expert 报告
"LAD 网络在图谱中只有读写集、无逻辑文本，故网络逻辑按你的指示读导出 XML 对应片段"。用户指出这与设计
不符——LAD 逻辑本应转写成类 SCL 文本存在 `logicStatements` 里。

**核实**：用当时的 `engine/bin` 对**同一份** XML 重新 ingest：
`knowledge_networks` 里 **60 个 LAD 网络全部 `logic_statements` 为空**，14 个 SCL 里 10 个有文本。
而 2026-10-20 用旧引擎对同一份 XML ingest 时 LAD 是有的。⇒ **不是模型误读，是引擎回归**。

**根因**（D27 引入）：D27 把"网络 ↔ 译文"的连接键从 `compileUnitId` 改成
`{compileUnitId}#{segmentIndex}`，两侧各自生成：

- `ProgramSemanticReference.ProgramNetworkRecord.LogicKey` = `{CompileUnitId}#{SegmentIndex}`，LAD 的
  `SegmentIndex` **恒为 1**；
- 翻译侧 `LogicNetwork.Key` 在没有显式 key 时回落到 `{compileUnitId}#{networkIndex}`，而 `networkIndex`
  是**块内网络序号**（1..72）。

于是 LAD 网络的键永远对不上（`3C#4` vs `3C#1`），**逻辑一条都不落库**；SCL 段落因为显式传了
`segment.Key` 所以正常。这个回归**不动任何节点/边计数**，crawl 与"节点数"断言全绿，只有读库的人能发现。

**决定**

1. 翻译侧回落键改为 `{compileUnitId}#1`（LAD/FBD 网络恒为单段），并把"为什么不是 networkIndex"写进注释。
2. **引擎 `--self-test` 增一条守卫**：ingest 后查
   `SUM(language='LAD')` 与 `SUM(language='LAD' AND logic_statements 非空)`；有 LAD 网络却一条逻辑都没有
   就 `[FAIL] LAD logic`。包内 `test/04-engine.test.mjs` 同时断言 `[ok] LAD logic: n/m` 存在且 n>0。
   —— 这条正对着本次回归的形态：**计数不变、内容为空**。
3. 已建的库**必须重新 ingest** 才能拿回 LAD 逻辑（本次受影响的正是 `SWT2_PEI_FJib_Wait` 的库）。

**验证**：重建引擎后，同一份 XML ingest 得到 LAD 60 个网络、仅 12 个无逻辑（空/注释网络，与 SCL 的
4/14 同构），net 4 / net 50 的 `logicStatements` 与转译文本一致；`--self-test engine/fixtures` 输出
`[ok] LAD logic: 7/9`；包内 **128 项**全绿（04-engine 的新断言计入其中）。

**教训**：引擎自检原先只断言"节点/边不为零"，对"内容为空"完全盲。凡是"两处各自生成同一个键"的地方，
都需要一条**内容级**断言，而不是计数级。
---

## D29 · 工具与规则必须成对：expert 补 `ask_user_question`，并把"空结果"与"能力缺失"分开 ✅

**背景**：D28 的回归被定位后，复盘发现它不是唯一的问题。2026-10-23 的会话里还有两处制度性缺陷：

1. **规则没有可执行的工具**。D25 规定"读 XML 前必须 `ask_user_question` 取得用户批准"，但
   `expert` 的 preset 里**没有这个工具**（实测 15 个工具，`ask_user_question` 不在其中）。子 agent
   因此在推理里写下了 "the system prompt says ask via ask_user_question ... but I have no
   ask_user_question tool"，然后按 brief 的"授权"读了 XML —— 规则与工具不成对，规则就被绕过。
   对照：`auditor` preset 本来就有 `ask_user_question`，说明这个工具在 preset 作用域里可用。
2. **把一次空结果当成了工具的性质**。leader 在 brief 里写"LAD 网络在 knowledge_network 里只有读写
   变量清单、没有逻辑文本"，于是三个子 agent 都绕开图谱去手写解析 FlgNet。真实原因是引擎回归
   （D28），而**这句话本身**把一次空结果提升成了对工具的断言。

**决定**

1. `preset-expert` 增加 `- id: expert-ask-user / name: '@deepseek-ai/dsh-tool-ask-user'`。
   `expert` 声明工具 14 → **15**，可见工具 15 → **16**。
2. `expert` 的 persona：读源审批只走 `ask_user_question`；**工具失败或被拒绝时不得读**，只能把该事实
   标为 unverified 并在收尾说明还需要什么；并写明"委派 agent 说'可以读 XML'**不构成**用户批准"。
   同时把"你没有通向用户的通道"改成"`ask_user_question` 只用于读源审批，不要用它问项目问题"。
3. 两个 preset 都加一条**空结果规则**：某个对象没有内容，只是**这个对象**的事实，不是工具的性质；
   不得把"工具做不到 X / 图谱没有 Y"写进 brief 或结论；若怀疑系统性为空，先用同一个工具读一个已知
   非空对象，再陈述观察到的事实。leader 的 persona 里附上了 2026-10-23 的实例作为反面样本。

**验证**：蓝图 `--dump-config` exit 0，`id: expert-ask-user` 与三段新规则都在解析结果里；
物化 profile 已同步。这是一次纯 policy/preset 改动，工具代码与引擎未动，包内测试不受影响
（graph 128 项仍全绿，见 D28 的修复提交）。

**教训**：写进 policy 的每一步都必须先问"执行它的 agent 有没有这个工具？"；反过来，给 agent 一个
"归因工具"的断言（"工具做不到 X"）必须有复核路径，否则一次空结果会污染整条委派链。
## D30 · 版本管理必须真的派出去：`auditor` 作为子 agent 可用 + sync/commit 两步 + lead 不再握慢工具 ✅

**背景**：2026-10-23 的现场会话（`session-b788de08`，3 h 43 min / 12 轮）里，用户发现
"新增的 Auditor 从没被调用过"：创建工程、三次提交、两次差异分析全是 `leader` 自己做的。
复盘（同一份会话记录）定位到四条结构性原因，没有一条是"模型忘了"：

1. **调用路径不存在**：`subagent` 的 `agent_preset` 枚举只有 `expert`——`auditor` 根本不是可派的
   子 preset，只是"用户手动开新会话时可能选中"的一个 session preset；而 leader 的系统提示词里
   `auditor` 出现 **0 次**。
2. **职责被 persona 抢走**：leader 原文写着 "fingerprint and version it, run the git tools … None of
   that is delegated"，与 auditor 的 charter（owns the baseline / drift / sync / commit）直接矛盾。
3. **职责被工具吸干**：`create_engineering_project` 自己就建库 + 提交基线，`project_sync` 自己就
   扫描 + 导出 + **提交**。auditor 剩下能干的只有"决定何时调用"，而 leader 顺手就调了。
4. **就算派了也交不出差异**：auditor 没有 `project_diff`、没有 git，charter 还禁止它读 XML ——
   用户期望的"差异分析"按章程不属于它。

同一会话里还暴露两个次生问题：**审查被做成了提交**（用户说"你看看是否成立"，leader 先
`compile_plc` 再 `project_sync(dry_run:false)`，结论还没出口改动已经进历史）；以及**提交信息无语义**
（`project_sync` 没有 message 入参，三个提交全是 `sync: Sino_PEI — 1 changed, …`，`git log` 无法回溯）。

**决定**

1. **`auditor` 成为可派的子 preset**：`tool-subagent` 的 `allowedAgentPresets` = `[expert, auditor]`
   （默认仍是 `expert`）。它仍可由用户直接开成会话——两种入口共用同一份 preset。
2. **版本工作流只有 auditor 有**：`@automation-suite/engineering-context` 拆成三个入口——
   `.`（create/status/sync/commit）只挂 `auditor`；`/diff` 挂 `auditor` + `expert`；新增
   `/status`（只有 `project_status`）只挂 `leader`。`knowledge_ingest` 随图谱行一起从 leader 移走
   （auditor 用 `includeIngest: true, includeDrilldown: none`）。leader 保留 TIA 26 + git 12 + 图谱检查面 5
   + `project_status` 1 = **44** 个自有工具；auditor **18** 个；expert 不变（15+1）。
   ⇒ 这条是**结构性**的：不是"leader 应该少干"，而是"leader 干不了"。
3. **sync 与 commit 分成两步**：`project_sync(dry_run:false)` 只写 SOURCE 与账本、返回
   `pending.paths` + `pending.suggestedMessage`，**不提交**；新增 `project_commit(message, dry_run)`，
   `message` 必填（空消息被拒，`invalid_commit_message`），默认只给计划，提交时由插件追加
   `Tia-Op` / `Tia-Checksum` / `Tia-State` trailer。没有账本时拒绝（`not_synced`）。
   选两步而不是加一个 `commit:false` 开关：状态里原本就有 `nextAction: commit`，脏树是**一个状态**，
   提交是**一个动作**；一个工具同时"写树 + 写历史"永远无法在两者之间停下来给人看。
4. **提交信息由 auditor 生成、用户确认后落库**：auditor 的路径是 `sync` → `project_diff(to:"WORKTREE")`
   → 起草信息 → 经 leader 问用户 → `project_commit(dry_run:false)`。
   **子 agent 没有 ask_user answerer**（宿主只为 root agent 提供，`dsh-user-questions` 的注释
   写明"an owned child has no human answerer and would block forever"），所以确认只能经 leader 中转；
   auditor 的 `ask_user_question` 只在它作为顶层会话时有用。persona 把这条写死，避免"派出去就没人问"。
5. **XML 编辑纪律写进 leader persona**：只改目标块**自己**导出的 XML；禁止拿 A 的导出整块改名覆盖 B
   （包括"先证明两者相同"这条捷径）——`import_blocks(override)` 换的是整块，任何未枚举的差异都会
   跟着进去，而 `project_diff` 看不出来。

**后果**

- `leader` 的派发文案必须明确"何时派、派给谁、返回值怎么用"，否则工具拿掉了它只会说"我没有这个工具"。
- 决策里新增一条跨角色的确认链路（auditor → leader → 用户 → leader → auditor）。它多一次往返，
  换来的是"提交前一定有人看过差异"。
- `project_diff` 的入口注释与测试反了：原先断言"Auditor 必须**没有** diff、Leader 必须有"，现在反过来。

**验证**

- 包内 **116 项**（原 110 + 新增 6 项 `project_commit`：计划不写盘、只提交设备目录、无账本拒绝、
  空消息拒绝、trailer 不重复、干净树不报错）；全仓 `pnpm -r test` 全绿（TIA 101/102、
  git 51、上下文 116、图谱 128、ui-plc-source 47、ui-tia-console 22）。
- 蓝图 `--dump-config` exit 0：`leader-engineering-status` 存在、`leader-project-diff` 消失、
  `auditor-project-diff` / `auditor-graph-tools`（`includeIngest: true, includeDrilldown: none`）出现，
  `tool-subagent.allowedAgentPresets` 含 `auditor`。
- 行数基线更新：web+patch **1863 → 2003**；物化 profile **1896 → 2036**（增量全部是 persona 文本）。

> **补记（2026-11-02，`@automation-suite/ui-versions` 落地后）**：上面这三条是 D30 当时的值，不再是最新数。
> 上下文包的测试此后涨到 **128 项**；新增的 `@automation-suite/ui-versions` 再加 **15 项**。现在全仓是
> TIA 102（101 通过 / 1 跳过）、git 51、上下文 128、图谱 128、ui-plc-source 47、
> ui-tia-console 22、ui-versions 15。行数基线也已重测为 **1177 / 1884 / 1912**
> （官方 web / 叠加本蓝图政策层 / 物化 profile），权威表仍以根 `AGENTS.md` §4 为准。

**未做（下一步）**

- 真机链路未跑：需要重启 App，让 leader 对一次 `project_sync` 派 auditor，并观察
  "sync → diff → 问用户 → commit"四步真的按顺序发生。
- `compile_plc` 仍在 leader 手里（编辑环的一部分，且 TIA 工具行没有按工具裁剪的配置项）。
  如果实测 compile 成为主要阻塞，再给 TIA 包加一个只含 `compile_plc` 的入口行。

---

## D31 · 接口插件族不拆包：能力写在一个包里，由 preset 装配 ✅

**背景**：D1 定了能力按「能力范围」划分，D2 曾倾向"一档一个包（min/std/pro）"，并把
"内核包 + 能力包"留作后备。2026-10-23 评估了第三种做法（base + online + hardware 多包叠加），
判断如下：

- **能力边界在控制器，不在包**：`packages/dsh-tia-openness-v17-min/src/protocol.ts` 的 `OPERATIONS`
  与 `packages/dsh-tia-openness-v17-min/controller/Protocol.cs` 的 `OperationCatalog` 是双份白名单，
  控制器用 `switch` 分派、未知操作直接 `unsupported_operation`。新增在线/硬件操作**必须重编控制器**，
  而控制器只能由一个包拥有（一个宿主进程只允许一个控制器 / 一个 TIA 会话，见
  `packages/dsh-tia-openness-v17-min/src/runtime-service.ts` 顶部注释与 D2 的硬约束 1）。
- **DSH 里"安装"不等于"暴露"**：工具可见性由 preset 声明的行决定；bundle 的 patch 只能把行插到
  宿主面，会被所有 agent（含子 agent）继承。所以"按需安装能力包"仍要改 profile/preset 才生效，
  相对"单包多行 + 行内开关"没有额外表达力。
- 当前分发是 profile + tarball（[`distribution.md`](distribution.md) §2 方案 A），"装哪些能力"
  本来就已经由 profile 表达。

**决定**：

1. **接口插件族维持一个包**（`@automation-suite/tia-openness-v17`）。在线、硬件组态等新能力**都写进这个包**，
   不新增 `-std` / `-pro` / `-online` / `-hardware` 包。
2. **能力的选择单位是「Loader 行 + 行内配置」，由 preset 决定**：每个新能力必须能作为独立的
   行入口（`./tools/...` 子路径导出，或同一行里的配置开关）被声明；没被某个 preset 声明，
   该能力对该 agent 就不存在。默认只给 `leader`；在线/硬件属高危面，`expert` 不继承。
3. **档位（min/std/pro）不再是包或版本单位**。若仍要对外表达"档"，只能作为 profile 配方或
   文档里的能力清单（例如 `std = 基础 + 在线`），不落成包。D1 的**维度**仍然有效，
   它用来给能力分组，不再用来切包。
4. **能力边界靠包内结构强制**：每个能力一个目录 + 一个行入口 + 一组 operations + 自己的
   skill/文档；共享逻辑（`runOperation`、canonical envelope、写后验证）下沉到 `src/core/`，
   不允许 `tools.ts` 继续长成单文件（现在 117 KB / 26 个工具）。覆盖矩阵仍是一份（一个包），
   但按能力分节。

**后果**：

- D2 的"一档一个包"作废；D2 的两条硬约束**自动满足**：一个 profile 里只有这一个包，
  天然只有一个控制器；协议与骨架也不再需要跨档复用。
- 新增能力的固定动作 = 控制器新操作（TS/C# 双白名单 + 矩阵同步）+ 新行或配置开关 + preset 声明 + 文档。
  没有 peer 依赖、协议版本协商、缺 base 静默失效这些多包成本。
- **代价**：能力在物理上不可分离（装了就在），"危险能力未安装"不成立，真正的安全边界只有
  "行 + preset"；控制器必须保持单个 fat 二进制。
- **重审条件**（满足任一条再考虑拆包）：对外发 npm 且需要能力独立发版；出现第三方/他人独立维护的
  能力；需要"装 = 知情同意"的物理隔离（且愿意同时拆 C# 程序集）；单包构建/测试时间成为瓶颈。

**验证**：本轮只落文档，不改代码。下一个能力（在线或硬件）的验收要求：声明该能力行的 preset
（`leader`）在工具面里看得到、没声明的 preset（`expert`）看不到；`--dump-config` 里该行与
配置可读。这条与 D23 的"按 preset 分发"是同一套机制，不是新增机制。

---

## D32 · `dsh-opencode-go` 升到 0.1.24：内置表 + 元数据磁盘缓存，模型可用性不再取决于 models.dev 抖动 ✅

**背景**：2026-11-04 白天，本地 3095 与桌面 3082 都出现同一句失败：

```
opencode-go model "deepseek-v4.1-flash" is advertised but cannot be configured:
no usable configuration was found for this OpenCode Go model; refresh the model list to retry
MODEL_METADATA_UNAVAILABLE
```

逐条实测后的结论：

- **网关侧没问题**：`GET https://opencode.ai/zen/go/v1/models` 无需鉴权、200、28 个 id，含
  `deepseek-v4.1-flash` —— 这就是报错里 "advertised" 的来源。
- **插件 0.1.15 的模型配置只来自** `https://models.dev/api.json`（它的内置表来自
  `@earendil-works/pi-ai@0.85.1`，那里只有 `deepseek-v4-flash`，**没有**带点号的 4.1），
  而且**没有落盘缓存**，只有进程内存。
- 那个文件已涨到 **~6 MB**，抓取超时却写死 **30 s**（`METADATA_FETCH_TIMEOUT_MS`）。本机线路上 HTTPS
  常常 TTFB 20–60 s 甚至直接断流（同一条线路上 `registry.npmjs.org` 的 1.2 MB 包 1.2 s 下完，可排除
  "整网坏了"）：连续 5 次直连全部失败（3× 32 s 超时 + 2× 10.5 s 连接超时），成功那次 **23.4 s / 5,957,478 B**。
- 于是**新进程**几乎必然抓不到元数据，而**旧进程只要曾经抓到过就能靠内存继续跑** —— 这正是
  "3082 好用、3095 报错"的真正原因（3082 是 10-28 起的常驻进程，11:13 还成功抓过一次）。

**决定**：两个 profile 的 `dsh-opencode-go` 都从 `0.1.15` 升到 **`0.1.24`**（蓝图与桌面 profile 同版本）。

1. `0.1.24` 的**内置表自带** `deepseek-v4.1-flash`（协议 / baseUrl / 1M 上下文 / 384k 输出 / 思考档），
   模型能不能用不再取决于 models.dev 是否抓得到；
2. 它把抓到的元数据**缓存到磁盘** `<DSH_HOME>/cache/dsh-opencode-go/models.dev.api.json`
   （带 ETag，走条件请求），一次成功就够重启后继续用；
3. **代价**：提供方 ID 从 `opencode-go` 改成 `dsh-opencode-go`（上游 0.1.16 起的行为）。连带必改项：
   `profile/dsh-automation-suite/cordis.patch.yml` 里 `agent-default-model.provider`（已改）、桌面 profile
   同名行（应用已自行回写）、旧会话里存的 `provider: opencode-go` 需要重选一次模型。插件 patch 的
   **行 id 仍是 `opencode-go`**，所以 `- id: opencode-go` 的 `modelVisibility` 覆盖不受影响。

**后果**：

- 同步改了：蓝图 `package.json`、根 `pnpm-lock.yaml`、根 `README.md` / `README.en.md` 的版本表述、
  本蓝图 README 的「公共插件」一节、`cordis.patch.yml` 的 provider 行与注释。
- 回退：版本号与 `provider:` 一起改回 `0.1.15` / `opencode-go`，`dsh plugin install` 后重启，约 2 分钟。
- **仍未做**：App 升到 `0.2.1-rc.5` + 插件升 `0.2.0`。0.2.0 要求宿主 ≥ rc.5 且重写了设置/用量面，
  属于独立任务，要连带重新生成 preset 与重测行数基线（见 AGENTS §1、§4）。

**验证**（实机，2026-11-04）：

- 3095（`%USERPROFILE%\dsh-automation-suite-home`）：`dsh plugin install` → `0.1.24`；
  `start-env.ps1 -Restart` 的启动日志无 `entries did not activate`；选择器里 `DeepSeek V4.1 Flash` 可选，
  实测 `just reply hello` → `hello`，`Completed in 4s`（38.3K tok / 1500 tok/s）。
- 3082（`%USERPROFILE%\.dsh`）：同法升级后重启，会话即以 `dsh-opencode-go/deepseek-v4.1-flash` 继续。
- 两个 home 的 `cache/dsh-opencode-go/models.dev.api.json` 均已生成（235 个 provider、opencode-go 37 个
  模型，`deepseek-v4.1-flash` 的 `limit.context = 1,000,000`）。

**顺带记一个坑**（不是本仓代码，但会让整套环境"看起来坏了"）：3095 的会话目录里出现过一个
`session-1b633084-…/session.v4.jsonl`，**内容是 zstd 压缩、扩展名却是 `.jsonl`**。启动时
`@deepseek-ai/dsh-session-persistence-jsonl` 报 `encodingMismatch`，`workspace` 整层起不来，连带
`session-controller` / `workspace-controller` / `schedule` / `ui-deliverables` 全部停在 `pending` ——
界面症状是"模型选择空白、发消息没反应"，和模型配置问题长得完全不一样，容易误判。
处理：把那个会话目录整体挪出 `sessions/`（本次挪到 `<home>/sessions-quarantine/`），**不要删**。

---

## D33 · 图谱引擎升 net10 + 发布包自包含：用户不再为一个插件装 .NET ✅

**背景**：引擎最初选 `net8.0` 是**工程上的顺手**，不是硬约束 —— 它不依赖 Siemens 程序集，
`Microsoft.Data.Sqlite` 8 能在 net8 上通过 SQLitePCLRaw 加载原生 `e_sqlite3`，而且 net8 支持
文件级命名空间与 `LangVersion latest`（D17/D19）。但发行版把它推向用户后，这个选择变成部署问题：

- TIA Portal V17 只提供 **.NET Framework 4.8**，不提供 .NET 8/10；DSH 运行时只带 Node。
- 机器上装了 .NET 10 也不能让 `net8.0` 的 framework-dependent apphost 默认跨大版本运行。
- .NET 8 LTS 于 **2026-11-10** 结束支持。

**决定**：

1. 引擎目标框架改为 **`net10.0`**，`Microsoft.Data.Sqlite` 用 **10.0.14**（配套 SQLitePCLRaw 10）。
2. **发布包里的引擎是 self-contained win-x64 单文件**：`scripts/build-distribution.mjs` 用
   .NET 10 SDK `dotnet publish -r win-x64 --self-contained true -p:PublishSingleFile=true`
   （压缩单文件，约 38.9 MB）打到临时 staging，再 `pnpm pack`；**仓库里的 `engine/bin/`
   仍是 framework-dependent 的开发/测试构建**，不提交自包含产物。
3. 用户不需要安装任何 .NET；`doctor.ps1` 不再检查系统 .NET 版本，而是直接跑
   `EngineeringGraph.Engine.exe --self-test`（覆盖原生 SQLite 加载）。
4. 维护者构建引擎/发版需要 **.NET 10 SDK**（本机可装在 `%USERPROFILE%\.dotnet10`，
   `build-distribution.mjs` 会自动找它，也可 `--dotnet <path>`）。

**验证（2026-11-07）**：

- 临时副本 net10 构建 **0 warning / 0 error**；`--self-test` 的 SQLite 往返通过。
- 用 `engine/fixtures` 跑完整自检：8/8 文件、87 节点 / 192 边，ingest/query/LAD/read-only/
  incremental update/removal/atomicity 全通过。
- 单文件自包含产物（未设 `DOTNET_ROOT`）同样通过上述自检；发布 tarball 里只有
  `engine/bin/EngineeringGraph.Engine.exe`（38.9 MB）。
- 全仓 `pnpm -r test` 通过（graph 128 项，ui-changes 48 项）；v0.1.5 发布物安装后
  `doctor.ps1` 的图谱项为 `self-test: OK`。

**回退**：`TargetFramework` 改回 `net8.0`、`Microsoft.Data.Sqlite` 改回 `8.0.0`，并去掉
`build-distribution.mjs` 的 self-contained 分支；回退后用户必须自己装 .NET 8，且该运行时已 EOL。

---

## D34 · TIA 操作的 Todo 清单：政策负责"怎么写"，插件负责"漏写时也有" ✅

**背景**：2026-11-07 的用户反馈——输入框上方的 Todo 面板**很少出现**；偶尔出现了，列了几个任务，
状态又更新不及时，活干完了某项还在转。根因不在面板本身：它读的是会话 `todos` 投影，
只有模型调用 `todo_write` 才会出现，而发行版的 persona 此前没有任何 Todo 纪律；模型写了之后，
也没有规则要求它在工具返回的同一轮把对应项改成 `completed`。

宿主的 todo 工具是**单 owner、整表替换、无读回工具**（`@deepseek-ai/dsh-tool-todo` README），
所以本仓能动的只有两处：给模型的规则（persona）与宿主侧的事件观察（插件）。核心 Web 面板
（`dsh-client-ui-conversation` 的 `TodoPanel`）不归本仓，不能改。

**决定**：两层，所有权分开。

1. **政策层（persona）**：`preset-leader` 与 `preset-auditor` 各加一段 “Todo protocol”：
   - 第一次 TIA 操作前用 `todo_write` 写出完整计划，任务名 `TIA · <tool_name> · <object>`
     （派发用 `TIA · auditor · <operation>`）；
   - 操作前标 `in_progress`、结果到达的**同一 assistant step** 标 `completed`；
   - 派发的版本操作在 `subagent` 前标 `in_progress`，auditor 的结果消息到达才结束；
   - 失败项只在重试期间保留 `in_progress`，否则 `（失败）` + `completed`，不许死转。
2. **兜底层（`@automation-suite/tia-todo-bridge`）**：宿主面一个 Loader 行，不注册工具/服务，
   监听 `tools/execute` / `tools/post-execute` / `session/event`：
   - 模型没有清单（或清单由本插件创建）时，为 32 个**改状态或耗时**的 TIA / 版本操作补一行
     `in_progress`，工具返回改为 `completed`（失败加 `（失败）`）；
   - 模型一旦自己写了清单，**完全不改**；本轮所有权归模型，插件只在下一轮重新判断。
     若模型清单里对应项在操作返回时还没 `completed`，插件只发一条 model-visible 的
     settlement notice（`source.kind = 'tia-todo-bridge'`）要求它立即 `todo_write`，仍然不动清单；
   - 纯查询（`project_info` / `list_plc_objects` / `controller_status` / `knowledge_query` …）
     不建项；`subagent` 不建项（它立即返回，真正的等待由 persona 的派发任务承接）。

**为什么不用"自动写模型清单"的做法**：那会覆盖模型的整表计划，模型下一次 `todo_write`
又会把自动项冲掉，形成来回覆盖。兜底只在没有模型清单时接管，模型写了就退出，所有权是单向的。

**为什么不做成 UI 插件**：面板与投影都在宿主核心；本仓能读到的是 `session/event` 与工具流水线，
写入 `todo/write` 就是宿主投影的合法输入。新增一个客户端面板会与核心 Todo 面板并存，反而更乱。

**后果**：

- 新增包 `packages/dsh-tia-todo-bridge`（`bridge.ts` 纯状态机 + `index.ts` 接线 + 18 项单测），
  并登记进蓝图 `dependencies` / `dsh.profile.bundles` 与根 `pnpm-lock.yaml`。
- persona 只改 `preset-leader` / `preset-auditor` 两处 block scalar（全局 persona 与非 preset agent 不受影响）。
- 新增的 todo 事件是 `todo/write`（宿主已知事件类型），不新增会话事件、不改会话格式。
- 兜底项不进入模型上下文：模型看不到插件写了什么，下一次 `todo_write` 仍按自己的计划整表替换；
  只有“模型自己清单里的对应项还没完成”时，插件才附带一条 settlement notice。

**验证（2026-11-07）**：

- `node node_modules/typescript/bin/tsc -p packages/dsh-tia-todo-bridge` 通过；
- `node --test --test-reporter=spec "packages/dsh-tia-todo-bridge/test/*.test.mjs"` 18/18 通过；
- 单测覆盖：无模型清单时建项并结束、模型清单不被改写、失败后缀、两个操作各自结束、
  纯查询不建项、`turn/start` 重置、重复操作内容去重、`stateFromLog` 重建。

**回退**：从蓝图 `dependencies` / `bundles` 删掉该包并重跑 `pnpm install --lockfile-only`；
persona 里删掉两段 “Todo protocol”。插件与政策互不依赖，可单独回退。

---

## D35 · 目录选择器固定为应用内浏览：不再弹 Windows 系统文件夹对话框 ✅

**背景**：2026-11-08 的用户反馈——官方 DSH 桌面 app 里点 "Add workspace" 弹的是应用内
"Select Workspace Directory"（Miller 两列 + New folder / Show hidden files / Open），
而本发行版（含它的 WinForms/WebView2 壳）点同一个按钮弹的是 Windows 系统文件夹对话框。
用户希望统一成前者。

**根因**：上游 `@deepseek-ai/dsh-web-app` 的 `directory-picker` 行是
`@deepseek-ai/dsh-host-directory-picker-auto`：它在启动时**采样一次宿主**，然后运行时挂载
`native` 或 `browse` 两个后端之一（连各自的浏览器半边一起挂）。判定表（`resolve.ts`）：

| 条件 | 后端 |
|---|---|
| `trustedHosts` 里有一条非回环 authority | `browse` |
| bind host 不是回环 | `browse` |
| `SSH_CONNECTION` / `SSH_TTY` 存在 | `browse` |
| darwin / win32 | `native` |
| linux 有 zenity/kdialog + 显示器 | `native` |
| 其它 | `browse` |

本发行版（以及壳）连的是 `127.0.0.1`、非 SSH、win32 ⇒ 必然解析成 `native` ⇒ 系统对话框。
官方 app 那边看到 `browse`，通常是因为它所在的 profile 装了远端访问类插件
（`trustedHosts` 出现非回环 authority），判定直接走 `browse`——不是"官方 app 更特殊"。

**决定**：在蓝图 `cordis.patch.yml` 里**钉死 browse 这一对**，不跟随宿主情况漂移：

```yaml
- id: directory-picker
  disabled: true

- insert:
    - id: directory-picker-browse
      name: '@deepseek-ai/dsh-host-directory-picker-browse'
    - id: directory-picker-browse-surface
      name: '@deepseek-ai/dsh-client-ui-directory-picker-browse'
```

这正是 `-auto` README 写明的 swap 点（"Pinning an interaction is not a config field here:
compose the `-native` or `-browse` row directly"），不是绕开上游行为。关掉 `auto` 行而不是
给它换 `name`，是因为 **patch 对已存在的行做 name 校验**：改 `name` 会以
`patch: name mismatch for "directory-picker" (expected "@deepseek-ai/dsh-host-directory-picker-auto",
got "@deepseek-ai/dsh-host-directory-picker-browse"), skipping` 被整块跳过——界面照旧、且不报错。

`-browse` 是双面的：宿主后端（`directoryPicker/list` + `directoryPicker/createDirectory`）
与浏览器半边（填 `ui-workspace` 的两个目录槽）必须**成对**声明；只插后端时
"Add workspace" 点了没有任何反应。

**为什么不改成全局默认（或改上游）**：`auto` 的 native 分支在"本地有人坐在机器前"时体验更好
（系统对话框有收藏夹、网络位置），但它无法服务远端浏览器；本发行版的宿主是壳里的
WebView2 与终端里起的 `dsh web`，两者都是回环，"本地有人"这个前提并不可靠。所以按发行版
自己的产品取向固定 browse，而不是改上游默认。

**验证（2026-11-08，DSH 0.2.1-rc.2）**：

- `dsh --profile web --patch profile/dsh-automation-suite/cordis.patch.yml --dump-config`：
  `directory-picker` 行带 `disabled: true`，并出现 `directory-picker-browse` /
  `directory-picker-browse-surface` 两行（全新 `DSH_HOME`，2091 → 2098 行，+7）；
- 按蓝图在全新 `DSH_HOME` 里物化并起服务（`scripts/start-env.ps1 -SkipBuild -NoOpen -Port 0`），
  用 Playwright 打开带 token 的地址、点侧栏 ADD 按钮：弹出应用内 "Select Workspace Directory"
  （Home / AppData / … / New folder / Show hidden files / Cancel / Open），截图与用户给的样式一致；
- 同一次里 `dsh --profile dsh-automation-suite --dump-config` 2162 行（16 个插件行），
  行数基线已按新值更新到根 `AGENTS.md` §4；
- **安装器那条路也验过（这才是"桌面版装完就是应用内对话框"的证据）**：
  `node scripts/build-app-layer.mjs --version 0.2.3-picker-check` 通过内置验收
  （`runtime verification OK: dump-config 2159 lines, 48 '# ==' rows; doctor 11 ok / 1 warn / 0 fail`），
  然后把该 app layer 的 `app\profile\` 拷进一个全新 `DSH_HOME` 起服务，同样点 ADD 得到应用内对话框。
  这个 app layer 的 `profile\cordis.patch.yml` 与蓝图**逐字节相同**
  （`build-distribution.mjs` 用 `copyFileSync` 拷这一份），所以 `start-env` 的调试 web 版和安装版
  读的是同一份策略文件 —— **一套组合，不需要分成两套切换**；`browse` 本来就同时服务
  WebView2 壳、普通浏览器与远端浏览器，只有 `native` 才需要"人坐在宿主机器前"。

**后果与边界**：

- 目录浏览完全走宿主文件系统 API，**不需要**系统对话框，也不受"壳是不是 WebView2"影响；
  远端/SSH 访问同样是应用内对话框。
- 少了系统对话框的原生能力：没有收藏夹/网络位置的快捷入口，Windows 盘符切换要靠路径编辑框
  （上游已知限制：`browse` 不做盘符枚举）；隐藏项判定在 Windows 上按点前缀，不读
  `FILE_ATTRIBUTE_HIDDEN`。
- 已安装的用户升级后：安装器的三方合并（`scripts/merge-profile.mjs`）以新基线为准替换
  `- insert:` 政策块、并保留 `- id:` 块里的用户改动，所以这两条会随新基线进入既有 profile；
  手工物化的 profile 需要 `-Reset` 或按新基线合并（老 profile 里的 `directory-picker` 行
  若已被应用回写，也要一并关掉）。
- **回退**：删掉这三行 patch（恢复 `directory-picker` 为 `auto`）即可；上游若把包名改掉，
  症状是 boot 时模块解析失败而不是静默降级。

---

## D36 · 接口插件族的多成员形态：一族多包、bundle 开关激活、先到先占互斥 ✅

**背景**：D3 早已预留"第二个 TIA 版本到来时抽公共 core 包"，A3 也答了"每版本一包 + 公共部分后抽"。
现在要把它落成可执行的形态，因为**用户需要按自己装的 TIA 版本选择接口插件**（V17 与 V18 共存于同一台机器），
而当前四个核心插件互相引用较多、版本事实又散落各处。评估结论与完整方案见
[`tia-version-members.md`](tia-version-members.md)（本文只记决定）。

**已核对的机制（DSH 0.2.2-rc.1 的安装产物，读实现而非推测）**：

1. `cordis` 的 `reflect.provide`：同名服务已注册即 `throw service "X" has been registered at …`；
2. `dsh-tools` / `dsh-commands` 的 `NamedEntries`：同作用域同名工具/命令再次注册即 `throw`；
3. `dsh-plugin-manager` 的 `setPluginEnabled` 只作用于 **`include` 平面**的行
   （`listPlugins()` 里 `fiber.entry?.id !== 'include'` ⇒ `readOnlyReason: 'unaddressable'`），
   而本发行版的 TIA `/tools`、`/commands` 两行在 **preset 平面**（D23/D31 的形态）⇒ 插件页没有逐行开关；
4. `dsh-agent-preset-registry` 的 `diagnostic()` 把 `pending`（等服务的行）与 `failed` **一并判为坏行**，
   `retain()` 随即抛 `agent-preset/invalid` ⇒ 新建会话被拒（与 `profile/…/cordis.patch.yml:59-63` 记的事故同类）。

**决定**：

1. **一族多包，包名带版本**：V17 为 `@automation-suite/tia-openness-v17`（**D39 已把 scope 统一到
   `@automation-suite` 并去掉 `-min`**；旧 tarball 与已装 profile 里的旧名不再可用，按 D39 重建）；
   V18 起为 `@automation-suite/tia-openness-v18` —— **`-min` 后缀不再出现在任何成员上**
   （它是 D2 三档时代的残留，D31 后档位已不成立）。
2. **同一时刻只激活一个成员**，且**激活单位是插件页的 bundle 开关**（不是逐行开关——preset 行不可寻址）：
   关一个 bundle 保留其依赖但使其整层退出组合。切换后**必须重启客户端**（工具行只在 preset 挂载时跑一次；
   旧控制器 disposer 不停 TIA Portal 本体；配置按行读取）。
3. **互斥用「先到先占 + 报错日志」**，不用抛错：族位是中立服务 `tiaOpennessFamilyMember`
   （继承 `Service`，因为本仓手写的 `dsh-runtime.d.ts` 的 `Context` 没有 `reflect`）。
   宿主行 `apply()` 最先尝试占领；失败时**什么都不提供、不起控制器、不注册 skill**，只打一条 error 日志后返回。
   后到者**不重试**（占领者卸载后不自动接管）——热接管只会制造半个组合。
4. **内部缝用「同一服务名 + `version` 字段比对」**：`tiaOpennessRuntime` 保持原名，对象上加
   `member: { version, packageName }`。**`engineeringAccess` / `projectTextAccess` 等族契约服务名不带版本。**
5. **工具行 / 命令行「认错就空转」**：**模块级** `inject` 去掉 `TIA_RUNTIME_SERVICE`（只留 `['tools']` / `['commands']`），
   在 `apply()` 里主动取 runtime 并比对 `member.version`；缺席或版本不符 ⇒ **注册 0 个工具/命令 + 一行 info 日志**，
   不抛错。两条理由：(a) 模块级 `inject` 会让"永远不会来的服务"把**该行本身**卡在 `pending`，而 preset 的
   `auditRows()` 扫 Loader entry、`pending` 会让 preset 变 `invalid` ——"这个成员没激活"是**正常状态**；
   (b) 服务名是版本中立的，V17 的工具行 `inject` 它照样会拿到 **V18 的** runtime（静默接错控制器），
   所以无论如何都要做一次 `version` 比对。（`ctx.inject` 的**子 fiber** 不在 Loader 树里、确实不会触发
   `invalid`，但它只是把"接错"从同步变异步，见 `tia-version-members.md` §5.2 的对照表。）
6. **族契约（跨版本必须逐字一致）**：`engineeringAccess`（4 必选 + 5 可选方法）、`projectTextAccess`（7 必选）、
   `source/` `knowledge/` `_manifest.json` `_evidence.json`（`schemaVersion` 恒为 1，加字段只能加**可选**字段）、
   39 个工具名、7 个 `/tia-*` 命令名、`tia-openness` 路由 skill 名、`./tools` / `./commands` 子路径。
   **能力集合不随版本变**——版本差异只允许来自 Openness API；例外是 V21+ 的 `ObjectIdentifierProvider`
   这类**新增可选字段**。
7. **`doctor.ps1` 补三条检查**：启用的族成员行数必须恰为 1（`≥2` → `fail`，这是本方案唯一的自动互斥可见性）；
   TIA 探测改为多版本并与当前成员对照；残留旧版控制器进程告警。

**与既有决策的关系**：

- **不推翻 D10**：仍是各自独立、不抽共享包；§5.3 的 `family-claim.ts` 在**每个成员包里各有一份**同款实现。
- **D3 的"抽 core 包"据此推迟**：现在只有 V17，抽 core 是给不存在的成员付双份维护成本；
  真正的动作留给 V18（届时抽的是 NDJSON 帧协议、控制器子进程管理、服务形状归一化、skill provider 骨架；
  **不抽** C# 控制器、`OPERATIONS` 白名单、`opennessDir` 默认值、覆盖矩阵、skill 语料）。
- **D31 完全兼容**：成员内仍是一个包、能力仍由 preset 装配；族的"版本轴"与"能力轴"正交。
- **A3 的答复一致**（每版本一包 + 后抽 core）。

**后果**：

- 用户视角：装两个 bundle → 插件页拨开关 → 重启客户端。**不能**在一个会话里同时操作 V17 与 V18 工程；
  要并行就开两个 profile（与 `docs/distribution.md` §4 的并存先例一致）。
- 切换后"另一个成员的工具行"会合法地注册 0 个工具；会话仍可用（消费侧对缺席的 `engineeringAccess`
  本就降级），只是没有 TIA 工具。
- 收尾工作（做 V18 时一并做）：清掉 `@automation-suite/engineering-context` 里 7 处"版本知识泄漏"
  （`.zap17` 判定、升级到 V17 的文案、点名 V17 包名的错误信息、工具描述里的 `.ap17`/`.zap17`），
  给 `engineeringAccess` 加**可选**的 `family()` 让成员自报版本；清单见 `tia-version-members.md` §9。

**验证**：本轮只落文档，不改代码。本文引用的四条宿主机制是读 `app.asar` 实现得出的，
**未在插件页面上实点验证**（本会话对验收 home 的 profile 目录无写权限，`--dump-config` 以
`EPERM … cordis.yml` 失败）；做 V18 前要补的 6 条实测见 `tia-version-members.md` §10，
其中**第 5 条（preset 子树会不会跟着 profile 重组重挂）与第 6 条（`disabled` 的宿主行会不会仍被 import）**
决定"切换是否真必须重启"与"空转是否足够"，是最关键的两条。

## D37 · 仿真只做「受管工程 + 工作区快照」：专项仿真项目暂缓，快照记录来源与校验和 ✅

**背景**：用户需要 PLCSIM Advanced 仿真脚手架。最初评估了两种 case：①把受管工程整体下到虚拟 PLC；
②按测试任务另建只含所需块的 TIA 工程（可多个）。2026-11-17 复盘认为 ② 时机不成熟：

- 一个 `TiaPortal` 实例同时只有一个可编辑工程（secondary 工程只读、不能下载），多工程切换与
  现有「一个 workspace 一个受管工程」的作用域模型冲突（D5/D22）；
- 仿真工程的来源（复制裁剪 / 用户自建收编 / 源树导入）与生命周期（测试结束删除、归档还是并入
  受管工程）没有稳定答案；V17 工具面又不能创建/导入硬件组态，只能整份复制；
- 同一受管工程配多个命名快照已能覆盖"基线 / 改动前 / 故障注入后"的复用需求，且纯增量、可回退。

**决定**：

1. **只做 Case ①**：受管工程直接下载、运行、快照；**Case ② 暂缓**，重启条件写在
   [`simulation-workspaces.md`](simulation-workspaces.md) §2。
2. **快照位置不变**：`<workspace>/.dsh/simulation/<snapshot>/`（`instance.zip` + `storage/` +
   `manifest.json`），随工作区走、已 gitignore；不新增插件、不新增工具、不改 preset。
3. **快照记录来源与版本（manifest schemaVersion 2）**：`source` 记录受管工程路径/名称、设备/软件、
   编译校验和/stateId/采集时间；`runtime` 记录 PLCSIM 版本/API 版本。TS 侧从
   `source/_dsh-engineering-context.json` 与 `source/<device>/_evidence.json` 只读获取（失败降级为
   空；显式 `source_project` / `source_checksum` 可覆盖），控制器只透传。
4. **`stale` 是警告不是拦截**：`snapshots` / `restore` / `resume` 将记录校验和与当前账本比较，
   不同则标 `stale=true`（无法判定为 `unknown`），仍允许恢复旧程序。
5. **新增 `snapshot_remove` 动作**（`confirm=true`）：只删快照根的直接子目录、不跟随 reparse point、
   不碰已注册实例；`remove` 仍是实例动作。
6. **快照列表以文本渲染**（`Snapshots:` 行）：模型在 `verboseResults=false` 时拿不到 `data`，
   身份/`stale` 必须进渲染文本。

**后果**：

- 既有 v1 快照仍可列出与 `resume`，只显示 `checksum unknown`。
- 快照仍绑定当前机器与 PLCSIM Advanced 大版本；跨环境按"重新下载 + 重新快照"处理。
- 专项仿真项目若重启，按 `simulation-workspaces.md` §8 的形态与四个前置问题重新评估。


---

## D38 · 交接工作流 v1：`UserFiles` marker + `compressed` 归档 + git base 校验 ✅

**背景**：受管 TIA 工程要交给另一位工程师调试，对方只拿到 `.zap17`；回来时必须作为
"基于某一版的外部改动"继续 git 历史，而不是"陌生工程"。手工解压/替换/扫描容易丢基线。

**决定**（细节与验收见 `packages/dsh-engineering-context/docs/decisions.md` D30）：

1. **交付包可见**：`<workspace>/handoff/<handoffId>/<project>_<yyyyMMdd-HHmm>.zap17`，
   旁边 `handoff.json` / `HANDOFF.txt` / `marker.json`；整个 `handoff/` 进 workspace `.gitignore`（新建 workspace 由 create 写；旧 workspace 由 export 补）
   （首次导出追加）。文件名只带工程名和时间，避免在对方机器上解压时总路径过长。
2. **marker 放工程目录的 `UserFiles/_dsh-handoff.json`**，不放在项目根/AdditionalFiles；它随
   `compressed` 归档往返。导出后**从 ZIP 读回 marker** 验证，否则导出失败。
3. **marker 嵌入提交时的完整 `_evidence.json`**（每块指纹/F 签名/checksum/stateId）+ `git.head`
   + 工程名/TIA 版本。导入时用 `git show <head>:source/<device>/_evidence.json` 深比较；不靠
   marker 自说自话。marker 不是防篡改签名。
4. **只支持 V17、只支持 `compressed`**：`None` / `DiscardRestorableData` 产出文件夹，Openness
   取不回；`discard_restorable_data_and_compressed` 的体积优势留到实测 marker 与 PLC checksum
   都保留之后再作为显式选项。
5. **v1 不合并本机改动**：`HEAD == marker.git.head` 且 `source/<device>` 干净，否则拒绝
   （`handoff_workspace_advanced` / `handoff_source_dirty`）；块级三方合并是 v2。
6. **未编译就停**：`awaiting_compile`，工程保持打开，用户手动编译后 agent 跑
   `project_sync(force: true)`；导入从不自动 compile。
7. **旧工程只移动、不删除**：`.dsh/local/handoff-backups/<id>/previous-tia/`；取回失败尽量移回。
8. **工具面**：`handoff_export` / `handoff_import` / `handoff_status` 挂 `/handoff`（auditor），
   `handoff_status` 另挂 `/status`（leader 只读）。
9. **工程名变化必须用户确认**：TIA 在对方机器遇到同名工程时会给取回的工程改名。导入默认以
   `handoff_project_name_changed` 拒绝；leader 用 `ask_user_question` 展示 marker 名与归档名，
   只有用户确认后才让 auditor 传 `accept_renamed_project:true`。接受后沿用归档名，索引与
   `handoff.json` 记录 `nameChange`；git 历史按 device/source 续接，不依赖工程名。

**后果**：只覆盖 PLC 软件；HMI/硬件/安全设置改动不在版本视野；`handoff/` 与备份会随次数增长，
不自动清理；真机"归档带 UserFiles marker → 另一台机器取回 → 再归档回来"的往返仍需在 app 的
控制器上验收（本会话 shell 非提权，TIA Openness 连接失败）。

---

## D39 · 15 个插件统一发布到 `@automation-suite` scope，命名与 Loader id 一并收敛 ✅

**背景**：使用者新建了 npm 组织 `automation-suite`，专门存放本项目的插件，要求 15 个插件全部挂在该
scope 下并重新整理名字。改前是两种身份（6 个 `@voltarenyah/*` + 9 个裸 `dsh-*`），另有一个因上游
占用裸名而无法发布的 vendor 副本。

**决定**（逐个确认过的最终名单；目录名一律不动，只改包名与 Loader id）：

| 目录 | 包名 | Loader id |
|---|---|---|
| `packages/dsh-tia-openness-v17-min` | `@automation-suite/tia-openness-v17` | `tia-openness-v17` |
| `packages/dsh-plcsim-advanced` | `@automation-suite/plcsim-advanced` | `plcsim-advanced` |
| `packages/dsh-engineering-context` | `@automation-suite/engineering-context` | `engineering-context` |
| `packages/dsh-engineering-graph` | `@automation-suite/engineering-graph` | `engineering-graph` |
| `packages/dsh-drawing` | `@automation-suite/pdf-drawing` | `pdf-drawing` |
| `packages/dsh-tia-todo-bridge` | `@automation-suite/tia-todo-bridge` | `tia-todo-bridge` |
| `packages/dsh-tool-git` | `@automation-suite/dsh-tool-git` | `tool-git` |
| `packages/dsh-ui-plc-source` | `@automation-suite/ui-plc-source` | `ui-plc-source` |
| `packages/dsh-ui-tia-console` | `@automation-suite/ui-tia-console` | `ui-tia-console` |
| `packages/dsh-ui-versions` | `@automation-suite/ui-versions` | `ui-versions` |
| `packages/dsh-ui-changes` | `@automation-suite/ui-changes` | `ui-changes` |
| `packages/dsh-ui-hardware` | `@automation-suite/ui-hardware` | `ui-hardware` |
| `packages/dsh-ui-prompt-guide` | `@automation-suite/ui-prompt-guide` | `ui-prompt-guide` |
| `packages/dsh-ui-project-dashboard` | `@automation-suite/ui-project-dashboard` | `ui-project-dashboard` |
| 根包（private，不发 npm） | `@automation-suite/dsh-automation-suite` | — |

> **2026-11-24 更新**：本表最后那个 `ui-brandmark` 行**已作废**（该包已下线，见 **D40**）。
> 其余 14 个包的目录/包名/Loader id 不变；这张表保留为 D39 当时的记录，不重写历史。

1. **去掉 `dsh-` 前缀**（`dsh-tool-git` 除外）：scope 已经表明"这是 DSH 插件"，尾段只留域名/产品名。
   `dsh-tool-git` 保留 `dsh-`，是为了与上游 `lxj808624/dsh-tool-git` 对照（它同时是 fork 身份的标记）。
2. **V17 去掉 `-min`**（补 D36 第 1 条）：`-min` 是 D2 三档时代的残留，D31 后档位不成立；族内命名
   统一为 `@automation-suite/tia-openness-v<版本>`，V18 起同规则。旧 tarball 仍留在磁盘上，只是新构建
   不再产出那个名字（D36 里"V17 不改名"的理由已被本条覆盖）。
3. **Loader id 同步收敛**：规则是"包名去掉 scope 与 `dsh-` 前缀"。两处历史偏差顺手修正：
   `tia-openness-v17-min` → `tia-openness-v17`、`project-dashboard` → `ui-project-dashboard`；
   `drawing` → `pdf-drawing`。技能 provider 名同步为 `tia-openness-v17`（`src/skills.ts` 的
   `SKILL_PROVIDER`，测试一起改）。
4. **vendor 副本以 fork 身份发布**：`@automation-suite/dsh-tool-git` 与上游 `dsh-tool-git` **不是同一个
   npm 包**；`LICENSE` / README / `repository` 保留上游署名（MIT）。根 `AGENTS.md` 与
   `packages/dsh-tool-git/AGENTS.md` 的"vendor 副本"节已按此改写。
5. **发布元数据**：15 个可发布包都加 `"publishConfig": { "access": "public" }`（scoped 包默认 restricted）；
   根包保持 `private: true`。

**同步改动面**（一次改到底，避免半新半旧）：15 个 `package.json` 的 `name`、15 个 `cordis.patch.yml` 的
`insert[].name`（改带 scope 后 YAML 必须加引号）、蓝图 `dependencies` + `dsh.profile.bundles`、preset 里的
`/tools` `/commands` `/status` `/version` `/diff` `/handoff` 子路径行、`scripts/*.mjs`、`scripts/doctor.ps1`、
`pnpm-lock.yaml`（重新生成）、根 README/README.en/AGENTS/CHANGELOG 之外的全部文档、`site/**`。
历史文档（`CHANGELOG.md`、`docs/releases/**`、`docs/reviews/**`）**保持原样**，不篡改历史。

**后果 / 迁移须知**：

- 已物化的 profile（`~/.dsh/profiles/dsh-automation-suite`、`%USERPROFILE%\dsh-automation-suite-home`）
  仍按旧名装依赖，必须 `start-env.ps1 -Reset`（或 `cmd /c rmdir /s /q` 后重建）才能加载新包；
  日常 `desktop` profile 不受影响。
- Loader id 变化会让按 id 落的状态重新开始（如 `ui-project-dashboard` 的 tags owner、各插件的 settings 行）；
  数据文件里按包名存的 owner 字段也随包名改变。
- `pnpm pack` 产物名变成 `automation-suite-<name>-<version>.tgz`；文档里旧的 `voltarenyah-*.tgz` 已同步。
- **实际发布未做**：本机 `npm whoami` = `yuanheng`，`npm org ls automation-suite` 返回 403
  （`You may not perform this action with these credentials`）。发布前需把该身份加入组织，或换用组织
  所有者账号；随后 `npm publish --access public`（15 个包）并补发布记录。

---

## D40 · 首页品牌移出插件：删 `ui-brandmark`，改由桌面壳在 document-created 时注入 ✅

**决定**：删除 `@automation-suite/ui-brandmark`（发布单元 15 → 14）。首页 hero 的三项
（headline、`Preview` 徽章、鱼形 mark）改由 `desktop/DshSuite.Shell/BrandScript.js` 注入：
`CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync` —— 与 `TitleBarScript.js` **同一条通道**，
**纯 DOM，不注册 Cordis 插件、不依赖客户端内部 API**。文案与图标不变：
`dsh-automation-suite` / `TIA-V17` / 128 px 品牌图（`desktop/DshSuite.Shell/brandmark.png`，
从被删包搬来，由 C# 以 data URL 注入）。

**为什么**：

1. 原实现要包装客户端 `locale.translate`（**非文档 API**）并占一个 slot，DSH 一改名就静默失效；
   而它交付的只是 3 个视觉元素。为一个 npm 包 + 一条 Loader 行背这个升级风险不划算。
2. 桌面壳本来就承担**页面之外**的全部品牌（窗口标题、托盘、关于对话框、Doctor 标题、可执行文件
   图标），首页 hero 是唯一漏在插件里的那部分；移进去之后品牌只有一处实现。
3. 纯 DOM 方案在**真页面**上验过（本机 Edge 158 + 临时 `--profile web`，13 项检查全过）：
   三项替换；resize 风暴（1100→760→1440）后仍生效；外部把文本改回原生后自愈；
   空闲 3 s 内 **0 次重写**（观察者收敛）；无 console/page error；整页 reload 后仍生效；
   **hero 卸载（切到 Plugins 视图）不报错**，回来自动重新上色。
4. **失效即降级**：DSH 若改了字面量或把 mark 槽位移走，脚本什么都不做、首页显示原生 hero，
   不报错 —— 与"删掉插件"是同一种失败形态。
5. Web 版（`--profile web` / 开发环境）因此**不再有**这套品牌。可接受：它不是交付形态。

**实现要点（改之前先读这三条）**：

- 只按**文本**匹配（en + zh 两套字面量）。hero 的 class 是构建哈希（`WOwLGG_*` / `an3WzG_*`），
  按 class 选必然跨版本碎；唯一稳定钩子是 `data-slot="conversation.hero.brand.mark"`。
- **保留原生 `<svg>` 只置 `display:none`**，把自己的 `<img>` 追加进 slot。直接 `innerHTML` 覆盖
  会让 React 在卸载 hero 时对已被移除的节点调 `removeChild` 而抛错（spike 专门验过这一条）。
- 修复排在 `MutationObserver` 微任务之后的 `requestAnimationFrame` 里 —— 落在同一帧绘制前，首屏不闪。

**代价**：品牌只能在桌面壳里改（改完重启 App 生效）；Web 版没有 hero 品牌；
`brandmark.png` 与安装器图标仍是两份、不联动。

---

## D41 · 记录历史不再要求 TIA 开着：device 解析拆成「磁盘优先」与「TIA-only」，TIA 只做交叉校验 ✅

**决定**：`project_commit`（以及它背后的 `project_diff` / `project_history` 只读历史线）**不再需要
`engineeringAccess` 服务**。`packages/dsh-engineering-context/src/device.ts` 的 `resolveDevice` 拆成三个出口：

| 出口 | 谁用 | 行为 |
|---|---|---|
| `resolveDeviceFromDisk(config, root, device?)` | `project_commit` | 读创世索引 `source/_dsh-engineering-context.json` 的 `devices[]`；没有索引就扫 `source/*/_evidence.json`；0 个 → `device_not_found`；多个 → `multiple_plc_unsupported`（提示传 `device`） |
| `resolveDeviceFromTia(scope, access, exec)` | `project_sync` / `project_status` / `handoff_export` / `handoff_import` | **行为不变**：开着的工程是"正在编辑哪个设备"的权威 |
| `crossCheckDeviceWithTia(access, device, signal)` | `project_commit`（**仅当服务存在**） | 比对索引与 TIA 会话；不一致 / TIA 没跑 / 工程没开 / 多 PLC → **一句话警告**，然后照常提交 |

**为什么**（三条都是读代码读出来的，不是设想）：

1. 旧链路里 `project_commit` 前 6 步有 4 步在问 TIA（`src/tools/commit.ts:85-92` 取服务、
   `src/device.ts:81-117` 读会话 + 四道闸门），走到第 7 步才读磁盘上的索引 —— 而设备清单本来就在那个
   索引里。后果是**不装 TIA 的组合里提交永远失败**，尽管 source 树、`_evidence.json`、git 全在磁盘上。
2. `multiple_plc_unsupported` 是 **TIA 会话**的限制，不是 git 的：工程里有两个 PLC 时，一个磁盘上完全
   合法的工作区被拒绝提交。现在传 `device` 就能提交。
3. 下一步把版本管理整体拆成 `version-control`（`version-control-plan.md`）。照搬旧链路会把"记历史"绑在
   "TIA Portal 必须开着"上，新包就无法离线/在 CI 里跑。

**错误码分工**（唯一的行为变化，两个码都有用）：
`device_not_found` = 工作区里没有可用源树（没索引也没账本）；
`not_synced` = 源树在、设备也解析出来了，但**缺账本**（提交会引用未知出处）。

**索引提示是 hint，不是 authority**：`devices[].directory` 必须落在 `source/` 之内**且真的含
`_evidence.json`**，否则回退到 `source/<folderName(device)>` 并告警 —— 拷贝过的工作区会带着别的机器
的绝对路径（旧代码只查 `isInside`，会把 `source/source/<device>` 这种无效路径当真）。

**影响面**：`project_commit` 的 `data` 多一个 `deviceOrigin: 'index' | 'evidence'`；设备由扫描得到时
`software` 由账本补齐（`planCommit`）。其余 9 个工具行为不变，`project_status` 的"没开工程"分支照旧。

**验证**：新增 `packages/dsh-engineering-context/test/22-commit-without-tia.test.mjs` 9 项（无服务可计划、
无服务可真提交并移动 HEAD、索引优先、坏 hint 回退、TIA 没跑/换工程/多 PLC 三种告警、双设备靠 `device`
解决、无源树 → `device_not_found`），连同原有 168 项，本包 **177 项全通过**。
**离线已验（2026-11-24，真实工作区 `…\dsh-automation-suite\0.2.5\pilot`，只读 dry_run）**：
真实索引（`directory` 是绝对路径、`device = PEI_1`）解析为 `origin = index`、零警告；
`planCommit` 读到真实的 934 对象账本与 checksum（`64 97 BC 17 …`）并生成正确的 trailer；
**整条链路不提供 `engineeringAccess`** 仍然 `ok: true`。所以"真实数据形状 / 真实 git"这一层
已经证过，不再依赖真机。

**真机已验（2026-11-25，TIA V17 + 真实 workspace）**：TIA 退出后 `project_commit` 先出计划（619 ms）
再真提交（1677 ms），设备由 `source/` 索引解析，结果只带一句警告；提交后 trailer 与账本 checksum 一致，
版本库记下 1 条变更事件（faces = Code + Comments）。证据、耗时与三个未覆盖分支见
[`reviews/2026-11-25-commit-without-tia.md`](reviews/2026-11-25-commit-without-tia.md)。
**仍未验**：TIA 开着别的工程时的 mismatch 告警、`version-control` 缺席时的 fail-soft、多设备工作区。

**重审条件**：`version-control` 拆包时，`resolveDeviceFromDisk` 与 `commit.ts` 一起搬走，`engineering-context`
只剩 `resolveDeviceFromTia`；届时 `project_commit` 的 TIA 交叉校验应当变成跨包调用（或随包消失）。

---

## D42 · 版本管理独立成包：③ 层真的有了自己的包 ✅

**决定**：把版本管理从 `engineering-context` 里整体搬出来，成为
`@automation-suite/version-control`（包名**不带** `engineering-` 前缀——它属 ③ 管理与协作层，不是工程作用域）。
`engineering-context` 从 19 个工具收窄到 9 个（作用域 + 接引 + 交接 + 翻译）。

**边界（三条，写进代码注释与包 README）**：

1. **不碰 TIA**：版本历史只读 `source/<device>/`、`source/_dsh-engineering-context.json` 与
   `_evidence.json` 这些**已经落盘的事实**；设备解析走磁盘（`resolveDeviceFromDisk`），
   所以 `project_commit` 在 TIA 关着、甚至接口插件没装时也能工作（D41 的前提落地）。
2. **git 只经 `gitContext`**：提交、历史、差异都不自己 spawn git。**首版例外**：`src/git.ts`
   是从 context 拷来的同一套实现（用户 2026-11-25 的选择：先求行为一致，单通道重构单列一项），
   `commit`/`history` 的读取仍走它；`project_diff` 走 `gitContext`。**这是一笔明确的技术债**。
3. **不决定 layout**：`stateDirName` / `sourceDirName` 由调用方在请求里给（service），
   或由本包自己的 config 给（工具）；两个插件的默认值相同，profile 若改了一处必须同时改另一处。

**工具面：10 个，三条行，按权限切，不按能力切**（D23 的延续）：

| 行 | 工具 | 谁挂 |
|---|---|---|
| `/record` | `project_commit`、`project_version_reindex`、`project_version_annotate`、`project_doc_index` | auditor |
| `/read` | `project_history`、`project_version_verify`、`project_doc_search`、`project_problem`、`project_version_query` | leader + auditor + expert |
| `/diff` | `project_diff` | auditor + expert |

**服务**：宿主行提供 `versionControl`（`planBaseline` / `recordBaseline`）。它是 create 唯一的写通道；
`planBaseline` 在 **dry run 阶段**就拒绝"工作区在别人的仓库里"，所以拒绝仍然发生在任何写入之前。

**fail-soft（关键）**：没有这个插件时，`create_engineering_project` **照常成功**——工程、源树、账本都在盘上，
只有历史缺席，结果里 `data.git` 全为 null 并给一句警告。理由：版本历史是 ③ 层能力，不是导入的前置条件。

**兼容性**：`repo.json` 里的 `createdBy` 仍是 `engineering-context`。它是**磁盘上的工作流身份**，不是包名；
改字符串会让拆分前创建的每个工作区被当成"外人的仓库"而拒绝提交。改名需要迁移，不是改字面量。

**验证**：`version-control` 54 项（含服务层驱动**真实 git 仓库**的基线提交：init/trailers/store/投影、复用、
外部仓库拒绝、不可归属仓库拒绝、提交失败、无 gitContext、调用方 layout）；`engineering-context` 133 项
（10 个 git 用例搬走后，留下 5 个"调用契约"用例）；`dsh --profile web + 两个 bundle patch --dump-config`
2125 行、两个宿主行与 6 条 preset 行都对。

**未做**：工具面按工作流合并（10 → 7）与 TIA 那 39 个一起做；`git.ts` 单通道重构；
真机"开工程 → sync → 关 TIA → commit"端到端（挪到 S2 之后一次做，见 D41）。

---

## D43 · 工程知识库（KB）独立成 `kb/`：结论资产、自动草稿、v1 锚点到块 ✅

**决定**（2026-11-29，方案 [`knowledgebase-plan.md`](knowledgebase-plan.md) §9 的 Q1–Q7）：

1. **目录独立**：知识库走 `<workspace>/kb/`，与 `notes/`（过程资产）分开。两者共用 front matter
   字段名与 lint 思路，但结论资产要精、要可检索，过程笔记可以很多、可以丢。
2. **写入**：满足四条判据（可复用 / 代码里读不出来 / 有依据 / 能挂锚点）就**自动写 `draft`**，
   写完告诉用户；用户一句话确认后 `kb_set_status(active)`。`draft` 在检索里标 `[草稿]` 并降权。
3. **锚点粒度**：v1 只启用 `dev:` 与 `block:`；`net:` / `sym:` / `hw:` 的语法先定下来、v1 不校验，v2 启用。
4. **入 git**：`kb/**/*.md` 跟踪；`.dsh/kb/` 是派生索引，不入库（工作区现有的 `.dsh/` 规则已覆盖）。
5. **不依赖自动注入**：v1 由模型主动调 `kb_recall` / `kb_read`，配 persona 规则；宿主是否有
   "每轮前注入"扩展点尚未核实，不作为 v1 前提。
6. **作用域**：一个 workspace 一个 `kb/`；跨工程只读聚合放 v2。
7. **并发**：**不**把 `dsh-file-claim` 加进蓝图；保护降级为「只有 leader 写 + 写前重读合并」，
   多会话写同一 slug 的最坏结果是后写者覆盖，由 `git diff` 发现。

**格式**（P2 已按此实现校验）：front matter 扁平（`key: value`、内联列表，无嵌套/多行）；
必填 `title` / `summary` / `kind` / `status` / `confidence` / `created` / `updated` / `tags` / `anchors`；
`kind ∈ program-note | fault-case | device-note | tia-note`；`status ∈ draft | active | archived`；
`confidence ∈ verified | observed | hypothesis`（`hypothesis` 必须 `draft`）；`## 结论` 必填，
`confidence: verified` 时 `## 依据` 也必填；H1 必须等于 `title`；文件名 = 2–6 个小写 ASCII 词。

**锚点与过期**：`block:<device>/<OB|FB|FC|DB|UDT>/<name>` 按 `_evidence.json` 的「**名字 + category**」
匹配——账本的 `category` 只有 `blocks` / `types` / `tag_tables`，没有 OB/FB 粒度，所以 `OB/FB/FC/DB`
都落到 `blocks`、`UDT` 落到 `types`；组路径不参与匹配（搬组不应让知识失效）。`fingerprints` 的值是对
账本 `fingerprint` 映射的确定性摘要（按 id 排序后 `id=value\n` 逐行拼接，sha256 前 8 位十六进制，
与 C# `FingerprintSignature` 的输入一致）。`freshness`（`fresh` / `anchor-changed` / `anchor-missing` /
`unknown`）在**读取时计算**，不写进文件。

**实现**：P2 = `scripts/kb.mjs`（零依赖、Node ≥ 22）：
`check` 只校验；`index` 生成 `kb/INDEX.md` + `.dsh/kb/index.json`，校验失败时拒绝写入；
`index --check` 比对两个派生文件，供 CI/提交前使用。**P3 已落地（2026-11-29）**：新包
`@automation-suite/engineering-knowledge` 提供 `kb_recall` / `kb_read` / `kb_propose` /
`kb_set_status` / `kb_reindex`；宿主行不注册工具，`/read` 挂 leader + expert、`/write` 只挂 leader（D23），
persona 规则已写进 `preset-leader` 与 `preset-expert`。`kb_reindex` 在 `kb/` 缺失时先建骨架
（README / `_vocab.yml` / 模板）。

**验证**：`node --test scripts/test-kb.mjs` **22 项全通过**（front matter 解析与拒绝嵌套、锚点存在与墓碑、
指纹新鲜度、词表与自由前缀、归档位置、取代链、文件名、CLI 退出码、索引幂等与 stale 检测）；
新包 `node scripts/run-tests.mjs` **8 项全通过**（序列化往返、骨架引导、propose→recall→read、
draft→active→archived、账本变更后 freshness、拒绝未知标签/缺失块/重名 slug 与 append、卡片排序）。

**P1 试点**：在真实工程 workspace `…\dsh-automation-suite\0.2.6-pre\HF48e`（设备 `PEI_1`）建了
`kb/` 骨架 + 4 条种子条目（图谱投影坑、定时器数组实例、串联线圈写目标、工程基线），
`kb.mjs check` 0 error、`index --check` current。

**对话级验收（2026-11-29，测试环境 3095，link 模式）**：在 HF48e 工作区开新会话，leader 按
persona 规则先调 `kb_recall`（anchors=`block:PEI_1/FB/051_SingleServoControl`）拿到 3 张卡片，
再调 `kb_read` 读 `single-servo-timer-array-instances` 的「结论」并引用首句；两次调用均成功，
最终答复列出 3 个 slug、引用原文，并报告"没有调用失败"。会话标题「知识库定时器检索与引用」。

**未做**：自动注入；`net:` / `sym:` / `hw:` 锚点校验；图谱 `kb_refs` 反查表。

**重审条件**：多会话频繁写 `kb/` 时重议文件认领（Q7）；宿主提供每轮前注入扩展点时评估自动注入；
P3 落包时把 `kb.mjs` 的校验逻辑搬进包（脚本保留为无需构建的验收口）。

---

## D44 · HMI 能力并入 V17 接口插件，按 L0/L1/L2 三档推进；L2-a 已实现 ✅

**背景**：调研（[`research/openness-hmi-v17.md`](research/openness-hmi-v17.md)）确认 Openness V17 对经典 HMI
只有"整屏 XML 交换 + 编译"，没有控件级对象模型、没有下载、没有 Unified。用户 2026-11-30 定下范围：
**只做 V17 经典 HMI；不做 WinCC Unified；不做多用户项目；面板实例（faceplate）按第一等公民对待。**

**决定**：

1. **不新建插件。** HMI 是 `@automation-suite/tia-openness-v17` 的**第三个能力组**（前两个是 PLC 基础、
   在线/硬件），加一个 `./hmi` 工具行即可。四条理由见调研报告 §11.1，核心是**能力边界在控制器**：
   一个宿主进程只允许一个控制器/一个 TIA 会话（D2 硬约束 1、D31），而控制器白名单只能由一个包拥有。
2. **`./hmi` 是独立行，由 preset 装配**（D23/D31 的既有机制，不引入新机制）。不声明该行的 preset
   看不到任何 HMI 工具，于是"PLC only"会话天然成立。
3. **能力分三档**：
   - **L0 只读盘点**：`hmi_inventory`（元数据）+ `hmi_screen_detail`（指定屏的 XML 视图）。零写入。
   - **L1 批量导出 + 校验**：`hmi_export` / `hmi_compile` / `hmi_validate` / `hmi_cross_check`。
   - **L2 受控编辑**（另立项）：属性级 / 结构级 / 模板生成三层，共用同一条
     "导出 → XML 手术 → 导入前静态校验 → Import(Override) → 语义回读"管线。
4. **L0 + L1 已交付；L2-a（属性级编辑）已开工**（2026-11-30）。L2 的第一步——真机往返——已跑通：
   `verdict = identical`、`totalChanges = 0`、9083 个属性逐个比对，实测见
   `packages/dsh-tia-openness-v17-min/docs/HMI-L2-PRECONDITIONS.md` §6.1。随之落地的是 `hmi_import`
   工具与控制器 `HmiImport` 操作（按 XML 根对象分派到九个组合，画面名/屏号两处身份改动由静态计划决定）。
   **L2-a 的算子侧也已完成**：`hmi_edit_property`（纯本地，改控件自身的属性）在真机上验过两组——
   几何属性（`Top`/`Left` 原值读回）与派生属性（只写 `EndTop`，`Height` 由算子补成 126；只写
   `FormatPattern`，`FieldLength` 补成 4），两组 `compareReadBack` 均 **0 处意外差异**、编译 0 错误，
   见同文 §6.2。L2-b（结构级）/ L2-c（模板生成）仍未立项。
   方案与切分见
   [`packages/dsh-tia-openness-v17-min/docs/HMI-PLAN.md`](../packages/dsh-tia-openness-v17-min/docs/HMI-PLAN.md)。
5. **对外能力声明的基线**是调研报告 §5「明确不能实现什么」：不下载、不改控件类型、不支持 Unified、
   不支持 RT Professional、XML 格式版本绑定。工具描述与 README 都按这个口径写。

**后果**：

- 覆盖矩阵仍是**一份**，HMI 两章（§5.10 = 15 条 + §6.3 = 34 条，共 49 条叶子）逐条更新状态；
  `matrix:check` 会强制同步。
- HMI 工具**不进** `src/tools.ts`（它已 193 KB），进 `src/hmi/tools.ts`，符合 D31 第 4 条。
- 新增能力的固定动作照旧：控制器新操作（TS/C# 双白名单 + 矩阵同步）+ `./hmi` 行 + preset 声明 + 文档。
- **不为 HMI 扩 `engineeringAccess` 的通用透传**。下游要 HMI 数据就加**具名方法**
  （如 `readHmiInventory`），不把控制器白名单暴露成公共 API。

**未决（不阻塞 L0/L1）**：

- **面板类型资产能否经项目库搬运**：`library` 模式实测未跑通（白名单问题），
  用户判断"项目库里的块只能只读、不能改，faceplate 应该同理"是**合理推断但无实证**。
  这是 L2 的启动前提，不是 L0/L1 的。
- 派生属性配对表（`Line.Height←端点`、`IOField.FieldLength←FormatPattern`…）只能实测积累，
  没有官方来源；L1 先建表并标明"未穷举"。

**重审条件**：HMI 能力要独立发版、出现第三方独立维护的 HMI 能力、或需要"装=知情同意"的物理隔离
（后者要同时拆 C# 控制器，等于两个 Openness 客户端，与"一个 TIA 会话"直接冲突）。三条都来自 D31 原话。

---

## D45 · AWP 用户页面并入 V17 接口插件，先做不依赖控制器的页面侧 ✅

**背景**：调研（[`research/s7-1500-webapp-v17.md`](research/s7-1500-webapp-v17.md)）确认 S7-1500 的自定义页面
有三条路线，V17 这一代**只有 AWP（SFC 99 / Web DB）能用现成 Openness API 驱动**；WebApp 路线要自建 HTTP
客户端，排到二期。用户 2026-11-30 定下两条前提：**① agent 可以调工具往工程里写块，不单独立项**；
**② 参考工程 Web 服务器当前未激活，且今晚没有真机可下载验证渲染，先做不需要 TIA 实机下载的部分。**

**决定**：

1. **不新建插件**，AWP 是 `@automation-suite/tia-openness-v17` 的**第四个能力组**，加一个 `./web` 工具行
   （D44 的同一套机制）。理由相同：能力边界在控制器，一个宿主只允许一个控制器/一个 TIA 会话。
2. **`./web` 是唯一不 `inject` 控制器缝的工具行**（`inject: ['tools']`）。它的三件事——页面会不会被编译、
   标签读不读得到、页面生成——全部可从文本判定，所以最需要它的会话恰恰可能是**没有 TIA Portal** 的那一个。
3. **规则变成代码，不进 skill**。AWP 的失败**全部是静默的**：手册明写"STEP 7 不会对 HTML 语法进行任何验证"、
   注释内少一个空格"编译器不会显示错误"、读取区外出现 `:=` 会把页面替换坏、标签解析不到就是空白。
   一个写 300 个标签引用的模型读回自己的输出也验不出来 → `src/web/awp.ts`（29 项单测）。
4. **标签可读性必须预检**，不是可选项。`src/web/access-check.ts` 从导出 XML 读块级
   `DBAccessibleFromWebserver` 与成员级 `ExternalAccessible/Visible`。实测参考工程：**670 可读 / 5 拒绝 /
   479 无标志**，而 5 个拒绝的正是最想上网页的 `DB_CavityStatus_A/B`(995/997) 与 `DB_CavityIO_A/B`(996/998)
   加 `VocCommCTR`(951)。不预检的后果是"页面编译通过、下载成功、打开全空白，没有任何地方报错"。
5. **生成器必须通过它自己的校验器**（生成 → 切片段 → `validateAwp` → 才写文件），这是没有真机时唯一可用
   的闭环。
6. **写工程那一半（`GenerateBlocks`）本轮不做**：参考工程 Web 服务器未激活、无真机可下载，生成物没有
   验收手段。三个待验事实记在 [`packages/dsh-tia-openness-v17-min/docs/WEB-PAGES-PLAN.md`](../packages/dsh-tia-openness-v17-min/docs/WEB-PAGES-PLAN.md) §5.2
   （服务器是否启用 / `Override` 是否先删后建 / 返回的块清单结构）。

**后果**：

- 覆盖矩阵里「Generating/deleting blocks for user defined pages」由 `none` 改成 **`partial`**，说明写清
  "页面侧完整、控制器侧未做"及其原因；`matrix:check` 强制同步。
- 新增动作照旧：`src/web/tools.ts` 的工具改动要 `npm run matrix:build`（已写进包内 `AGENTS.md` §1）。
- `leader` 声明 `/web`，`expert` 不声明（2026-11-30 `dump-config` 实测：`leader-tia-web` 在
  `preset-leader` 里、`preset-expert` 里没有）。
- 生成的页面**只有 `:=` 读取区**：无 JavaScript、无表单、无 `AWP_In_Variable`，所以这一层**不存在写路径**。

**边界（写进工具描述与 README §4.9）**：不生成 Web DB、不下载、不激活服务器；CPU 的全局自动更新
（默认 10 s）**不作用于**用户页面；不支持绝对地址（手册示例与规则矛盾，报错而不是猜）；不支持二维数组。

**重审条件**：用户有一台能下载的 PLC、能验证页面渲染，就启动 §5 的控制器操作；若"每次改页面都要用户
下载"成为真实痛点，再评估二期的 WebApp 路线（自建 HTTP 客户端）。

## D46 · AWP 工作流定型：agent 管文本与验收，人管 TIA 点选与下载 ✅

**背景**：D45 的重审条件在 2026-12-01 触发——用户接上真实 PLC（1515F-2 PN，`192.168.1.1`），
全链路跑通并暴露了三个只有真机能发现的坑（[`acceptance/2026-12-01-awp-real-machine.md`](acceptance/2026-12-01-awp-real-machine.md)）。

用户定调（2026-12-01）：**"你最大的价值在于生成 html 网页以及检查用户 web 相关配置是否正确完整，
需要在 PLC 中配置的那几个地方还是需要用户手动来完成，因为你的工具不支持完全让用户不需介入就填对，
那还不如让用户自己填，你按照手册告诉用户应该怎么做，做完你检查，检查完你让用户下载。"**

**决定**：

1. **分工按能力边界切，不按便利性切。** agent 做文本（生成 / 校验 / 判读）与验收（登录 PLC 取页面）；
   人做三件 Openness V17 没有写接口的事：用户管理（`Protection & Security > Users and roles`）、
   点 `Generate blocks`、下载。划分依据写在 [`../packages/dsh-tia-openness-v17-min/docs/AWP-WORKFLOW.md`](../packages/dsh-tia-openness-v17-min/docs/AWP-WORKFLOW.md)。
2. **两个新工具，都留在不依赖控制器的 `./web` 行**：
   - `web_server_config_check`（`src/web/config-check.ts`）：12 个 `Webserver*` 属性按手册判读，14 条规则；
   - `web_page_live_check`（`src/web/live-check.ts`）：`FormLogin` → 取页面 → 六种 verdict。
3. **`GenerateUserDefinedPages` 实现了但不暴露成工具。** 控制器侧已实测能生成（`Override` 幂等），
   但生成物必须先下载才有意义，而 F 激活 PLC 在 V17 Openness 下不可下载（R16）。
   暴露它只会让 agent 走进"生成完就卡住"的死路；让操作员点按钮，两边都知道自己在做什么。
4. **`web_server_config_check` 直接吃 `hardware_parameters` 的 `webServer` 对象**，不做第二次读属性：
   现有工具已经能读全 12 个值，再包一个控制器操作只是重复。

**为什么不尝试"全自动填对"**：不是实现不够。`WebserverHTMLDirectory` / `Default HTMLPage` /
`ApplicationName` 这三个属性**Openness 能写**（`WriteAttribute` 已存在），但写入后 UI 的
`Generate blocks` 按钮仍读对话框的输入框；而用户管理**根本没有 API**。缺 API 的那一半
决定了"全自动"做不到，于是不如把边界说清楚。

**证据**：`src/web/config-check.ts`、`src/web/live-check.ts`、`controller/OperationsWeb.cs`、
`test/29-web-config-check.test.mjs`（17 项）、`test/30-web-live-check.test.mjs`（12 项）；
真机记录见 acceptance 文档 §4–§6。

**重审条件**：① Openness 后续版本开放用户管理；② 目标 PLC 是标准（非 F）型号且 `Download` 可走
Openness——那时"生成 + 下载"能连起来，第 3 条可以重议；③ 出现多页面 + 64 KB 片段切分的真机需求，
届时片段重组要补验收。

