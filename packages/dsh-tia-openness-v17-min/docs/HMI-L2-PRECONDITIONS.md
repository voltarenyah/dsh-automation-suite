# HMI L2 前提（L2 立项的起点）

> **状态**：2026-11-30 · 由 issue #32 产出 · 适用于 `packages/dsh-tia-openness-v17-min`
> **它回答什么**：L2 开工前**必须已经具备**的接口、**必须满足**的四条前提，以及那次真机往返的结果。
> **状态（2026-11-30）**：四条前提全部满足 ✅；往返已跑通（§6.1，`identical` / 0 差异）；
> L2-a 的属性算子已落地并在真机上验过（§6.2）。本文件从"开工前提"变成"已开工的记录"。
> **它不回答什么**：L2 怎么实现（那是立项方案的事）。能力事实见
> [`docs/research/openness-hmi-v17.md`](../../../docs/research/openness-hmi-v17.md)（下称"调研报告"），
> 方案与切分见 [HMI-PLAN.md](HMI-PLAN.md) §5，决策见 D44。

---

## 0. 一句话

L2 = **受控编辑**，三层（属性级 / 结构级 / 模板生成）共用一条管线：
**导出 → XML 手术 → 导入前静态校验 → `Import(Override)` → 语义回读比较**。
本文固定这条管线**两端的接缝**（导出物与校验器）与**四道闸门**，好让 L2 立项时不必重新摸一遍。

---

## 1. 已具备的接口（L2 直接复用，不要重新设计）

### 1.1 `hmi_export` 的目录结构与清单

落地形态（`docs/OUTPUT-CONTRACT.md` 的 HMI 章节是权威版本）：

```
<output_dir>/                  # 默认 <workspace>/hmi（版本化；`project_commit({scope:'hmi'})`）
├── _manifest.json            # schemaVersion 1, targets[]
├── faceplate_types.json      # hmi_validate 的输入之一
├── screens/<用户组路径>/<name>.xml
├── popups/…  slideins/…  templates/…
├── tag_tables/<name>.xml
├── text_lists/<name>.xml
├── graphic_lists/<name>.xml
├── cycles/<name>.xml
└── scripts/<name>.xml
```

清单里 L2 **必须依赖**的三个字段：

| 字段 | 为什么 L2 离不开它 |
|---|---|
| `screenNumber` | 派生新屏要分配**未占用**的屏号；清单是唯一的数据源（复制屏只改名会撞 `screen number … is not unique`） |
| `faceplateInstanceCount` | 面板实例只存在于 XML，导出最容易悄悄丢它；清单里这个数之和是"导出前后一致"**唯一可断言的事实** |
| `group` | 用户文件夹路径。画面必须递归走 `Folders` 才拿全，回落写文件时目录结构也要一致 |

清单**不含** `generatedAt` / `outputDir` / 绝对路径——换机器、换目录不产生 diff（`OUTPUT-CONTRACT.md` §3 的既有约定）。L2 的算子必须保持这一性质，否则每次导出都会脏 git。

### 1.2 `hmi_validate` 的 `checks` 枚举

L2 的**每一个**算子写出的 XML 都必须先过这套校验：

| `check` | 拦截的失败 | TIA 原话（实测） |
|---|---|---|
| `root_object` | 拿单变量 XML 去导表 | `Import action was invoked on navigator 'TagTables' which is out of context for the Simatic ML file containing 'Siemens.Engineering.Hmi.Tag.Tag' root object.` |
| `unique_ids` | 克隆后没重编 `ID` | `Duplicate Simatic ML ID '1' found at line number 209…` |
| `screen_number` | 复制屏只改名、没换 `<Number>` | `screen number '13200' for screen '…' is not unique for this device` |
| `faceplate_types` | `FaceplateTypeName` 指向工程里不存在的类型 | `Cannot create the 'Hmi.Screen.FaceplateInstance' object with Simatic ML ID '21' …` |
| `dependent_properties` | 派生属性与主属性不一致 | `The dependent property "Height" of object "Ligne_2" has an invalid value. The recommended value is "126" because the main property "EndTop" has the value "380".` |

**为什么这不是洁癖**：一次失败的 `Import` 会**毒化整条句柄链**（之后全是 `EngineeringObjectDisposedException`，
调研报告 §3.4 实测）。宁可先花 200 ms 静态校验，也不要花一次导入去试错。

