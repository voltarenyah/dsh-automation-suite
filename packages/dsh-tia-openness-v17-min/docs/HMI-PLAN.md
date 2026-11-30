# HMI 能力扩展实施方案（L0 / L1，预留 L2）

> **状态**：方案 · 2026-11-30 · 适用 `packages/dsh-tia-openness-v17-min`（`@automation-suite/tia-openness-v17`）
> **依据**：能力事实与实测数据全部来自 [`docs/research/openness-hmi-v17.md`](../../../docs/research/openness-hmi-v17.md)
> （下称"调研报告"），本文只做**方案与切分**，不重复证据。
> **分工**：L0 + L1 本文给到底；**L2 只在本文 §5 留接口与前提，由另一次立项做**。

---

## 0. 结论先行

| 问题 | 答案 |
|---|---|
| 新建插件还是并入？ | **并入** `@automation-suite/tia-openness-v17`，加一个 `./hmi` 工具行（调研报告 §11 的四条硬理由） |
| L0 是什么 | **只读盘点**：HMI 设备/画面树/变量/文本列表/脚本 + **HMI↔PLC 变量交叉检查**。0 写入 |
| L1 是什么 | **批量导出 + 清单 + 编译校验**：把 HMI 纳入"能看见、能存档、能编译、能比对"的闭环 |
| L2 现在做什么 | **只做三件准备工作**：目录约定、XML 手术接口签名、派生属性配对表。不实现算子 |
| 工作量 | 6 个 issue，其中 4 个是 L0/L1 实做，1 个是骨架与文档，1 个是验收 |

**一句话**：HMI 能力 = 现有包里的**第三个能力组**，走"XML 侧结构化读写"，不碰下载、不碰 Unified、不碰多用户。

---

## 1. 范围与不做的边界

### 1.1 范围内

- TIA Portal **V17** 经典 HMI（Comfort / Basic / RT Advanced）
- 画面 / 弹出画面 / 滑入画面 / 画面模板 / 永久区域
- HMI 变量表与变量、文本列表、图形列表、周期、VB 脚本
- **面板实例（faceplate）** 视为第一等公民：L0 要能数清、L1 导出必须不丢

### 1.2 明确不做（写进工具描述与 README，避免模型对用户许诺）

1. **不做下载 / 上线 / 启动运行系统** —— `HmiTarget` 没有 `DownloadProvider`（调研报告 §1.1）
2. **不做 WinCC Unified** —— V17 程序集里 `HmiUnified` 类型数 = 0（§2.2）
3. **不做多用户项目** —— 本轮范围外（§10 第 3 条已标"本期范围外"）
4. **不做 WinCC RT Professional** —— 手册明示 Openness 不支持
5. **不做"不导出 XML 就改属性"** —— API 侧全部 `EngineeringNotSupportedException`
6. **不做 L2 的编辑算子** —— 本方案只留接口（§5）

### 1.3 与既有决策的关系

| 决策 | 关系 |
|---|---|
| **D1**（能力维度含"覆盖范围：PLC only / 含 HMI"） | 本方案把这一格落实为"整屏 XML 读写 + 编译"，不含下载/控件级 API 编辑/Unified |
| **D31**（接口插件族不拆包，能力由 preset 装配） | 本方案**严格遵守**：不新建包，能力写成 `./hmi` 行 |
| **D23**（宿主行只放服务，工具行由 preset 声明） | HMI 工具走 `./hmi` 行，preset 不声明 = 该 agent 看不到 |
| **D12**（`engineeringAccess` 是对外唯一通道） | L0 的盘点结果若要给工程上下文插件用，走这个服务，不新开口子 |
| **D4**（能力文档 = description + skill + 一致性校验） | 每个 HMI 工具都要有"何时调用/怎么调用/结果怎么用"，并进覆盖矩阵 |

---

## 2. 落位形态（骨架）

