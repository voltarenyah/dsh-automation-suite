# HMI L2 前提（L2 立项的起点）

> **状态**：2026-11-30 · 由 issue #32 产出 · 适用于 `packages/dsh-tia-openness-v17-min`
> **它回答什么**：L2 开工前**必须已经具备**的接口、**必须满足**的四条前提，以及**至今未验证**的一件事。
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

### 2.1 `hmi_validate` 在真实工程上**零误报**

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

### 2.2 "缺失 = 默认值"的**语义回读比较器**已实现

- **为什么**：等于默认值的属性会被**省略写出**（调研报告 §3.10-C：`Left` 对齐在 994 个 `TextField` 样本里显式出现
  **0** 次）。所以"回读没有" **≠** "没改成功"；没有这个比较器，L2 的每一次写入都只能靠肉眼判断成败。
- **怎么验证它满足了**：对同一张屏做一次**无改动**的往返（导出 → 原样导入 → 再导出），比较器必须报"零差异"；
  再做一次**只改一个默认值属性**（如把 `Left` 从缺省改成 0 再改回缺省），比较器必须报"语义相同"。
  两条都要有 fixture 级的单测，不是靠真机一次次看。
- **现状**：**未实现**（HMI-PLAN §5.3 第 2 条；L1 只导出，不比回读）。

### 2.3 **面板类型资产策略已定** ← 当前最大未决项

- **为什么**：L2-c（模板生成）要"派生带面板实例的新屏"。面板类型只能整屏 XML 出现（对象模型里没有
  `FaceplateInstance` 类型，调研报告 §3.9），所以**新屏用到的面板类型从哪来**决定了 L2-c 能不能做。
- **已知**：`library` 探针模式（`scripts/research/openness-hmi-probe/`，`HMI_PROBE_MODE=library`）**本次未跑通**——
  重建的 `probe.exe` 需要重新登记 Openness 白名单，那一次跑在"未登记 + 有残留 portal 进程"的状态下失败。
- **用户的判断（2026-11-30）**：项目库里的程序块也只能只读、不能编辑/发布新版本，faceplate 应该同理。
  **这是合理推断，但没有实证。**
- **怎么验证它满足了**：按白名单重新登记 `probe.exe`（`HKLM\SOFTWARE\Siemens\Automation\Openness\17.0\Whitelist\<App>.exe`
  含 `Path` / `DateModified` / `FileHash`），确认没有残留 `Siemens.Automation.Portal` 进程后，跑一次
  `HMI_PROBE_MODE=library`，记录"项目库里能不能读到面板类型、能不能实例化到画面"。
  **本文档不替用户下结论，也不去跑**（issue #32 明确说"只记方法"）。

### 2.4 屏号分配策略已定

- **为什么**：派生新屏必须分配未占用的 `<Number>`，否则 TIA 直接拒绝整屏。
- **已知**：清单里有 `screenNumber`（`hmi_export` 产出），所以"哪些号被占了"可查——
  但 `ExportOptions.None` 的导出物**不含 `<Number>`**（实测：None 时画面 XML 里没有该元素），
  `WithDefaults` 才有。**这一条已足够**：分配策略 = 读清单里全部 `screenNumber`，取 max+1（或用户指定），
  并在导入前用 `hmi_validate` 的 `screen_number` 再核一次。
- **现状（2026-11-30 实测补强）**：数据源具备且已验证——全量清单里 screens 家族 **147/147 都有 `screenNumber`**
  （None 导出时由一次复用的 `WithDefaults` 探测补齐）；弹窗/模板/滑入**没有 `<Number>`**（114 个弹窗的
  `WithDefaults` 导出里一个 `<Number>` 都没有，只有控件的 `BitNumber`），所以"取 max+1"只对 screens 家族成立。
  策略待 L2 立项时写成一句可执行规则。

---

## 3. 未验证项（必须如实记着）

| # | 未验证项 | 影响 | 验证方法 |
|---|---|---|---|
| U1 | **面板类型资产能否经项目库搬运** | L2-c 模板生成的前提（§2.3） | 重新登记白名单后跑 `HMI_PROBE_MODE=library` |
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