### 1.3 `docs/HMI-DEPENDENT-PROPERTIES.md`

L2 **修正派生属性的唯一依据**。当前只有两条实测规则（`Line` 端点→宽高、`IOField.FormatPattern`→`FieldLength`），
且文件顶部标明"未穷举"。L2 的第一件事不是写算子，而是把这张表**继续用实测填满**——手册没有属性依赖清单，
`GetAttributeInfos()` 只回 `Name`（调研报告 §3.3）。

---

## 2. 启动前必须满足的四条

> **状态（2026-11-30）**：四条**全部满足**。其中三条可以直接用代码验证（§2.1/§2.2/§2.4），
> 一条用真实工程的项目库验证（§2.3）。仍然缺的是**一次真实导入的往返**——
> 它不属于"前提"，而是 L2 动工后的第一步（见文末 §6）。

### 2.1 `hmi_validate` 在真实工程上**零误报** ✅

- **为什么**：L2 每次导入都要先过它；一次误拦就会让算子去"修"一个本来合法的文件，比没有预检更糟。
- **怎么验证它满足了**：拿 `hmi_export` 对 `SWT2_PEI_1026_Night` 的全量导出物（**406** 个文件）跑
  `hmi_validate`（五类全开、`faceplate_types_file` 指向同目录的 `faceplate_types.json`），**`problemCount` 必须是 0**。
  这个数字要写进 L2 立项方案的"已满足前提"一节，并附命令。
- **现状（2026-11-30 已满足并取证）**：406 个文件、5/5 检查全跑、`problemCount = 0`、耗时 0.8 s；
  `faceplate_types` 有 55 个类型可比对，`screen_number` 有 146 个声明值（122 个文件无 `<Number>`，属
  `ExportOptions.None` 的正常形态，已作为 note 说明而非问题）。复核命令：
  `node scripts/acceptance/hmi-tools.mjs --project <ap17> --tool hmi_validate --args '{"files":["<导出目录>"],"faceplate_types_file":"<导出目录>/faceplate_types.json"}'`。
  注意这一条**同时钉住了文件数上限**：上限 2000，超过即整批拒绝（`hmi_validate_too_many_files`），
  不允许"检查了一部分就报没问题"——406 这个数字曾经正好撞上旧上限 400。

### 2.2 "缺失 = 默认值"的**语义回读比较器**已实现 ✅

- **为什么**：等于默认值的属性会被**省略写出**。所以"回读没有" **≠** "没改成功"；
  没有这个比较器，L2 的每一次写入都只能靠肉眼判断成败。
- **实现**：`src/hmi/read-back.ts` —— `compareReadBack()` / `compareReadBackXml()`，单测 `test/29-hmi-read-back.test.mjs`（24 项）。

**调研报告 §3.10-C 的措辞需要更正**（实测 2026-11-30）。报告说"`Left` 对齐在 994 个 `TextField` 样本里显式出现
**0** 次"，实测是：**3448 条 `/Left` 属性是显式写出**的（其中 `TextField` 976 条），只有 2 条的值是 `0`。
报告那句大概是在说"值为 0 的 Left 不出现"，但按字面读会得出"Left 从来不被写出"的错误结论 ——
而按那个结论写比较器，会把 976 个真实的位置属性当成"缺失"。

**实测得到的三条事实**（`SWT2_PEI_1026_Night`，四类画面各导出两次：`none` 与 `with_defaults`，共 **268** 个文件）：

| 事实 | 数字 |
|---|---|
| `none` 导出是 `with_defaults` 的**严格子集** | 0 条"`none` 有而 `with_defaults` 没有"的属性 |
| 两边都有的属性，值**完全相同** | 0 处差异 |
| `none` 省略掉的属性出现次数 | **47,248** 次，分布在 **330** 个（元素类型, 属性）对上 |
| 同一（元素类型, 属性）对的"默认值"是否恒定 | **恒定** —— 0 个对有第二个取值 |

所以"缺失"是可判定的：**当且仅当**该属性应有的值正好等于它（元素类型, 属性）对的实测默认值时才可放过。
`HMI_DEFAULTS` 就是这张表（22 个元素类型 / 330 个键），由上面那次双重导出生成。