```
packages/dsh-tia-openness-v17-min/
├── controller/
│   ├── OperationsHmi.cs              ← HMI 操作的统一入口 + 参数解析（新）
│   ├── OpennessHost.Hmi.cs           ← 设备/HmiTarget 解析、画树遍历、句柄重解析（新）
│   ├── OperationsHmiInventory.cs     ← L0：只读盘点（新）
│   └── OperationsHmiExport.cs        ← L1：批量导出 + 清单（新）
├── src/
│   ├── hmi/
│   │   ├── tools.ts                  ← hmi_* 工具定义（新）
│   │   └── xml-validate.ts           ← 纯静态校验（新，照 lad-validate.ts 的先例）
│   └── hmi-entry.ts                  ← `/hmi` 行入口（新）
├── docs/
│   ├── HMI-PLAN.md                   ← 本文
│   └── HMI-OUTPUT-CONTRACT.md        ← L1 的清单与目录契约（新）
└── package.json                      ← exports 增 "./hmi"
```

**三个必须遵守的既有约定**：

1. **`tools.ts` 不许再长**（D31 第 4 条点名"现在 117 KB / 26 个工具"的教训）。HMI 工具一律进 `src/hmi/tools.ts`。
2. **控制器操作白名单是双份**：`controller/Protocol.cs` 的 `OperationCatalog` + `src/protocol.ts` 的 `OPERATIONS`，
   两边**逐字逐序**一致，`matrix:check` 会比对。
3. **改了 `src/*.ts` 就必须跑 `npm run matrix:build`**（覆盖矩阵含代码指纹，否则 `matrix:check` 失败）。

---

## 3. L0 · 只读盘点

### 3.1 要解决什么

用户最常问的三个问题，今天模型答不了：

- "这个工程的 HMI 有多大、画面怎么组织？"
- "画面上用了哪些 PLC 变量？哪些 PLC 变量已经不存在了？"
- "142 张屏里哪些是面板拼的、哪些是手摆的？"

### 3.2 工具设计

**两个工具，不是一个**（读的代价差别太大）：

| 工具 | 何时调用 | 做什么 | 代价 |
|---|---|---|---|
| `hmi_inventory` | 想快速了解 HMI 规模与结构 | 遍历设备树与画面/变量表/文本列表/脚本的**元数据**，不导出 XML | 秒级 |
| `hmi_screen_detail` | 已经知道要看哪几张屏 | 导出指定屏到**临时目录**，解析 XML，返回控件/面板/绑定清单 | 单屏 0.1–1.2 MB |

**为什么拆开**：全量导出要 52 s / 59 MB（调研报告 §3.7）；而"工程有多大"这个问题不需要内容。
把两者混在一个工具里，模型会为了回答一个计数把 59 MB 写盘。

#### `hmi_inventory` 参数

```jsonc
{
  "device_name": "HMI_1",        // 可选：只报这一台；省略 = 全部 HMI 设备
  "include": ["screens", "tags", "text_lists", "graphics", "cycles", "scripts", "faceplates"],
  "max_items": 1000,             // 每个家族最多列多少条（默认 1000，与 list_plc_objects 同口径）
  "recursive": true              // 画面要递归走文件夹树；false 只看顶层
}
```

#### `hmi_inventory` 返回形状

```jsonc
{
  "devices": [
    {
      "device": "HMI_1",
      "software": "HMI_RT_1",
      "typeIdentifier": "OrderNumber:6AV2124-0GC01-0AX0/16.0.0.0",  // 面板型号，来自 DeviceItem
      "screens":      { "total": 147, "folders": 12, "items": [ /* name, folder, isTemplate... */ ], "truncated": false },
      "popups":       { "total": 114, "items": [...] },
      "slideins":     { "total": 4,   "items": [...] },
      "templates":    { "total": 3,   "items": [...] },
      "tagTables":    { "total": 13,  "tags": 1960, "items": [ { "name": "...", "tagCount": 641 } ] },
      "textLists":    { "total": 86,  "items": [...] },
      "graphicLists": { "total": 2,   "items": [...] },
      "cycles":       { "total": 19,  "items": [...] },
      "scripts":      { "total": 18,  "items": [...] },
      "connections":  { "total": 0,   "note": "integrated connections are not enumerable via the API; derive from tag XML" }
    }
  ],
  "totals": { "devices": 1, "screens": 147, "tags": 1960, "faceplateInstances": 336 }
}
```