**验证**：把 268 个文件的 `none` 与 `with_defaults` 两两比较 —— **268/268 全部 `semantically-identical`，
0 处真实差异**，37609（screens）+ 5176（popups）+ 1647（templates）+ 2302（slideins）= **46,734 次省略被正确解释**。
反向也验了：改一个非默认值、删一个非默认属性、删一个控件、加一个非默认属性 —— 四种都被判为 `different`。

**不依赖 Simatic ML 的 `ID`**：两次独立导出的 ID 恰好完全一致（3001/3001），但导入会重建对象，
所以匹配用的是"祖先链 + 声明名"，同一父下的重名兄弟用 `~2`/`~3` 区分（本工程的 `Bouton_11` 正是重复的）。

**仍未验证的一项**：以上全部是**同一工程两次导出之间**的对比。真正的"导出 → 导入 → 再导出"往返
（TIA 会重建对象、可能重排 ID 与顺序）还没跑过 —— 那需要一次真实导入，属 L2 动工后的第一件事。

> ✅ **2026-11-30 已跑通，见 §6.1。** 往返的结论比预期好：`verdict = identical`、`totalChanges = 0`，
> 但**比较器需要三条修正**才能得出这个结论，那三条都是这次真机往返暴露的（§6.1 第 3 点）。
> 本节原来的"仍未验证"保留原文，作为当时的记录。

### 2.3 **面板类型资产策略已定** ✅

- **为什么**：L2-c（模板生成）要"派生带面板实例的新屏"。面板类型只能整屏 XML 出现（对象模型里没有
  `FaceplateInstance` 类型，调研报告 §3.9），所以**新屏用到的面板类型从哪来**决定了 L2-c 能不能做。
- **不再需要 `library` 探针了**（2026-11-30 实测）：那台探针当初是为了"从项目库读面板类型"，
  而本插件**已经有**这条路径，并且已经跑通。不需要重新登记 `probe.exe` 白名单。
- **实测（`SWT2_PEI_1026_Night`）**：

  | 问题 | 答案 | 证据 |
  |---|---|---|
  | 项目库里能列出面板类型吗 | **能，280 个类型全在** | `ProjectLibrary{action:'browse',kind:'types'}`；`HMI_H_M_S`、`Bandeau_Sup_Defaut`、`Faceplate_VQM`、`FacePlate_CoolingCoupelleCCState` 都在 |
  | 屏幕 XML 里的 `FaceplateTypeName` 能对上库里的类型吗 | **55/55 全部对上**（按裸名） | `faceplate_types.json` 的 55 个名字 vs 库的 280 个类型名，0 个落空 |
  | 能把一个面板类型版本导出成 XML 吗 | **能**，4055 B | `ProjectLibrary{action:'read',kind:'type_version',name:'HMI_H_M_S',version:'2.5.1'}` → `<Hmi.Faceplate.FaceplateLibraryTypeVersion>` |
  | 它有依赖关系可查吗 | **有** | 同一版本的 `dependencies` 报出 `H_M_S V 2.5.0`（即"面板依赖它自己的一个旧版本"） |
  | 能把它发布成主副本吗 | **能**（dry-run 已通过 `header` 校验） | `ProjectLibrary{action:'publish',source:'file',kind:'master_copy'}`，`header.element = Hmi.Faceplate.FaceplateLibraryTypeVersion` |
  | 能发布成**新的类型版本**吗 | **不能**（V17 API 限制，控制器如实报 `typeVersionImport/typeVersionCreate = false`） | 发布类型版本在 V17 是 TIA Portal UI 动作 |

- **结论（这才是 L2-c 真正需要的答案）**：面板类型**不是需要"搬运"的二进制资产**，而是项目库里的一条记录。
  派生一张带面板的新屏，只需要目标工程**本来就有**那个 `FaceplateTypeName`（名字 + 版本都参与匹配）。
  所以 L2-c 的模板策略是：**"样板屏 + 目标工程必须具备的面板类型清单"**，
  而不是"随包出货面板二进制"。缺类型时导入会正面失败（见调研报告 §3.9 的 `[FAIL]` 一条），
  `hmi_validate` 的 `faceplate_types` 检查正好用来在导入前拦住这种情况。
- **怎么验证它满足了**：按白名单重新登记 `probe.exe`（`HKLM\SOFTWARE\Siemens\Automation\Openness\17.0\Whitelist\<App>.exe`
  含 `Path` / `DateModified` / `FileHash`），确认没有残留 `Siemens.Automation.Portal` 进程后，跑一次
  `HMI_PROBE_MODE=library`，记录"项目库里能不能读到面板类型、能不能实例化到画面"。
  **本文档不替用户下结论，也不去跑**（issue #32 明确说"只记方法"）。

### 2.4 屏号分配策略已定 ✅

- **为什么**：派生新屏必须分配未占用的 `<Number>`，否则 TIA 直接拒绝整屏。
- **实现**：`src/hmi/screen-numbers.ts` —— `surveyScreenNumbers()` / `allocateScreenNumber()` /
  `assertScreenNumberFree()`，单测 `test/29-hmi-read-back.test.mjs`。

**实测事实**（`SWT2_PEI_1026_Night`，2026-11-30）：

| 事实 | 数字 |
|---|---|
| screens 家族的屏号 | **147/147 都有**，全部互不相同，范围 **1 … 23230** |
| 最大值以下的空号 | **23,083** 个 |
| 弹窗 / 模板 / 滑入有没有屏号 | **没有**。114 个弹窗的 `WithDefaults` 导出里 `<Number>` 出现 **0 次**（唯一含 "Number" 的元素是控件的 `BitNumber`） |
| 屏号与文件夹的关系 | **不可由文件夹推导**。`01_Common Part/` 一个文件夹就横跨 2…10000；Cavity A 的主画面段 11000…13230 与 Cavity B 的 13223…23230 **重叠** |

**规则**（按优先级）：

1. 未指定 → **`max(inUse) + 1`**（本工程 = 23231）。唯一一个不需要知道工程编号习惯也不会撞号的规则，
   且 diff 里一眼能看懂。
2. `preferred` → 用调用方指定的号，**已被占用就报错**，不静默顺延。
3. `gap_in_band` → 在指定带内找第一个空号，但**仍然对着全工程的号集合校验**，不是只看带内。

三条都在导入前用 `assertScreenNumberFree()` 复核一次 —— 分配发生在导出之后，清单可能已经过期。

**还剩一件必须真机确认的事**：以上结论都建立在"屏号来自 `hmi_export` 清单"这一条上。
写进 XML 的 `<Number>` 能不能被 `Screens.Import` 接受（还是被 TIA 忽略/重排），**没有验证过** ——
那需要一次真实导入，属 L2 动工后的第一件事（与 §2.2 的往返验证同一次做）。

---

## 3. 未验证项（必须如实记着）

| # | 未验证项 | 影响 | 验证方法 |
|---|---|---|---|
| U1 | ~~面板类型资产能否经项目库搬运~~ **已答**（2026-11-30，见 §2.3）：不需要搬运 | — | ~~`HMI_PROBE_MODE=library`~~ 改用 `ProjectLibrary`（已跑通，55/55 类型对得上） |
| U2 | 变量绑定的跨设备/跨工程可移植性 | 复制屏到另一台 HMI 时 `@OpenLink` 是否失效 | 同一工程两台 HMI 之间搬一张屏，导入后编译 |
| U3 | 全局画面（`ScreenGlobalElements`）与画面模板的**导入** | L1 只导出过（2.2 KB / 1.9 KB），导入没验 | 导出 → 原样导入 → 比较 |
| U4 | 画面 XML 的**版本绑定** | 换 TIA 版本模板资产可能失效 | 换版本后重跑一次 round-trip（调研报告 §10 第 2 条） |
| U5 | 批注写进哪个语言项的 `<CompositionName="Comment">` 结构 | 影响的不是 L2 而是 D37 的批注工具 | 对照真实导出确认（`VERIFICATION-PLAN.md` 第 8 条） |
| U6 | 派生属性还有多少条未发现 | L2 的算子会被未预料的关系拒绝 | 穷举收集 `dependent property … recommended value` 原话 |

---

## 4. 与 L1 已验证事实的衔接（写 L2 方案时直接引用）