> **`connections` 必须是 0 + 一句解释，不能是错误**。调研报告 §1.1 实测：`hmi.Connections` 返回 0，
> 而 1891 个变量在 XML 里都挂在 `HMI_Liaison_1` 上 —— 这是集成连接的正常状态，不是缺陷。

#### `hmi_screen_detail` 参数

```jsonc
{
  "device_name": "HMI_1",
  "screen_names": ["3200_VQM_Cav_A"],   // 必填，最多 N 张（建议上限 20，单次总字节设上限）
  "output_dir": "C:\\...\\_hmi_tmp",    // 必填：导出的落点（临时目录即可，由调用方决定）
  "include_faceplate_bindings": true    // 是否解析接口属性绑定（面板实例的关键视图）
}
```

返回：每张屏的控件按类型计数、面板实例清单（类型名/对象名/接口绑定）、引用的 HMI 变量名。

### 3.3 HMI ↔ PLC 交叉检查（L0 里最有价值的一块）

**两个方向，都必须支持**：

| 方向 | 数据来源 | 用途 |
|---|---|---|
| HMI 变量 → PLC 变量 | HMI 变量 XML 的 `<ControllerTag>` | "这个 HMI 变量绑的是哪个 PLC 变量" |
| 画面控件 → HMI 变量 | 画面 XML 里 `<Tag TargetID="@OpenLink">` | "这个按钮写的是哪个变量" |

**能否判"绑了不存在的 PLC 变量"**：需要 PLC 侧的变量清单。**这一条放在 L1**（`hmi_cross_check`），
因为要读 PLC 侧数据，成本与失败面都比 L0 大。L0 只把两个方向的**原始引用关系**列出来。

> 证据：调研报告 §3.2 与 §3.9。画面 XML 里是 `<Tag TargetID="@OpenLink"><Name>…</Name>`；
> HMI 变量的 `<ControllerTag>` 才是 PLC 变量绑定（`<Name>Cav_A.Name_DF</Name>` + `<Connection>HMI_Liaison_1</Connection>`）。

### 3.4 控制器的三条硬要求

1. **每次操作重解析 `HmiTarget`**。调研报告 §3.4 实测：一次失败的 `Import` 会让整条句柄链 disposed。
   L0 只读，但这个习惯必须从第一天就建立，否则 L1/L2 会踩。
2. **设备遍历必须走 `DeviceGroups` + `UngroupedDevicesGroup`**。`project.Devices` 只返回 1 台设备，
   真实工程有 18 台（调研报告 §3.1 的踩坑）。现有 `OpennessHost` 已有正确实现，复用，不要重写。
3. **`max_items` 的语义与 `list_plc_objects` 一致**：只截断、不提供 offset（`DEFAULT_LIST_MAX_ITEMS = 1000`）。

### 3.5 验收（L0）

- [ ] 对 `SWT2_PEI_1026_Night` 跑 `hmi_inventory`，数字与调研报告 §3.2 一致：
      147 屏 / 114 弹窗 / 4 滑入 / 3 模板 / 13 表 / 1960 变量 / 86 文本列表 / 2 图形列表 / 19 周期 / 18 脚本
- [ ] **面板实例计数 336，覆盖 142 张屏**（调研报告 §3.9）—— 这是"面板不丢"的硬指标
- [ ] 对没有 HMI 的工程（`PEI_SinoARP_SWT2`，只有 PLC）跑同一个工具，返回 `devices: []` + 明确说明，**不报错**
- [ ] `hmi_screen_detail` 对 1 张 1.17 MB 的屏能在 30 s 内返回，且列出面板接口绑定
- [ ] 单测：`hmi_inventory` 的渲染文本、`connections: 0` 的解释、`max_items` 截断标记

---

## 4. L1 · 批量导出 + 清单 + 编译校验

### 4.1 要解决什么

- "把 HMI 纳入版本管理/交付评审" —— 需要**可 diff 的文件树 + 可审计的清单**
- "改完之后还编译得过吗" —— 需要**结构化编译结果**
- "导入前能不能先拦住明显的错" —— 需要**静态校验**

### 4.2 工具设计

| 工具 | 何时调用 | 做什么 |
|---|---|---|
| `hmi_export` | 要把 HMI 落盘/存档/比对 | 批量导出画面/变量表/文本列表/脚本到 `output_dir`，写 `_manifest.json` |
| `hmi_compile` | 改完 HMI 或想确认工程健康 | `ICompilable.Compile()`，返回 state / errors / warnings / messages |
| `hmi_validate` | **导入前**（L2 用，L1 先建好） | 纯静态校验 XML，不需要 TIA |
| `hmi_cross_check` | 评审前 | HMI 变量 ↔ PLC 变量双向比对，报"引用了不存在的 PLC 变量" |

#### `hmi_export` 参数

```jsonc
{
  "device_name": "HMI_1",                       // 可选
  "output_dir": "<workspace>/hmi",             // 可选：默认 <workspace>/hmi（版本化，独立提交）
  "categories": ["screens", "tag_tables", "text_lists", "scripts"],  // 默认全部
  "screen_kinds": ["screens", "popups", "slideins", "templates"],    // 画面类细分
  "screen_names": ["0001_Start"],               // 可选：只导这几张
  "write_manifest": true,                       // 默认 true
  "export_options": "none"                      // none | with_defaults | with_readonly
}
```

#### 目录与清单契约

**必须与 PLC 侧同构**，否则下游（工程知识图谱、版本管理）要写两套解析：

```
<output_dir>/
├── _manifest.json
├── screens/
│   ├── <user group path>/<name>.xml      # 画面（用户组路径保留）
│   └── ...
├── popups/  slideins/  templates/
├── tag_tables/<name>.xml
├── text_lists/<name>.xml
├── graphic_lists/<name>.xml
└── scripts/<name>.xml
```

> 与 `export_blocks` 的差异要说清：PLC 侧是 `blocks/ types/ tag_tables/` 三个家族；
> HMI 侧多出画面类细分（`screens/popups/slideins/templates`）。**同构的是清单格式，不是文件夹名。**

**清单沿用 `_manifest.json` schemaVersion 1 的骨架**，新增字段：

```jsonc
{
  "schemaVersion": 1,
  "protocol": 1,
  "generatedBy": "TiaOpennessV17Min.Controller",
  "device": "HMI_1",
  "software": "HMI_RT_1",
  "exportOptions": "none",
  "categories": ["screens", "tag_tables"],
  "failureCount": 0,
  "targets": [                                  // ← HMI 版用 targets，包含 screens 等
    {
      "category": "screens",                    // screens | popups | slideins | templates | tag_tables | ...
      "name": "0001_Start",
      "group": "999_Bibliotheque/",
      "file": "screens/999_Bibliotheque/0001_Start.xml",
      "bytes": 1166874,
      "sha256": "…",
      "verified": true,
      "screenNumber": 13200,                    // ← HMI 特有：屏号（复制屏必须唯一）
      "faceplateInstanceCount": 9               // ← HMI 特有：面板实例数，用于"面板没丢"的断言
    }
  ],
  "failures": [ { "category": "screens", "name": "...", "code": "export_failed", "message": "..." } ]
}
```

**三个 HMI 特有的清单字段，理由**：