- 全量导出：**406 文件 / 59.18 MB / 53.9 s**（2026-11-30 实测；单屏 0.1–1.2 MB，平均 146 KB）。
- 编译：**29.9 s（编译本身 22.1 s）/ 0 错误 / 638 警告**（`state=Warning`，2026-11-30 两次独立调用一致）。
  L2 每次导入后应编译一次，把 638 条警告当作基线，**只关心新增的错误/警告**。
  （调研报告写 645；实测 638，以实测为准。）
- `hmi.Connections` 返回 **0**：集成连接不可枚举，名字只能从变量 XML 的 `<Connection>` 反推
  （实测导出物里 `<Connection><Name>HMI_Liaison_1</Name>`）。
- 没有下载：`HmiTarget.GetService<DownloadProvider>()` 返回 `null`。L2 做完也**不能**把改动下到面板。
- 没有 Unified：V17 程序集里 `HmiUnified` 类型数 = **0**。
- 对象模型没有面板实例类型：`Siemens.Engineering.Hmi.*` 的 202 个类型里没有 `FaceplateInstance`，
  且 `FaceplateLibraryTypeVersion` 只有一个 `Parent` 属性、没有 `Create`。

---

## 5. 交叉检查的实测基线（L2 判断"改动有没有弄坏引用"时用）

`hmi_cross_check` 在 `SWT2_PEI_1026_Night` 上的全量结果（2026-11-30，0.5 s，纯本地）：

| 指标 | 实测值 | 备注 |
|---|---|---|
| HMI 变量 | **1960**（13 张变量表） | 与 `hmi_inventory` 一致 |
| 带 `<Connection>` 的 HMI 变量 | **1891**，全部指向 `HMI_Liaison_1` | 连接名由 XML 反推 |
| 其中 `<ControllerTag>` 能解析到全局 PLC 变量的 | **95** | 只有这 95 条是"真能落到 PLC 变量表里"的绑定 |
| 未匹配的绑定 | **1796** | **全部是 DB 变量**：PLC 变量表只装全局变量 |
| 这些绑定点名的数据库 | **225 个**，其中 **224 个**存在导出块 | DB 接口读取器（L2 步骤）能解掉这一大片 |
| 画面变量引用 | **3055 次 / 268 屏 / 1459 个 distinct 变量** | |
| 引用了不存在 HMI 变量的引用 | **348** | 多为跨工程模板残留，属工程侧现状 |
| PLC 全局变量（7 张表） | **640**，其中 **545** 个无任何 HMI 引用 | |

**口径差异必须并列记录，不许互相覆盖**：调研报告说"1891 个变量指向 `HMI_Liaison_1`"，本轮实测
**带 `<Connection>` 的变量正是 1891**（一致）；但"能绑到 PLC 变量"的只有 **95** 条 `<ControllerTag>`，
其余 1796 条指向 DB 内部变量。早先单张变量表的抽样里看到过 592 个 `<ControllerTag>`，
那是**一张表**的数，不是全工程——工具现在把两个口径都报出来并明说无法互相替代
（`connections.reportedByResearch` + `notes`），L2 立项时**不要**挑一个当另一个用。
---

## 6. L2 动工后的第一件事：一次真实往返

这四条前提都满足了，但它们**全部是"导出物之间"的验证**。还差一步，而它不属于前提，属于 L2 的第一个任务：

**导出 → 原样导入 → 再导出 → 用 `compareReadBack` 比。**

- 判据：`verdict` 必须是 `identical` 或 `semantically-identical`，`totalChanges = 0`；
- 已知会动的地方：导入会**重建对象**，Simatic ML 的 `ID` 可能重排（比较器不按 ID 匹配，所以这不是问题），
  但**顺序**可能变，如果 `compareReadBack` 报出成片的 `missing`/`added`，那说明匹配键要再加一层稳定标识；
- 屏号：导入时 `<Number>` 必须唯一，用 §2.4 的 `allocateScreenNumber` 取一个新号；
- 面板：导入时 `FaceplateTypeName` 必须在本工程存在，用 §2.3 的清单 + `hmi_validate` 的 `faceplate_types` 拦；
- 做完这一次，`docs/HMI-DEPENDENT-PROPERTIES.md` 里"未穷举"的声明才有继续填的依据。