- `screenNumber`：调研报告 §3.9 实测，复制屏只改名字会撞 `screen number ... is not unique`。
  清单里记着实际屏号，L2 派生新屏时可以直接分配未占用号。
- `faceplateInstanceCount`：本工程 336 个实例，导出最容易悄悄丢的就是它们。
  有了这个数，"导出前后一致"才是可断言的事实，而不是"看起来都在"。
- `group`：用户文件夹路径。画面必须**递归走 `Folders`** 才能拿全（调研报告 §2）。

#### `hmi_compile` 参数

```jsonc
{
  "device_name": "HMI_1",
  "software_name": "HMI_RT_1",
  "dry_run": true,          // 默认 true；与 PLC 侧同口径
  "max_messages": 200       // 默认 200，避免 645 条警告刷屏
}
```

返回：`state` / `errorCount` / `warningCount` / `durationMs` / `messages[]`。
基线：**30.3 s / 0 错误 / 645 警告**（调研报告 §3.4）—— 验收时把这组数当参照，不要求逐字相等。

#### `hmi_validate` 参数（L1 建好，L2 用）

```jsonc
{
  "files": ["C:\\...\\0001_Start.xml"],
  "checks": ["root_object", "unique_ids", "screen_number", "faceplate_types", "dependent_properties"]
}
```

**五类检查，全部来自实测撞过的失败**：

| 检查 | 拦的是什么 | 证据 |
|---|---|---|
| `root_object` | 拿单变量 XML 去导表 ⇒ `out of context for the Simatic ML file` | §3.5 第 1 条 |
| `unique_ids` | 克隆后 ID 重复 ⇒ `Duplicate Simatic ML ID` | §3.5 第 2 条 |
| `screen_number` | 复制屏不换屏号 ⇒ `screen number ... is not unique` | §3.9 第 3 条 |
| `faceplate_types` | 面板类型不存在 ⇒ `Cannot create the 'Hmi.Screen.FaceplateInstance'` | §3.9 第 4 条 |
| `dependent_properties` | `Line.Height←端点`、`IOField.FieldLength←FormatPattern` 不配对 ⇒ 整屏拒绝 | §3.10-B |

> **`dependent_properties` 在 L1 只做"检测+报告"，不做"自动修正"**。修正规则属于 L2 的算子。

**`faceplate_types` 需要工程上下文**（"这个工程有没有这个面板类型"）。两种实现：
① 传 `device_name`，控制器侧查；② 传一份已知类型清单。**L1 选 ②**（纯静态、不需要 TIA、单测容易写），
由 `hmi_export` 的清单另外产出一份 `faceplate_types.json`。

### 4.3 性能与超时

| 操作 | 实测基线 | 建议 |
|---|---|---|
| 全量导出 385 文件 / 59.1 MB | 52.1 s | `requestTimeoutMs` 默认 300 s 够用 |
| 单屏导出 | 0.1–1.2 MB，秒级 | — |
| HMI 编译 | 30.3 s | 大工程要调大 |
| 变量表导出 | 641 变量 5.95 MB / 12.1 s | 大工程按变量数线性增长 |

**大工程提醒**：默认 300 s 对"1155 块 PLC + 147 屏 HMI"的项目勉强够；README 里要写清怎么调。

### 4.4 验收（L1）

- [ ] `hmi_export` 全量导出 `SWT2_PEI_1026_Night`：**385 文件 / 59.1 MB / 52 s 量级**，
      `_manifest.json` 里 `targets` 覆盖全部对象，每个 `sha256` 可独立复核
- [ ] **面板实例数守恒**：清单里 `faceplateInstanceCount` 之和 = 336
- [ ] `hmi_compile` 返回结构化结果，`errorCount = 0`
- [ ] `hmi_validate` 对**五类已知坏 XML** 各自报出正确的检查项（每类都要有一个 fixture）
- [ ] `hmi_validate` 对**正常的导出物零报警**（否则预检会误拦合法导入，比没有预检更糟）
- [ ] `hmi_cross_check` 在真实工程上跑通，输出"引用但不存在的 PLC 变量"清单
- [ ] 覆盖矩阵 `matrix-data.mjs` 里 HMI 两章（49 条叶子）逐条更新状态，`matrix:check` 通过

---

## 5. L2 预留（本方案只做接口，不做算子）

L2 分三层（调研报告 §3.10-G）：**L2-a 属性级编辑 / L2-b 结构级编辑 / L2-c 模板生成**。
三层共用同一条管线，本方案只把**管线的接缝**定义清楚。

### 5.1 现在就要定的三件事

| # | 要定的 | 为什么现在定 | 本方案的交付 |
|---|---|---|---|
| 1 | **目录约定** | L1 导出的落点就是 L2 的输入；L2 再改就来不及 | `hmi_export` 的目录结构 + 清单字段（§4.2） |
| 2 | **XML 手术接口签名** | L1 的 `hmi_validate` 要能直接被 L2 复用 | `hmi_validate` 的 `checks` 枚举（§4.2） |
| 3 | **派生属性配对表** | 这张表是 L2 最贵的资产，且**没有官方来源**，只能实测积累 | 建一份 `docs/HMI-DEPENDENT-PROPERTIES.md`，L1 先填已实测的两条 |

### 5.2 派生属性配对表（L1 先建表，内容随实测增长）

| 主属性 | 派生属性 | 规则 | 证据 |
|---|---|---|---|
| `Line.EndTop` / `EndLeft` / `StartTop` / `StartLeft` | `Line.Height` / `Width` | 端点变化后重算，TIA 会给出"推荐值" | §3.10-B |
| `IOField.FormatPattern` | `IOField.FieldLength` | `?` 的个数 = `FieldLength` | §3.10-B |

> **这张表必须标明"未穷举"**。手册没有属性可写性/依赖关系的清单，
> `GetAttributeInfos()` 只回 `Name`（调研报告 §3.3）。表里每一条都要有实测出处，不写"应该"。

### 5.3 L2 启动前必须满足的前提

1. **L1 的 `hmi_validate` 在真实工程上零误报** —— 否则 L2 每次导入都在赌
2. **"缺失 = 默认值"的语义比较器** —— 调研报告 §3.10-C：`Left` 对齐在 994 个样本里显式 0 次，
   回读没有 ≠ 没改成功。这个比较器 L2 必做，L1 不建（L1 只导出，不比回读）
3. **面板类型资产策略定了** —— 调研报告 §10 第 6 条仍是**未验证**：
   "搬运面板定义"这条路没跑通（`library` 模式因白名单问题失败）。用户判断
   "项目库里的程序块只能只读、不能改，faceplate 应该同理"，**这是合理推断但没有实证**。
   L2 要设计模板派生，必须先把这条要么证实、要么绕开。
4. **屏号分配策略** —— 派生新屏要分配未占用的 `<Number>`。L1 的清单里有 `screenNumber`，够用。

### 5.4 L2 明确不做（即使立项）

- 改控件类型（Button → IOField）—— 没有 schema，只能整块换模板
- 不用 XML 的直接编辑 —— API 侧 0 能力
- 下载到面板

---

## 6. 切分：6 个 issue

| # | 标题 | 层 | 依赖 | 规模 |
|---|---|---|---|---|
| 1 | HMI 能力骨架：`./hmi` 行 + 控制器命名空间 + 覆盖矩阵基线 | 基础 | — | 小 |
| 2 | L0：`hmi_inventory` 只读盘点 | L0 | 1 | 中 |
| 3 | L1：`hmi_export` 批量导出 + 清单契约 | L1 | 1 | 中 |
| 4 | L1：`hmi_compile` + `hmi_validate` 静态校验 | L1 | 1, 3 | 大 |
| 5 | L1：`hmi_cross_check` HMI ↔ PLC 双向交叉检查 | L1 | 2, 3 | 中 |
| 6 | L0/L1 端到端验收 + 文档 + 决策记录 | 验收 | 2–5 | 中 |