**在跑完这一步之前，`compareReadBack` 的通过只证明"两次导出之间没有噪声"，不证明"导入真的没改东西"。**
这句话请原样保留在 L2 立项方案里。

---

## 6.1 这次往返已经做了（2026-11-30 实测）

**做法**：走**出货路径**，不是探针。`scripts/acceptance/l2-e2e.mjs` 在一个 TIA 会话里做四步：
`hmi_export` 导出 `0001_Start` → `hmi_import`（`name_suffix='_L2E2E'`、`screen_number='next_free'`）
把同一个文件导回 → `hmi_export` 导出新屏 → `compareReadBack` 判定。工程用的是 445 MB 副本，
结束时 `close_project(save=false)`，副本未被改动。

```
OK    open_project:  ...\SWT2_L2RT\SWT2_PEI_1026_Night.ap17
OK    hmi_export (source): 11221 ms, 1166874 B
OK    hmi_import (copy): 43936 ms, created '0001_Start_L2E2E' #23231
OK    hmi_export (copy): 4636 ms, 1169821 B
OK    compareReadBack: identical, 0 change(s) over 9083 compared, 29 renumbered, 0 explained by defaults
OK    close_project (no save): the copy is unchanged on disk

ACCEPTED: 6/6 step(s) ok, comparator accepted.
```

**判据达成**：`verdict = identical`、`totalChanges = 0`、9083 个属性逐个比对。
`0001_Start` 是带 **9 个面板实例**的屏，导入导出后 **9/9 都在**（探针侧另有一次独立测量）。

### 三条必须记住的实测事实

**① 屏号必须由导入方显式写入，而 `none` 导出里没有 `<Number>`。**
`Screen.GetAttribute("Number")` 抛 `EngineeringNotSupportedException`；`ExportOptions.None` 的导出物
**不含** `<Number>`（147 张屏全查，0 个），只有 `WithDefaults` 才写。所以：
- "文件里有没有屏号"不能当作"要不要分配"的条件——那样 `next_free` 会算出 `1` 并与被复制的屏撞号；
- 分配器必须**自己遍历全部屏**（每屏一次 `WithDefaults` 导出）才能拿到真实占用集合。
  本工程 147 屏 → `max = 23230`，新号 **23231** 被 TIA 接受并原样存回（`asked 23231, stored 23231`）。

**② TIA 会重排 `TabIndex`：29/61 个控件被 -1。**
相对顺序**完全保留**（61 个对象排序前后一致），只是把序列压实（跳过了从未使用的 `6`）。
这不是"丢了用户的制表顺序"，但**逐值比较会误报 29 处差异**。因此比较器新增
`RENUMBERED_PROPERTIES`（当前只有 `TabIndex`）：这类值**报告但不计入 `totalChanges`**，
报告里单列 `renumbered` 计数。

**③ 导入会重排多语言文本内部的空白。**
`<body><p>CM VQM<br />en cours</p></body>` 回来后变成
`<body>\r\n   <p>CM VQM<br />en cours</p>\r\n </body>`。文字完全一样，但**这是本次往返 28 处
"差异"的全部来源**。`normalize()` 因此新增一条：把 `>…<` 之间的空白折叠掉。
不碰非标签相邻的空白，所以 `"a   b"` 这种值仍然按原样比较。

> 三条合起来说明一件事：**"导入没改东西"这个结论只有在一个懂 TIA 重算行为的比较器上才成立**。
> 一个朴素的逐字节/逐属性 diff 会把一次完美的往返判成上百处差异——这正是 §2.2 当初坚持先做比较器的原因。

### 复现命令

```powershell
# 1) 先复制工程（导入会改它；脚本结束时 close(save=false)，但副本仍旧是保险）
# 2) 一条命令跑完四步并判定
node scripts/acceptance/l2-e2e.mjs --project <副本.ap17> --workspace <工作区> \
  --screen 0001_Start --out <临时目录>
# 退出码 0 = 判据达成
```

只判定、不重跑导入时，用两个已有导出物：
`node scripts/acceptance/l2-roundtrip.mjs --before <a.xml> --after <b.xml>`
（`--keep-root-name` / `--keep-number` 关掉两处身份归一，可看到原始差异）。
解释差异用 `node scripts/acceptance/l2-explain.mjs`，查制表顺序是否真的变了用
`node scripts/acceptance/l2-tabindex-order.mjs`。

---

## 6.2 L2-a 的属性算子也跑通了（2026-11-30 实测）

往返证明"**原样**导入不改东西"；这一节证明"**改**的东西真的改到了，且只改了它"。

**工具**：`hmi_edit_property`（第七个 HMI 工具，纯本地——不需要控制器、不需要开工程）。
**验收脚本**：`scripts/acceptance/l2a-e2e.mjs`，一条命令七步：
`hmi_export` → `hmi_edit_property`(dry run) → `hmi_edit_property`(写) → `hmi_import` →
`hmi_export` → `compareReadBack` → `hmi_compile`。

### 两组真实结果

**A. 普通属性（几何位置）**

```
--edit 'Hmi.Screen.Button#Bouton_1:Top=120' --edit 'Hmi.Screen.Button#Bouton_1:Left=40'

OK    hmi_import (edited copy): 26568 ms, created '0001_Start_L2A' #23231
OK    landed Hmi.Screen.Button#Bouton_1.Top: asked "120", read "120"
OK    landed Hmi.Screen.Button#Bouton_1.Left: asked "40", read "40"
OK    faceplate instances conserved: 9 before, 9 after
OK    hmi_compile: 0 error(s), 645 warning(s)
ACCEPTED: 14/14 step(s) ok
```

`compareReadBack`：**0 处意外差异**，2 处 = 请求的，29 处 = TIA 重排的 `TabIndex`（不计入）。

**B. 派生属性（必须与主属性配对）**

```
--edit 'Hmi.Screen.Line#Ligne_2:EndTop=380'                        # Height 0 → 应等于 126
--edit "Hmi.Screen.IOField#Champ d'E/S_2:FormatPattern=????"        # FieldLength 8 → 应等于 4

OK    landed Ligne_2.EndTop: asked "380", read "380"
OK    landed Ligne_2.Height: asked "126", read "126"          ← 算子自己改的
OK    landed Champ d'E/S_2.FormatPattern: asked "????", read "????"
OK    landed Champ d'E/S_2.FieldLength: asked "4", read "4"    ← 算子自己改的
ACCEPTED: 16/16 step(s) ok
```

**这两条是关键证据**：只写主属性（`EndTop` / `FormatPattern`），派生的 `Height` / `FieldLength`
由算子算出来补齐，TIA **整屏接受**、编译 `0 错误`。这正是 §3.10-B 里"不配对就整屏被拒"的反面。

### 一个被自己踩到的坑（值得记下来）

验收脚本第一版拿**改完的文件**当基准去比**再导出的文件**，于是"改成功了"读起来像"没改"——
`Top`/`Left` 两边都是 120/40，`compareReadBack` 判 `identical`，脚本却报 "2 requested-but-unchanged"。
**正确基准是导入前的原始导出**：请求的改动在两边应当不同，任何第三处差异才是失败。
判据改成"允许集 = 声明应用的那些 (object, property)，其余一律不算数"，并且**派生的单独标记**
（`expected/derived`），免得它混在允许集里看不出来。

### 复现

```powershell
node scripts/acceptance/l2a-e2e.mjs --project <副本.ap17> --workspace <工作区> `
  --screen 0001_Start `
  --edit 'Hmi.Screen.Button#Bouton_1:Top=120' `
  --out <临时目录>
# 退出码 0 = 请求的每个改动都在导入后按原值读回，且没有第三处差异
```

### 仍然做不到的（L2-a 的边界，别承诺过头）

- **不能新建/删除控件**：那是 L2-b（结构级），要重排 Simatic ML ID 并补齐新类型必填属性。
- **不能改控件类型**（Button → IOField）：需要换整块 XML，没有 XSD 可依。
- **不能改 `TabIndex`**：TIA 导入时重排，工具直接拒绝并说明原因。
- **派生属性表只有 3 条**（`Line.Height/Width`、`IOField.FieldLength`），是实测出来的，不是穷举的；
  遇到表外的派生关系，TIA 仍会拒整屏——`hmi_validate` 的 `dependent_properties` 是第二道闸。
- **改完必须自己走 `hmi_validate` → `hmi_import`**：`hmi_edit_property` 只改文件，不碰工程。