**为什么 issue 1 单独拆**：`./hmi` 行、`OperationsHmi*.cs` 文件、`OPERATIONS`/`OperationCatalog` 双白名单、
覆盖矩阵的 HMI 两章状态 —— 这些是**所有后续 issue 的公共地基**，混在第一个功能 issue 里会让每个
issue 都要改同一批文件，冲突率和返工都高。

**为什么 `hmi_compile` 与 `hmi_validate` 合成一个**：两者都是"导入/写出之后判断对不对"，
且 `hmi_validate` 的五类检查里有两类（`screen_number`、`faceplate_types`）需要清单里的字段，
天然接在 `hmi_export` 后面。

---

## 7. 与下游的关系

| 下游 | 怎么用 HMI 导出物 | 本方案要保证 |
|---|---|---|
| 工程知识图谱（`engineering-graph`） | 解析 `source/<device>/` 下的 XML | 目录结构稳定、清单可解析 |
| 版本管理（`version-control`） | 把 HMI 导出物纳进 git、做 diff | XML 稳定可 diff（实测成立）、清单不含绝对路径 |
| 工程文本翻译（已有先例） | HMI 文本在画面 XML 的 `<p>` 里 | L1 不碰文本，但导出物要能被现有工具读 |
| 工程上下文（`engineering-context`） | 通过 `engineeringAccess` 要 HMI 盘点 | L0 的能力要能经 `engineeringAccess` 暴露一个方法 |

**最后一条要特别注意**：`engineeringAccess` 现在只有具名方法、**没有通用 `request` 透传**
（调研报告 §11.1 第 2 条）。如果下游要 HMI 数据，正确做法是**给这个服务加一个具名方法**
（如 `readHmiInventory`），而不是把控制器白名单暴露成公共 API。

---

## 8. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| **句柄毒化**：一次失败让整条链 disposed | L1/L2 后续操作全废 | 每个操作重解析 `HmiTarget`；失败的导入后强制要求重新 `open_project` 或重走设备树 |
| **派生属性未穷举** | L2 导入被拒 | L1 只检测不修正；表里每条标实测出处；未验证的进 §5.2 待办 |
| **XML 无 XSD、版本绑定** | 模板资产换 TIA 版本就失效 | 清单里记 `Engineering version`；README 写死"仅 V17" |
| **面板类型资产不可搬运**（未验证） | L2 跨工程派生受阻 | §5.3 第 3 条列为 L2 启动前提，不假设可行 |
| **大工程超时** | 导出/编译中断 | README 写清 `requestTimeoutMs` 怎么调；导出分批（按 `categories`） |
| **集成连接导不出** | 变量绑定关系不完整 | 从变量 XML 的 `<Connection>` 反推，工具描述里写清这个限制 |
| **安全程序拦截** | 含 F 变量的表导入被拒（§3.5 第 3 条） | 工具描述写明"碰到 F 侧变量需先登录安全程序" |

---

## 9. 参考

- 调研报告（证据来源）：[`docs/research/openness-hmi-v17.md`](../../../docs/research/openness-hmi-v17.md)
- 探针源码（可复现实测）：[`scripts/research/openness-hmi-probe/`](../../../scripts/research/openness-hmi-probe/)
- 输出契约先例：[`OUTPUT-CONTRACT.md`](OUTPUT-CONTRACT.md)
- 静态预检先例：[`src/lad-validate.ts`](../src/lad-validate.ts)（纯静态、不需 TIA、真实语料零误报）
- 分阶段方案先例：[`HARDWARE-PARAMETERS-PLAN.md`](HARDWARE-PARAMETERS-PLAN.md)
- 落位论证（为什么并入而不拆包）：调研报告 §11
