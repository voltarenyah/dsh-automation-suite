# TIA Portal Openness 对 HMI 的支持到什么程度 —— 能力调研与是否纳入的评估

> **状态**：调研结论 · 2026-11-29 · 适用：`packages/dsh-tia-openness-v17-min`（V17 接口插件族）
> **口径**：本机 **TIA Portal V17 Update 7**（`1700.7.501.6`）+ Openness V17，实机工程
> `SWT2_PEI_1026_Night`（1 台 TP1200 Comfort 面板，`HMI_1` / `HMI_RT_1`，18 台设备）。
> **证据分三层**，正文逐条标注：
> **【实测】** = 本次在本机真实工程上跑出来的（探针源码见 §9，输出可复现）；
> **【手册】** = Siemens 官方 Openness 手册原文（附章节/页码/链接）；
> **【API】** = 反编译本机 `Siemens.Engineering.dll`（V17）得到的公开类型与成员。
>
> **一句话结论**：Openness 对**经典 HMI（Comfort/Basic 面板、RT Advanced）的支持是"整屏 XML 交换 + 编译"**，
> 不是"对象级建模"。**读得到、导得出、编得了、建得了设备**；**改不了单个控件/单个属性**（只能整屏替换），
> **下不了载**。所以 HMI 能力值得做，但它的产品形态必须是"**XML 侧的结构化读写 + 校验 + 编译**"，
> 而不是 PLC 侧那种"对象级增删改"。**建议按 L0/L1 分档，先做只读盘点与批量导出，再决定要不要做生成。**
>
> **范围前提（2026-11-29 确认）**：只做 **V17 经典 HMI**；**不做 WinCC Unified**；**不做多用户项目**；
> **面板实例（faceplate）按第一等公民对待**（本工程 142/147 张屏靠它拼装）。
> **落位结论**：并入现有 `@automation-suite/tia-openness-v17` 包，加一个 `./hmi` 工具行即可，
> **不新建插件** —— 完整论证见 §11。
> **WinCC Unified 在 V17 这边等于没有**（本机 V17 程序集里 `HmiUnified` 命名空间类型数 = 0），要碰 Unified 就是 V18+/V20 的另一个包。

---

## 1. 结论摘要

### 1.1 支持程度（一张表）

| 能力 | Openness V17 能不能做 | 证据 |
|---|---|---|
| 枚举 HMI 设备、HMI 软件（`HmiTarget`） | ✅ 能 | 【实测】18 台设备里找到 `HMI_1` → `HMI_RT_1` |
| 枚举画面 / 弹出画面 / 滑入画面 / 画面模板 | ✅ 能（**必须递归走文件夹树**） | 【实测】147 + 114 + 4 + 3 |
| 枚举 HMI 变量表 / 变量 | ✅ 能 | 【实测】13 表 / 1960 变量 |
| 枚举文本列表 / 图形列表 / 周期 / VB 脚本 | ✅ 能 | 【实测】86 / 2 / 19 / 18 |
| 枚举 HMI 连接 | ⚠️ `hmi.Connections` 返回 **0**，但 1891 个 HMI 变量在 XML 里都指向 `HMI_Liaison_1` | 【实测】两者并不矛盾：`HMI_Liaison_1` 是 TIA 给**集成连接**的默认命名，API 的 `Connections` 组合里没有它；**推断**（未单独验证）：连接是隐式集成连接，只能从变量 XML 的 `<Connection>` 反推 |
| **导出整屏 XML** | ✅ 能，`Screen.Export` | 【实测】单屏 1.17 MB |
| **导出变量表 / 单个变量 / 文本列表 / 脚本 / 全局元素 / 画面总览** | ✅ 能 | 【实测】变量表 5.95 MB（641 变量）|
| **读取控件级属性（坐标、文本、绑定）** | ❌ 只能从 **XML** 里读，对象模型里没有 | 【实测】`Screen.GetAttributeInfos()` 只有 1 个 `Name`；【API】无画面项类型 |
| **修改单个属性（改标题、改坐标、改绑定）** | ❌ API 侧全部 `EngineeringNotSupportedException` | 【实测】`SetAttribute` 6 个属性全抛 |
| **改 XML 里的控件位置/尺寸/颜色/绑定** | ✅ **能，命中率 98%**（55 个属性 54 个生效） | 【实测】§3.10：逐属性扫描 + 124 个对象全量改 |
| **在 XML 里克隆 / 删除控件** | ✅ 能（`ID` 必须重编，否则 `Duplicate Simatic ML ID`） | 【实测】§3.10-E：Button 23→25、Rectangle 50→49 |
| **换控件/面板实例的 PLC 变量绑定** | ✅ 能，改 `<Name>` 即可 | 【实测】§3.10-E、§3.9：旧绑定 0 处、新绑定 1 处 |
| **新建画面** | ❌ 没有 `ScreenComposition.Create`；只能 `Import(XML)` 或 `CreateFrom(库)` | 【API】【实测】 |
| **导入整屏 XML（含改名、改文本）** | ✅ 能，且改动可回读 | 【实测】round-trip：12 处标题改写 → 导入 → 再导出 12 处全在 |
| **新建/导入 HMI 变量表、单个变量** | ✅ 能（**XML 根对象必须是 `Hmi.Tag.TagTable`，且 ID 唯一**） | 【实测】3 个克隆变量 → 新表导入成功 |
| **新建 HMI 设备（选型）** | ✅ 能，`Devices.CreateWithItem("OrderNumber:<MLFB>/<catalog 版本>")` | 【实测】建出 TP1200/TP1500 各一台，带 `HmiTarget` |
| **删除画面 / 变量表 / 文本列表 / 用户文件夹** | ✅ 能 | 【实测】 |
| **编译 HMI 软件** | ✅ 能，`GetService<ICompilable>().Compile()` | 【实测】30.3 s，0 错误 / 645 警告 |
| **下载到面板 / 启动运行系统** | ❌ **没有**（`HmiTarget` 无 `DownloadProvider`） | 【实测】服务返回 null；【手册】下载章节只讲 PLC |
| **改画面尺寸 / 画面号 / 背景色等画面属性** | ❌ 只读；要改只能"导出 XML → 改 → 覆盖导入" | 【实测】 |
| **WinCC Unified（RT Unified）** | ❌ 本机 V17 程序集里没有 `HmiUnified` | 【API】类型数 = 0；【手册】V17 手册却有 §5.11 整整 160 页 |

### 1.2 五条会决定架构的事实

1. **HMI 在 Openness 里没有"对象级编辑"这一层。** 经典 HMI 的 `Screen`、`Tag`、`TagTable`、`TextList`
   这些对象，`GetAttributeInfos()` 只回 **1～2 个属性**（`Name`、少数 `IsSystemObject`），而且**全只读**。
   控件（按钮、IO 域、面板实例、趋势…）在对象模型里**根本没有类型**——V17 程序集里
   `Siemens.Engineering.Hmi.*` 共 **202 个类型**，`Hmi.Screen` 下 55 个类全是"容器"
   （`Screen` / `ScreenComposition` / 各种 `Folder` / `*LibraryType` / `FactoryFacade`），
   按 `ScreenItem|Button|IOField|TextField|GraphicView|Gauge` 匹配**命中 0 个画面项类型**。
   这不是"还没暴露"，是**设计如此**：画面内容只以 Simatic ML XML 存在。
2. **所以 HMI 能力的正确形态是"XML 侧的结构化读写"。** 任何"改一个控件"的需求，都要走
   `Export(XML) → 在 XML 上做结构化编辑 → Import(Override)` 这条闭环，而且**粒度是一次整屏**。
   **但这不等于"改不了"**：§3.10 实测 55 个控件属性里 54 个生效（98%），克隆/删除/换绑定也都成立，
   一次导入可批量改**同类全部对象**（124/124 生效）。⇒ "只能整屏替换"是**成本**，不是**能力**上限。
3. **画面 XML 没有官方 XSD。** 【手册】明写"导出格式是内部的、仅对当前 Openness 版本有效、未来版本可能变化"。
   本机 `PublicAPI\V17\Schemas\` 下 18 个 xsd **全是 PLC/SW 侧**，文件名含 `Hmi` 的 0 个。⇒ 生成能力只能"以导出物为模板"，
   版本绑定，换 TIA 版本必须重做模板回归。
4. **整屏替换有硬约束**：导入时设备类型必须一致、画面名必须唯一（重名直接报 `The name ... is not unique`）、
   尺寸要与设备一致、导入后 Z 序会被"一致性修复"改动。
5. **失败会"毒化句柄"**：一次 `Import` 抛异常后，绑定到该 `HmiTarget` 的所有句柄都变成 disposed
   （【实测】后续 5 个操作全部 `EngineeringObjectDisposedException`）。控制器必须**每次操作重解析句柄**，
   这是个必须写进协议设计的事实。
6. **改 XML 有三个必须内建的规矩**（§3.10）：① 派生属性必须与主属性一起改（`Line.Height←端点`、
   `IOField.FieldLength←FormatPattern`），否则**整屏导入被拒**；② 等于默认值的属性会被省略写出，
   所以"回读没有"≠"没改成功"，比较器必须按默认值解释缺失；③ 只改对象**自己的** `AttributeList`，
   嵌套子对象（`RangeAppearanceAnimation` 等）另有一套同名属性。

---

## 2. 能力地图：五个面

```
                  ┌──────────────────────────── Openness V17 的 HMI 面 ────────────────────────────┐
  工程/设备层      │ Project.Devices → Device → DeviceItem → SoftwareContainer → HmiTarget          │
                  │   ✅ 枚举 / ✅ 建（OrderNumber + catalog 版本）/ ✅ 删                          │
                  ├─────────────────────────────────────────────────────────────────────────────┤
  对象导航层      │ ScreenFolder / ScreenTemplateFolder / ScreenPopupFolder / ScreenSlideinFolder │
                  │ TagFolder / TextLists / GraphicLists / Cycles / VBScriptFolder / Connections │
                  │   ✅ 全部可枚举（画面类必须递归走 Folders）                                      │
                  ├─────────────────────────────────────────────────────────────────────────────┤
  数据面（读）    │ GetAttributeInfos → 只有 Name 等 1~2 个；控件级属性只能在 XML 里              │
                  ├─────────────────────────────────────────────────────────────────────────────┤
  数据面（写）    │ ❌ SetAttribute 全不支持                                                       │
                  │ ✅ Export(XML) / Import(XML, Override) / CreateFrom(库) / Delete               │
                  ├─────────────────────────────────────────────────────────────────────────────┤
  动作层          │ ✅ ICompilable.Compile()（30 s 级，返回结构化结果）                              │
                  │ ❌ Download / Online / 仿真启动（HmiTarget 无 DownloadProvider）                 │
                  └─────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 手册侧的章节结构（V17，本地 CHM 解出来的目录）

`Functions for accessing the data of an HMI device`（§5.10）只有这些子节：
`Screens`（**只有**建用户文件夹、删画面、删模板、删整夹）、`Cycles`、`Text lists`、`Graphic lists`、
`Connections`、`Tag table`、`VB scripts`、`Deleting a user-defined folder`
（叶子能力共 **15 条**，见本仓覆盖矩阵 §149 子树）。

> **注意**：这一章**没有"创建画面"**这一节。手册从头到尾没有承诺过"Openness 能新建一个经典 HMI 画面"，
> 只能"导入"。

`Importing/exporting data of an HMI device`（§6.3，**34 条**能力）才是主战场：
`Screens`（导出全部/单屏/模板/弹窗/滑入/带面板实例/永久区域 + 对应导入）、`Tag tables`、`VB scripts`、
`Text lists`、`Graphic lists`、`Connections`、`Cycles`，外加 `Structure of an XML file` 与
`Structure of the data for importing/exporting` 两节格式说明。

### 2.2 版本差异：V17 / V18+ / Unified

| | 经典 HMI（Comfort / Basic / RT Advanced） | WinCC Unified |
|---|---|---|
| **V17（本机）** | ✅ 上述全部；程序集里 `Siemens.Engineering.Hmi.*` **202 个类型** | ❌ 程序集里 `HmiUnified` **0 个类型**（【API】实测） |
| **V17 手册** | §5.10 + §6.3 | 手册**有** §5.11（约 160 页），与本机程序集不一致 |
| **V20 安装包里的 "V17 API"** | 同 V17 | 同名程序集里 `HmiUnified` **809 个类型**（【API】） |
| **Unified 的画面导出** | — | ❌ `HmiScreen` 在任何版本都没有 `Export`/`Import`；只能 `Screens.Create(name)` 后**逐控件建** |

**怎么理解这个矛盾**：`HmiUnified` 不是独立 dll，而是打进 `Siemens.Engineering.dll` 的；
**同一"V17 API"的交付内容随安装形态变化**（装没装 WinCC Unified Engineering）。
所以对本仓的含义很直接：**V17 插件要不要做 Unified，先看目标机器装没装 Unified ES**；
要做 Unified 就是"另一套类型面"（809 个类型 vs 202 个），不该硬塞进 V17 包。

---

## 3. 本机实测：做了什么、结果是什么

### 3.1 测试对象

| 项 | 值 |
|---|---|
| 工程 | `SWT2_PEI_1026_Night`（`SWT2_PEI_1026_Night.ap17`，445 MB / 186 文件） |
| 工程来源 | `C:\Users\Ansel\Documents\dsh-automation-suite\SWT2_PEI_1026_Night\tia\...`（工作区副本，源工程未动） |
| HMI 设备 | `HMI_1`，`DeviceItem` TypeIdentifier = `OrderNumber:6AV2 124-0GC01-0AX0/16.0.0.0`（TP1200 Comfort） |
| HMI 软件 | `HMI_RT_1`（`Siemens.Engineering.Hmi.HmiTarget`） |
| 写路径测试 | 整工程**复制副本**后测，且**从不 Save**（测完 `project.Close()`） |
| 测试方式 | 自建 `probe.exe`（net48 / x64，只引用 Openness），四种模式：`read` / `write` / `roundtrip` / `bulk` |

### 3.2 读路径：全部通过

```
HMI TARGET: HMI_RT_1
[OK] GetService<ICompilable>()                    -> CompileProvider
[OK] GetService<DownloadProvider>()               -> null（无下载服务）
[OK] screens（递归 Folders）                       -> 147
[OK] screen templates                             -> 3
[OK] pop-up screens                               -> 114
[OK] slide-in screens                             -> 4
[OK] HMI tag tables / tags                        -> 13 / 1960
[OK] connections                                  -> 0 条（API 组合为空；1891 个变量挂在 HMI_Liaison_1 上，见 §1.1）
[OK] text lists                                   -> 86
[OK] graphic lists                                -> 2
[OK] cycles                                       -> 19
[OK] VB scripts                                   -> 18
[OK] Screen.Export（整屏）                         -> 1,166,874 B
[OK] Screen.Export(WithDefaults)                  -> 1,244,457 B
[OK] ScreenGlobalElements.Export                  -> 2,214 B
[OK] ScreenOverview.Export                        -> 1,928 B
[OK] TagTable.Export（641 变量）                   -> 5,950,168 B
[OK] Tag.Export（单变量）                          -> 7,379 B
```

### 3.3 对象模型的"空壳"程度（最关键的一条）

| 对象 | `GetAttributeInfos()` 返回 | `SetAttribute` |
|---|---|---|
| `HmiTarget` | **2**：`Author`, `Name` | 未逐项测 |
| `Screen` | **1**：`Name` | ❌ `set_Name is not supported` |
| `Tag` | **1**：`Name` | ❌ |
| `TagTable` | **2**：`IsSystemObject`, `Name` | — |
| `TextList` | **1**：`Name` | — |
| `Cycle` | **2**：`IsSystemObject`, `Name` | — |
| `ScreenTemplate` | **1**：`Name` | — |

对真实画面 `0001_Start` 逐属性试写：

```
Name=<NotSupported>  Width=<NotSupported>  Height=<NotSupported>
BackColor=<NotSupported>  ActiveLayer=<NotSupported>  Number=<NotSupported>
```

而这些属性**在 XML 里全都有**：

```xml
<Hmi.Screen.Screen ID="0">
  <AttributeList>
    <ActiveLayer>9</ActiveLayer>
    <BackColor>58, 120, 120</BackColor>
    <Height>480</Height>
    <Name>0001_Start</Name>
  </AttributeList>
  <LinkList> <Template TargetID="@OpenLink"><Name>PC_Bandeaux</Name></Template> </LinkList>
  <ObjectList>
    <Hmi.Screen.ScreenLayer ID="A" CompositionName="Layers"> … </Hmi.Screen.ScreenLayer>
```

> **结论**：Openness 对经典 HMI 是"**把 XML 递给你**"，不是"给你一棵可编辑的对象树"。
> 任何 HMI 功能设计如果假设"能改一个属性"，第一天就会撞墙。

### 3.4 写路径：能做的与不能做的

```
[OK]   创建用户画面文件夹                        -> created 'ZZ_Probe'
[OK]   导入整屏 XML（改过名以避免重名）             -> 1 screen imported: 'ZZ_Probe_Screen'
[FAIL] 改导入画面的 Name（SetAttribute）           -> 'set_Name' is not supported
[OK]   导入文本列表（改名后）                       -> 1 list imported: 'ZZ_Probe_Texts'
[OK]   编译 HMI 软件                              -> state=Warning errors=0 warnings=645 in 30.3 s
[OK]   删除导入的画面/文本列表/文件夹                -> 全部成功
[FAIL] 克隆整张 641 变量表再导入                    -> 「A password has been assigned for the safety program.
                                                     For changes with Openness you have to log in to the safety program.」
```

**能做的**（实测通过）：

| 操作 | 结果 |
|---|---|
| `ScreenFolder.Folders.Create("名")` | ✅ |
| `folder.Screens.Import(xml, ImportOptions.Override)` | ✅（XML 里改过名） |
| `ScreenComposition.Import`（根目录） | ✅ |
| `hmi.TextLists.Import(xml, Override)` | ✅ |
| `TagFolder.TagTables.Import(xml, Override)` | ✅（见下，有前提） |
| `screen.Delete()` / `table.Delete()` / `folder.Delete()` | ✅ |
| `hmi.GetService<ICompilable>().Compile()` | ✅ 结构化结果（State/ErrorCount/WarningCount/Messages） |

**不能做的**：所有 `SetAttribute`；任何"新建空画面"；任何"下载/上线"。

### 3.5 变量表导入的三个坑（都实测撞到了）

1. **XML 根对象必须是 `Hmi.Tag.TagTable`。** 拿"单变量导出"的 XML 去 `TagTables.Import` 会报
   `Import action was invoked on navigator 'TagTables' which is out of context for the Simatic ML file containing
   'Siemens.Engineering.Hmi.Tag.Tag' root object.` ⇒ 生成变量表必须**以整表导出物为模板**。
2. **XML 里的 `ID` 必须唯一。** 克隆 3 个变量时若照抄 `ID="1"`，报
   `Duplicate Simatic ML ID '1' found at line number 209…`。按块重编号后：

   ```
   [OK] build a 3-tag table (cloned tag bodies, new names) and import
        -> 1 table imported -> 'ZZ_Probe_Tags' with 3 tags: ZZ_Gen_1, ZZ_Gen_2, ZZ_Gen_3
   ```

3. **安全程序会拦。** 把整张 641 变量表（含 F 相关变量）克隆导入时被
   "safety program password" 拒掉。**HMI 变量表只要碰到 F 侧的变量，就要求先登录安全程序** ——
   这条与 PLC 侧 F 块的行为一致，必须写进工具描述。

### 3.6 决定性的 round-trip：证明"模板 → 生成 → 导入 → 回读"这条链路成立

这是"做 HMI 生成能力是否可行"的判据。做法：导出一个真实画面 → 在 XML 里改画面名 + 把 12 处
`<p>L1</p>` 标题改成 `GENERATED_CAPTION_42` → 导入成新画面 → 再导出 → 校验。

```
[OK] export one screen as the generation template   -> '0001_Start' -> 1,166,874 B; '<p>L1</p>' x12
[OK] rewrite screen name + every '<p>L1</p>'        -> 12 caption(s) rewritten
[OK] import the generated XML as a new screen       -> 1 screen: ZZ_RT_Screen
[OK] re-export and verify the caption survived      -> GENERATED_CAPTION_42 x12, original L1 x0
[OK] delete the generated screen                    -> deleted
```

⇒ **"以导出物为模板做结构化生成"这条路是通的**，而且改动能被 TIA 接受并持久化在工程对象里
（不是只改了文件）。

### 3.7 整工程 HMI 批量导出：性能基线

| 对象 | 数量 | 耗时 | 产物 |
|---|---|---|---|
| 画面 + 弹出 + 滑入 + 模板 | **268** | **37.3 s** | 268 个 XML |
| 变量表 | 13（1960 变量） | 12.1 s | 13 个 XML |
| 文本列表 | 86 | 2.3 s | 86 个 XML |
| VB 脚本 | 18 | 0.3 s | 18 个 XML |
| **合计** | **385 个文件** | **52.1 s** | **59.1 MB** |

单屏 2 KB ～ 1.11 MB，**平均 123 KB**（268 个画面类文件合计 32.1 MB；13 张变量表合计 24.9 MB）。
⇒ 一个中等工程的 HMI 全量导出是**一分钟级、几十 MB**，
和 PLC 侧"1152 块 / 70 MB / 分钟级"同一量级。**当前 `requestTimeoutMs` 默认 300 s 够用，大工程要调大。**

### 3.8 设备创建：能建，但 TypeIdentifier 有讲究

```
[OK]   OrderNumber:6AV2124-0GC01-0AX0/16.0.0.0  -> created; HMI_RT_2 screens=0 tagTables=1
[FAIL] OrderNumber:6AV2124-0GC01-0AX0           -> No hardware object found with the TypeIdentifer
[FAIL] OrderNumber:6AV2124-0MC01-0AX0//Landscape -> 同上（手册里的写法在这台机器上不成立）
```

⇒ 正确形态是 **`OrderNumber:<无空格 MLFB>/<catalog 版本>`**，且 **catalog 版本不能省**。
最稳的取法是"读项目里已有同类设备的 `DeviceItem.TypeIdentifier` 当模板"，而不是背手册。

### 3.9 面板实例（faceplate）：项目里到处用，而 API 里没有它们的类型

这一节是**追加实测**（2026-11-29，同一工程副本），因为面板实例是本工程 HMI 的实际组织方式。

```
[OK]   全工程 faceplate 实例统计
        -> 147 张屏里 142 张带面板实例，共 336 个实例；最密的一张 '3200_VQM_Cav_A' 有 11 个
[OK]   一张屏上的面板类型（3 种，全部来自用户库 999_Bibliotheque）
        -> 999_Bibliotheque@$@Fonctions Procede@$@VQM@$@VQM_Appel V 2.5.0
           999_Bibliotheque@$@Fonctions Procede@$@VQM@$@VQM_Control V 2.5.0
           999_Bibliotheque@$@IHM_Ecrans@$@Bandeau_Sup_Defaut V 2.5.0
[OK]   11 个「接口属性 ← HMI 变量」绑定，例如
        -> Actuator_Definition <- BPI_Int_Left_VQM_DB_Cav_A_HMI
[OK]   改掉其中 1 个绑定的变量名 -> 导入成新屏 -> 再导出
        -> faceplate 实例 11 个仍在，新绑定 <Name>Cav_A_Name</Name> 在，旧绑定已不存在
[OK]   对照组：只改画面名、不动绑定 -> 同样导入成功（说明上一行不是巧合）
[FAIL] 只改名、保留原屏号 -> 'screen number 13200 for screen ... is not unique for this device'
[FAIL] 把 FaceplateTypeName 改成不存在的类型 -> 导入被拒：
        Cannot create the 'Hmi.Screen.FaceplateInstance' object with Simatic ML ID '21'
```

**四条对架构有影响的结论**：

1. **面板实例没有对象模型。** `Siemens.Engineering.Hmi.*` 的 202 个类型里没有 `FaceplateInstance`；
   `Siemens.Engineering.Hmi.Faceplate.FaceplateLibraryTypeVersion` 只有一个 `Parent` 属性，
   没有 `Create`。**面板只能通过整屏 XML 出现**，无法"加一个面板实例"。
2. **但 XML 里的面板是完全可参数化的。** 每个实例是
   `<Hmi.Screen.FaceplateInstance>` + `<FaceplateTypeName>`（用户库全路径 + 版本号）+
   `<ObjectName>` + 几何（`Left/Top/Width/Height/Resizing`）+
   `<Hmi.Screen.InterfacePropertySimple>` 子树，接口属性上的 `<Tag TargetID="@OpenLink">`
   就是绑定。**换绑定 = 改一个 `<Name>`**，实测会被 TIA 接受并持久化。
3. **复制屏必须同时换两个东西**：画面名**和**屏号（`<Number>`）。只换名字是最容易犯的错，
   报错信息里出现的却是"屏号不唯一"。
4. **面板类型缺失会正面拒绝导入**（不是静默降级）。所以"模板要随包出货"这条不只是洁癖：
   目标工程没有那个面板时，导入直接失败。面板类型名的格式是
   `库名@$@文件夹@$@子文件夹@$@面板名 V <版本>`，**名字和版本都参与匹配**。

> 这一条把 L2 的形态又收紧了一格：模板生成的**最小可复用单元是"一张带面板的样板屏 + 它的面板类型资产"**，
> 而不是"一个控件"。对本工程这种 142/147 张屏都用面板的结构，这反而是**好消息**——
> 需要参数化的只有接口属性绑定，不需要逐个控件摆位。

### 3.10 控件的位置和参数到底能不能靠改 XML 改？（追加实测，2026-11-29）

这是"既然不能按控件改，那整屏 XML 里改坐标/颜色/绑定行不行"的直接回答。
**结论：行，而且命中率很高；但有三个必须知道的坑，其中一个会让整屏导入被拒。**

#### A. 一次改 55 个属性：54 个被接受

对 `0001_Start` 里 4 种控件各取一个实例，把它们**自身 `AttributeList` 里所有数值型和颜色型属性**
一次性改掉（数字 +3，颜色改蓝通道），导入一次，再导出逐个比对：

| 控件 | 候选属性 | KEPT | REVERTED | DROPPED |
|---|---|---|---|---|
| Button `Bouton_1` | 17 | 17 | 0 | 0 |
| TextField `Champ de texte_2` | 13 | 13 | 0 | 0 |
| IOField `Champ d'E/S_2` | 17（`FieldLength` 已排除，见 B） | 16 | **1**（`TabIndex`） | 0 |
| Rectangle `Rectangle_15` | 8 | 8 | 0 | 0 |
| **合计** | **55** | **54（98%）** | 1 | 0 |

唯一被回退的是 IOField 的 `TabIndex`（写 2，回来是 `-1`）：这是**制表顺序**，TIA 按屏幕上的
Z 序/创建序自己重排，不接受外部指定。方向正确：它不是几何也不是外观。

#### B. 坑一：派生属性必须和"主属性"一起改，否则**整屏导入被拒**

一行的 `Height` 是由两个端点算出来的，不是独立量。只改 `EndTop` 不改 `Height`：

```
[FAIL] import -> NonRecoverableException
       Cannot create the 'Hmi.Screen.Line' object with Simatic ML ID '62' ...
       The dependent property "Height" of object "Ligne_2" has an invalid value.
       The recommended value is "126" because the main property "EndTop" has the value "380".
```

把 TIA 自己推荐的 `126` 一起写上，就通过了，而且几何正是要的：

```
[OK] import -> 1 screen(s)
[OK] re-export -> after: EndTop=380  Height=126
     geometry = 242,254 -> 558,380   W x H = 316 x 126      ← 与请求一致
```

同类的还有 IOField 的 **`FieldLength` ← `FormatPattern`**（`????????` 就是 8 位，写成 16 位数字必须
同时把 `FormatPattern` 改成 16 个 `?`）。把它单独改会得到同样的整屏拒绝：

```
The dependent property "FieldLength" ... The recommended value is "8"
because the main property "FormatPattern" has the value "????????".
```

> **这是最贵的一条**：导入是**整屏原子**的。一个派生属性不一致，整张屏都进不去，
> 而且同一进程里后续句柄全废（见 §3.4 的 `EngineeringObjectDisposedException`）。
> 所以"生成/编辑 HMI"必须先做**导入前静态校验**，把派生属性对一起算出来。

#### C. 坑二：等于默认值的属性被**省略写出**，所以"回读没有"≠"没改成功"

Button 的 `Height` 是 51，改成 30 → 导入成功 → 再导出：**`Height` 元素整个不见了**，
而 `Width` 仍在。改成 64 或 45 → 原样保留。三次都复现，不是偶发。

同一现象在对齐上被**全量样本证实**：`HorizontalAlignment` 从 `Center` 改成 `Left` 后元素消失，
而把 268 个画面文件里的 994 个 TextField 扫一遍，显式写 `Left` 的是 **0 个**
（`Center` 594 个、`Right` 若干、**完全不写该元素** 400 个）——
即 `Left` 就是默认值，省略等于生效。

⇒ **凡是"改后回读比对"的验证逻辑，必须把"元素缺失"按默认值解释**，否则每一次 round-trip 都会被
误判成"丢了属性"。Button `Height=30` 表现出完全一样的确定性行为，但没能像对齐那样在全量样本里
证明 `30` 就是这个默认值，报告里只按"默认省略"记录，不当成已验证的常数。

#### D. 坑三：`AttributeList` 只是对象自己的参数，嵌套子对象另有一套

Button 的 XML 里 `BackColor` 出现 3 次：自己一次，`RangeAppearanceAnimation` 里的
`Range` 又一次。按"整个块"做正则替换会连带改掉子对象的属性，看起来"改了 3 个"，实际生效位置不对。
必须只取**对象自己的第一个 `<AttributeList>`**。

#### E. 结构也能改：克隆、删除、换绑定，都通过且能编译

| 操作 | 做法 | 结果 |
|---|---|---|
| **克隆控件** | 复制一个 Button 块 ×2，给每个 `ID` 换成新值，`ObjectName` 改名，挪到空位 | Button 23 → **25**，两个克隆都在 |
| **删除控件** | 从 XML 里整块删掉一个 Rectangle | Rectangle 50 → **49**，名字不再出现 |
| **换 PLC 变量绑定** | 改 `<ControllerTag TargetID="@OpenLink"><Name>` 里的变量名 | 旧名 0 处、新名 1 处，`state=Warning errors=0` |
| **编译** | `ICompilable.Compile()` | 上述全部改动后仍然 `errors=0 warnings=645` |

**克隆的关键是 `ID` 必须唯一**：照抄原 `ID` 会得到
`Duplicate Simatic ML ID '62' ...`（与 §3.5 变量表那条同一个原因）。
另外**改画面名不够，屏号 `<Number>` 也要换**（§3.9 第 3 条已经踩过）。

#### F. 批量改同一属性：124/124 全部生效

只看"某一次成功"容易高估，所以再按**同类全量**改一遍：

| 操作 | 对象数 | KEPT |
|---|---|---|
| 全部 Button 的 `Height` +13 | 23 | **23** |
| 全部 TextField 的 `Width` +7 | 51 | **51** |
| 全部 Rectangle 的 `Left` +5 | 50 | **50** |

整屏结构零漂移：10 种控件数量一致、195 个 `ScreenItems` 一致、3001 个 `ID` 序列完全一致。

#### G. 对"做 HMI 能力"的直接影响

| 原来（只按 API 看） | 实测后 |
|---|---|
| "不能改一个控件，只能整屏替换" | 措辞要改：**不能"一次改一个控件"**，但一次整屏 round-trip 可以精确改到**任意控件的任意可写属性**，成本是 1 次导入（秒级） |
| "改一个像素要重导 1 MB，不值" | 单屏导入实测在秒级；批量改**同类全部对象**也只导一次，所以"改很多个"边际成本≈0 |
| 只能生成、不能编辑 | **编辑可行**，可以做成"用 XML 做手术、用 TIA 校验"的编辑器 |
| 回读比对能证明改对了 | 要先实现"缺失=默认值"的语义比较，否则误报 |

**因此 L2 的形态建议改写为三层**，而不是笼统的"模板生成"：

1. **L2-a 属性级编辑（新）**：改位置/尺寸/颜色/字号/绑定，整屏导入导出。命中率 98%，
   但必须内置派生属性配对表（`Line.Height←端点`、`IOField.FieldLength←FormatPattern` …）
   与"缺失=默认"的比较器。
2. **L2-b 结构级编辑（新）**：克隆/删除控件与面板实例，`ID` 重编号 + 屏号唯一性。
3. **L2-c 模板生成**：整屏派生（改屏名+屏号+绑定），即原来写的 L2。

三层共用同一个"XML 手术 + 导入前校验 + 导入后语义回读"管线，只是编辑算子不同。

> **仍然做不到的**：不用 XML 就直接改（API 侧 0 能力）；改完下载到面板；改控件类型；
> 拿到"这个属性能不能改"的元数据（`GetAttributeInfos` 只有 `Name`，可写性只能靠实测或模板）。

---

## 4. 如果做了 HMI 能力，能实现什么（分档）

下面每一档都**只列实测/手册能支撑的功能**，并标明依赖。

### L0 · 只读盘点（零写入、零风险）

| 功能 | 依据 |
|---|---|
| HMI 设备清单：设备名、面板型号（MLFB）、软件名、画面数/变量数/文本列表数 | 【实测】 |
| 画面树：`0001_Start` 这类画面 + 弹出/滑入/模板，带文件夹分组 | 【实测】递归枚举 |
| HMI 变量表盘点：表名、变量数、变量类型/采集周期（从 XML 或 `Tag` 的 LinkList） | 【实测】 |
| 文本列表 / 周期 / VB 脚本清单 | 【实测】 |
| **HMI 与 PLC 的交叉检查**：画面上引用了哪些 PLC 变量、哪些变量已不存在 | 【实测】XML 里是 `<Tag TargetID="@OpenLink"><Name>…</Name>`；HMI 变量的 `<ControllerTag>` 才是 PLC 变量绑定（`<Name>Cav_A.Name_DF</Name>` + `<Connection>HMI_Liaison_1</Connection>`） |
| 工程规模基线（画面 MB 数、导出耗时） | 【实测】§3.7 |

> 这一档对"工程理解/知识库/交付评审"直接有用，而且**不碰写路径**，风险最低。

### L1 · 批量导出/归档 + 编译校验

| 功能 | 依据 |
|---|---|
| 一键导出全部画面/弹窗/模板/变量表/文本列表/脚本（385 文件 / 52 s 基线） | 【实测】 |
| 导出产物做内容指纹，进版本管理/差异比对 | 【实测】XML 稳定可 diff |
| 编译 HMI 并返回结构化结果（state / error / warning / message） | 【实测】30 s |
| 导出后**校验**：根对象类型、ID 唯一性、名字冲突预检（在导入前就能拦住） | 【实测】三类失败都复现过 |

> 这是"把 HMI 纳入工程视野"的最小闭环：**能看见、能存档、能编译**。

### L2 · 受控编辑与生成（整屏 XML 手术）

§3.10 之后，这一档拆成三层。三层共用同一条管线：**导出 → XML 手术 → 导入前静态校验 →
`Import(Override)` → 语义回读（缺失=默认）**，差别只在编辑算子。

#### L2-a · 属性级编辑（命中率 98%）

| 功能 | 依据 |
|---|---|
| 改控件位置/尺寸/颜色/字号/边框/圆角/对齐/格式串 | 【实测】§3.10-A：55 个属性 54 生效 |
| 批量改同类对象的同一属性 | 【实测】§3.10-F：Button 23/23、TextField 51/51、Rectangle 50/50 |
| 改控件或面板实例绑定的 PLC/HMI 变量 | 【实测】§3.10-E：旧 0 处 / 新 1 处 |
| 改标题文本（多语言 `<p>`） | 【实测】12 处改写存活；批量样本里 1 处也存活 |
| **导入前派生属性配对校验**（`Line.Height←端点`、`IOField.FieldLength←FormatPattern`…） | 【实测】不配对 ⇒ 整屏导入被拒，且句柄被毒化 |
| **语义回读比较**（缺失 = 默认值） | 【实测】§3.10-C：`Left` 对齐在 994 个样本里显式 0 次 |

#### L2-b · 结构级编辑

| 功能 | 依据 |
|---|---|
| 克隆控件（新 `ID` + 新 `ObjectName` + 定位） | 【实测】Button 23→25，克隆都在 |
| 删除控件 | 【实测】Rectangle 50→49 |
| 复制整屏（改屏名 **和** 屏号 `<Number>`） | 【实测】只改名 ⇒ `screen number ... is not unique` |
| 面板实例的接口绑定参数化 | 【实测】§3.9：改一个 `<Name>`，回读确认生效 |

#### L2-c · 模板生成

| 功能 | 依据 |
|---|---|
| 以导出物为模板，批量生成画面（改名、换屏号、换标题、换绑定） | 【实测】round-trip |
| 批量生成 HMI 变量表（克隆变量、改名、重编号 ID） | 【实测】3 个克隆变量 → 新表导入成功 |
| 从一张"样板屏"派生 N 张（同一模板 × 不同设备/工位） | 【实测】同 L2-b 的复制路径 |

> **形态必须是**：模板 XML（随包出货，按 TIA 版本绑定）+ 面板类型资产（随包，否则目标工程导入直接被拒）
> + 参数表（JSON）+ 预览（diff 报告）+ 导入 + 回读验证。
> **不能承诺**"像 PLC 那样 add/remove 一个控件"。
>
> 对本工程这种 **142/147 张屏都靠面板实例拼起来**的结构，这条路的价值恰恰最大：
> 派生新屏只需要改**屏名 + 屏号 + 若干接口属性绑定**，不需要摆任何一个控件。

### L3 · 不建议做

| 功能 | 为什么不做 |
|---|---|
| **"点一下改一个属性、不导出 XML"** | 对象模型里没有这个能力；每次改动都必须是"整屏 round-trip"。**但这不是"不能改控件"**——见 L2-a，命中率 98% |
| 改控件类型（Button → IOField） | 需要换整个 XML 块并补齐新类型的必填属性；没有 schema 可依，只能靠模板套 |
| 下载到面板 / 启动运行系统 | 【实测】`HmiTarget` 无 `DownloadProvider`；【手册】下载章节只讲 PLC |
| WinCC Unified 支持 | V17 程序集里没有 `HmiUnified`；要做等于另起一套（809 个类型） |
| 画面渲染/截图预览 | Openness 不提供；要渲染得另找途径（另一条产品线） |

---

## 5. 明确不能实现什么（避免对外承诺）

1. **不能"不导出 XML 就改一个控件"。** 控件在 `Siemens.Engineering.Hmi.*` 里**没有类型**
   （202 个类型里画面项类型 0 个），API 侧修改一律 `EngineeringNotSupportedException`。
   **但"改 XML 再导入"能改到控件级参数**（§3.10：55 个属性 54 个生效），所以对外不要说"改不了控件"，
   要说"**一次改动 = 一次整屏导入**"。
2. **不能"新建空画面"。** `ScreenComposition` 只有 `Import` / `CreateFrom(库)` / `Find`，
   手册 §5.10 也没有"创建画面"这一节。
3. **不能下载/上线。** `HmiTarget.GetService<DownloadProvider>()` 返回 null；手册的下载章节标题就是
   `Functions for downloading data to **PLC device**`。
4. **不能通过 API 改画面属性（尺寸/背景色/画面号/激活层）**，全 `EngineeringNotSupportedException`。
   要改只能"导出 → 改 XML → 覆盖导入"，这条路是通的。
5. **不能"随便改一个属性就一定能导入"。** 派生属性（`Line.Height`、`IOField.FieldLength`…）必须与主属性
   一起改，否则**整屏导入被拒**并且同进程后续句柄全废。所以必须有导入前校验，不能把 Import 当试错手段。
6. **不能信任 XML 格式长期稳定。** 【手册】原文："导出格式是内部的，仅对当前 Openness 版本有效，
   未来版本可能变化"；没有 HMI 的 XSD。
7. **不能碰 WinCC RT Professional。** 【手册】"Neither Runtime Professional nor device proxy files are
   supported by TIA Portal Openness in WinCC."
8. **集成连接导不出。** 【手册】`Exporting connections`：集成连接（integrated connections）不支持导出。
   本工程 `hmi.Connections` 返回 0 条、而 1891 个变量都挂在 `HMI_Liaison_1` 上，正是这种情况：
   **连接信息只能从变量 XML 的 `<Connection>` 间接得到**。
9. **多用户项目有额外限制。** V17 起 Openness 支持多用户会话 API，但 CAx/AML 明确排除 HMI；
   HMI 在多用户下的行为**没有官方说明**，别承诺。

---

## 6. 工程成本（如果要做，得付这些）

| 面 | 成本 | 说明 |
|---|---|---|
| **控制器** | 新增一组 `OperationsHmi*.cs`，操作白名单 +N | 现有模式：白名单 + `ExclusiveAccess` + `Transaction` + 写后读回 |
| **句柄模型** | **必须每次操作重解析 `HmiTarget`** | 【实测】失败的 `Import` 会让整条句柄链 disposed |
| **覆盖矩阵** | `matrix-data.mjs` 里 HMI 两章（§5.10 = 15 条、§6.3 = 34 条，共 **49 条叶子**）要逐条改状态 | 现在全是 `none`；`matrix:check` 会强制同步 |
| **模板资产** | 每个 TIA 版本一套"样板画面/变量表" XML | 格式版本绑定，无法用 schema 校验 |
| **白名单** | 每次重建控制器 exe 要重新进 `HKLM\…\Openness\17.0\Whitelist` | 【实测】本机第一次 attach 报 `Security error. The operation has timed out.`，重试/登记后才通 |
| **安全程序** | F 相关变量表的读写要用户先登录安全程序 | 【实测】被 "safety program password" 拦过一次 |
| **超时** | 大工程全量导出分钟级；编译 30 s+ | `requestTimeoutMs` 默认 300 s，建议 HMI 工具单独说明 |
| **知识库** | `skills/` 需要一份 HMI 专题（画面 XML 结构、导出禁区、命名规则） | 与现有 `tia-openness` 路由 skill 同构 |
| **测试** | 单测只能测 XML 变换；"真机能不能导入"必须真机 | 与本仓既有口径一致（`docs/real-machine-acceptance.md`） |

---

## 7. 建议

### 7.1 要不要加：**加 L0 + L1，L2-a 值得单独立项，L2-b/L2-c 视需求**

理由（按证据）：

- **L0/L1 的价值确定、风险为零**：全部只读，产物是文件；对"工程理解/知识库/交付评审/版本比对"立刻有用。
  52 s 导出 59 MB 的基线也证明成本可接受。
- **L2-a（属性级编辑）比原先估计的更有价值**：§3.10 实测 55 个属性 54 个生效、批量 124/124 生效，
  意味着"改坐标/改颜色/改绑定/批量改同类控件"是真能做的，而且一次导入的边际成本≈0。
  它的技术难点不在"能不能改"，而在**派生属性配对表 + 缺失即默认的比较器 + 导入前校验**——
  这三样都是工程问题，不是可行性问题。
- **L2-b/L2-c（结构编辑、模板生成）** 依赖同一管线，但还要付"面板类型资产随包"与"屏号唯一"的代价，
  建议在 L2-a 的管线上再评估。
- **L3 应当明确排除**，并在 README/工具描述里写死，避免模型对用户许下做不到的承诺。

### 7.2 与既有决策的接口

- **D1 的维度里就有"覆盖范围：PLC only / 含 HMI"** —— 这次调研正好把这一格的**具体含义**定下来：
  "含 HMI" = **整屏 XML 的读写（含控件级属性/结构）+ 编译**，不含下载、不含 Unified。
  **措辞要避开"不能改控件"**：正确的是"不能不经 XML 直接改控件；改 XML 再导入可以改到控件级"。
- **D31（不拆包、能力由 preset 装配）** 依然适用：HMI 能力写进同一包，工具按 preset 分发；
  但建议**单独一个工具族前缀**（如 `hmi_*`），让 preset 能把"PLC only"的会话关掉它。
- **D42 是 HMI 不是**（该号已属于"版本管理独立成包"）。**建议记 D44**（D43 也已占用）：
  HMI 能力的边界与分档，并把本报告 §5「不能实现什么」原文引用进去，作为对外的能力声明基线。

### 7.3 如果现在只做一件事

**做 L0 的"HMI 只读盘点"**：一个 `hmi_inventory` 工具，输出设备/画面/变量/文本列表/脚本的树 + 规模统计。
它不需要任何写路径、不需要模板资产、不会碰安全程序，却能立刻回答用户最常问的
"这个工程的 HMI 有多大、画面怎么组织、画面上用了哪些 PLC 变量"。

---

## 8. 证据索引

### 8.1 本机实测（可复现）

| 内容 | 位置 |
|---|---|
| **探针源码（19 个模式，已入库）** | [`scripts/research/openness-hmi-probe/`](../../scripts/research/openness-hmi-probe/)（读路径 + `WriteProbe` / `RoundTripProbe` / `AttributeProbe` / `TagProbe` / `BulkProbe` / `DeviceProbe` / `FaceplateProbe` / `FaceplateEdgeProbe` / `LibraryProbe` / `EditProbe` / `DerivedProbe` / `BatchProbe` / `SweepProbe` / `ManyProbe` / `StructureProbe` / `RebindProbe` / `FocusProbe` / `DefaultProbe` + `README.md`） |
| 读路径输出 | `%TEMP%\dsh-JBPpba\hmi-probe-out\probe-log.txt`（会话临时目录，可能被系统清理；重跑即可复现） |
| 导出样本 | 同上 `*.xml`（含 `0001_Start.xml` 1.17 MB） |
| 批量导出产物 | 同上 `..\hmi-bulk4\bulk\`（385 文件 / 59.1 MB） |
| 工程副本（写路径测试用） | 测试后**已删除**（445 MB 的一次性副本）；重跑时自行复制源工程 |

> 探针必须放在已被 Openness 白名单登记的路径下（本机为 `%TEMP%\AttachProbe\probe.exe`），
> 否则 `new TiaPortal(...)` 直接 `EngineeringSecurityException: Security error. The operation has timed out.`
> —— **重建后的 exe 哈希变了，每次都要重新登记**（本仓已知问题，见
> `packages/dsh-tia-openness-v17-min/docs/HANDOFF-PLCSIM-DOWNLOAD.md` §白名单）。

### 8.2 API 面（本机反编译）

| 内容 | 位置 |
|---|---|
| V17 全部 HMI 类型（202 个） | `C:\Program Files\Siemens\Automation\Portal V17\PublicAPI\V17\Siemens.Engineering.dll` |
| `Siemens.Engineering.Hmi.dll` 是空壳 | 同目录，仅 17 KB，4 个类型（`ConstValue`/`DateTimeValues`/`ILimit`/`NullableDateTime`） |
| XML 文档（4.57 MB，含每个成员的 summary） | 同目录 `Siemens.Engineering.xml` |
| V20 里同版本 API 的 `HmiUnified`（809 类型） | `C:\Program Files\Siemens\Automation\Portal V20\PublicAPI\V17\Siemens.Engineering.dll` |
| HMI 章节目录 | `Portal V17\Help\en-US\TIAPortalOpennessenUS.chm`（`hh.exe -decompile` 出 `.hhc`） |

### 8.3 官方手册

- **V17 系统手册（EN，1292 页）**
  [109798533 / att_1069908](https://cache.industry.siemens.com/dl/files/533/109798533/att_1069908/v1/TIAPortalOpennessenUS_en-US.pdf?download=true)
  - §5.10 `Functions for accessing the data of an HMI device`（p.308–317）—— 只有删/建文件夹，无"建画面"
  - §6.3 `Importing/exporting data of an HMI device`（p.893–941）—— 整屏 XML 交换
  - §6.3.7 画面导入导出（p.916–939）—— 重名、尺寸、Z 序、面板实例的约束
  - §5.11 `Functions for accessing the data of an HMI Unified device`（p.318–481）—— 本机程序集里没有
  - §5.3.13 `Compiling a project`（p.137–138）—— `HmiTarget` 支持 `ICompilable`；编译前必须 Offline
  - §5.12 `Functions for accessing the data of a PLC device`（p.482 起）—— 下载只讲 PLC
  - §6.1.1（p.881）—— "导出格式是内部的、仅对当前版本有效"
  - §5.17 `SiVArc Openness`（p.744–751）—— 生成式建屏的正规途径（需 SiVArc 许可）
- **V19 系统手册（EN，1692 页）**
  [109826886 / att_1163875](https://cache.industry.siemens.com/dl/files/886/109826886/att_1163875/v1/TIAPortalOpenness_enUS_en-US.pdf?download=true)
- **V16 中文手册**
  [109773802 / att_1007208](https://cache.industry.siemens.com/dl/files/802/109773802/att_1007208/v1/TIAPortalOpenness_zh-CHS.pdf)
- **Excel Importer/Exporter（Unified 专用）**
  [109792619 V2.0 文档](https://cache.industry.siemens.com/dl/files/619/109792619/att_1108377/v3/109792619_Excel_Importer_Exporter_V2_DOC_en.pdf)

### 8.4 本仓既有相关记录

| 文件 | 相关内容 |
|---|---|
| `docs/decisions.md` D1 | 能力维度里就有"覆盖范围：PLC only / 含 HMI" |
| `packages/dsh-tia-openness-v17-min/docs/coverage-matrix.html` | HMI 两章共 **49 条叶子**（`r149` §5.10 = 15 条、`r314` §6.3 = 34 条），当前全 `未适配` |
| `packages/dsh-tia-openness-v17-min/docs/HANDOFF-PLCSIM-DOWNLOAD.md` §白名单 | 重建 exe 后 `Security error. The operation has timed out.` 的处理 |
| `docs/reviews/2026-11-02-project-text-translation.md` | 工程文本翻译里已有 HMI 文本统计（HMI runtime 675 行、HMI screen 3722 行）—— 说明 HMI 文本是真实需求 |
| `docs/simulation-plcsim-advanced.md` | 已明确"只做 PLC 程序动态下载执行；HMI/SCADA 排除" |

---

## 9. 附：探针是怎么跑的（可复用）

源码已入库：[`scripts/research/openness-hmi-probe/`](../../scripts/research/openness-hmi-probe/)（含独立 `README.md`）。

```powershell
# 1) 构建（net48/x64；离线 NuGet feed 见该目录的 nuget.config）
cd scripts\research\openness-hmi-probe
dotnet build probe.csproj -c Release -o bin

# 2) 部署到已被 Openness 白名单登记的路径（重建后哈希变了，必须重新登记）
Copy-Item bin\probe.exe "$env:TEMP\AttachProbe\probe.exe" -Force

# 3) 读路径（工程只读打开，不 Save）
#    $env:HMI_PROBE_* 都不设
& "$env:TEMP\AttachProbe\probe.exe" <工程.ap17> <输出目录>

# 4) 其余模式（每个都要独立进程跑；同一目标目录不能复用）
#    推荐用 HMI_PROBE_MODE（启动时会回显 "mode: xxx"）；HMI_PROBE_* 旧开关仍可用
$env:HMI_PROBE_MODE='attr'        # 属性面探测（GetAttributeInfos / SetAttribute）
$env:HMI_PROBE_MODE='write'       # 建夹、导入屏、导入文本列表、编译、删除（只在副本上跑）
$env:HMI_PROBE_MODE='roundtrip'   # 模板 → 改文本 → 导入 → 回读验证
$env:HMI_PROBE_MODE='tag'         # 变量表克隆生成
$env:HMI_PROBE_MODE='bulk'        # 全量导出 + 计时
$env:HMI_PROBE_MODE='device'      # 设备选型与创建
$env:HMI_PROBE_MODE='faceplate'   # 面板实例：统计 + 换接口绑定 + 对照组
$env:HMI_PROBE_MODE='edit'        # 坐标/尺寸/颜色外科式修改（§3.10 的起点）
$env:HMI_PROBE_MODE='sweep'       # 逐属性扫描：一个对象的全部可写属性，一次导入打分（§3.10-A）
$env:HMI_PROBE_MODE='many'        # 同类全量改：23 Button / 51 TextField / 50 Rectangle（§3.10-F）
$env:HMI_PROBE_MODE='struct'      # 克隆 + 删除控件（§3.10-E）
$env:HMI_PROBE_MODE='rebind'      # 换 PLC 变量绑定（§3.10-E）
$env:HMI_PROBE_MODE='focus'       # 单个属性的反复验证：Height 三值 + Width/Height 同改
$env:HMI_PROBE_MODE='derived2'    # 派生属性配对：EndTop=380 必须同时给 Height=126
$env:HMI_PROBE_MODE='derived3'    # 改组内子控件的位置

# 5) 收尾：工程不 Save，句柄关掉即可；不要在工程开着时杀宿主
```

> 两次踩坑记录：① 不在白名单路径时，`new TiaPortal(...)` 直接抛 `EngineeringSecurityException`；
> ② 上一次运行残留的 `Siemens.Automation.Portal.exe` 会让下一次报同一个错，**先确认无残留进程**。
> ③ 同一目标目录重复跑会因"文件已存在"失败（`Export` 不覆盖），换目录或先清空。
>
> 源码与跑法见 [`scripts/research/openness-hmi-probe/README.md`](../../scripts/research/openness-hmi-probe/README.md)。

---

## 10. 未解与待确认

| # | 问题 | 影响 | 建议验证方式 |
|---|---|---|---|
| 1 | 本机 V17 程序集没有 `HmiUnified`，但手册有 §5.11；V20 的 V17 程序集又有 809 个类型 | 决定"V17 包要不要做 Unified" | 在一台**只装 STEP7+WinCC Comfort** 与一台**加装 WinCC Unified ES** 的机器上对比同一 dll 哈希 |
| 2 | 画面 XML 没有 XSD，"版本内有效" | 模板资产要按 TIA 版本维护 | 换版本后跑同一 round-trip，看哪些节点变了 |
| 3 | ~~HMI 在多用户项目下的行为~~ | — | ⛔ **本期范围外**（已决定只做 V17 单用户） |
| 4 | 面板实例（faceplate）在整屏导入时的行为 | 生成能力能否覆盖带面板的屏 | ✅ **已实测，见 §3.9**：绑定可换、类型缺失会被拒、复制屏必须换屏号 |
| 5 | 变量绑定的跨设备可移植性 | 模板能否跨项目复用 | 同一模板导入到另一工程，看 `@OpenLink` 变量解析是否报错 |
| 6 | 面板类型资产怎么"随包出货" | L2 的可复用性 | 面板在**项目库**里，导出/导入面板类型本身是另一条路径（`ProjectLibrary`），本轮只验了"实例 + 绑定"，没验"搬运面板定义" |
| 7 | 全局画面（`ScreenGlobalElements`）与画面模板在生成时的一致性 | 派生屏能否继承统一横幅 | 本轮只导出了它们（2.2 KB / 1.9 KB），没做导入验证 |
| 8 | **哪些属性是"派生"的**（`Line.Height`←端点、`IOField.FieldLength`←FormatPattern 之外还有多少） | 决定 L2-a 的派生配对表要多大；漏一个就整屏导入被拒 | 对每种控件做"只改一个属性"的穷举，收集 `dependent property ... recommended value` 报错 |
| 9 | **Button `Height=30` 是否真是默认值** | 影响"缺失=默认"比较器的默认值表 | 同 §3.10-C 的对齐做法：全量样本里找显式 30；或用 UI 建一个 30 高的按钮再导出 |
| 10 | `TabIndex` 能否被指定（本次写 2 回读 -1） | L2-a 是否能把制表顺序纳入参数化 | 换一张屏、改多个 `TabIndex` 复测；或验证它是按 Z 序推导的 |

---

## 11. 落位：新插件还是并入现有插件？

**结论：并入 `@automation-suite/tia-openness-v17`，不新建包。** 但要把 HMI 工具做成**独立的 Loader 行**，
让它能被 preset 单独开关。

范围前提（本轮的）：**只做 V17 经典 HMI；不做 WinCC Unified；不做多用户项目；面板实例（faceplate）是第一等公民。**

### 11.1 四条硬理由（都指向"不能拆"）

1. **能力边界在控制器，不在包。**
   `controller/Protocol.cs` 的 `OperationCatalog`（45 个常量）与 `src/protocol.ts` 的 `OPERATIONS`（40 条）
   是双份白名单，控制器用 `switch` 分派、未知操作直接 `unsupported_operation`。
   而**一个宿主进程只允许一个控制器子进程 = 一个 TIA 会话**（`docs/architecture.md` §4.1、
   `docs/decisions.md` D2 硬约束 1、D31 理由段）。新包要么自带第二个控制器（直接违规），
   要么借用现有控制器 —— 但现有控制器只认自己的白名单。
2. **现有的跨包口子撑不起一个新包。**
   HMI 能力对外唯一的合法通道是 `engineeringAccess`（`src/access.ts`，D12）。
   它今天只有**具名方法**（`openProject` / `listObjects` / `exportObjects` / `syncScan` / …），
   **没有通用 `request(operation, params)` 透传**。所以一个新包今天**没有任何办法**驱动 TIA 的 HMI 面 ——
   要给它开口子，就得把"控制器操作白名单"这一层暴露成公共 API，比直接写在同一个包里危险得多。
3. **"一个包"不等于"一个工具面"。** 本仓已有成熟的多行先例：
   `version-control` 是 `./record / ./read / ./diff`，`engineering-knowledge` 是 `./read / ./write`，
   `engineering-context` 是 `./status / ./handoff`，TIA 包自己已有 `./tools / ./commands`。
   所以"想给 HMI 一个独立的开关"这个诉求，用 `./hmi` 行就能满足，不需要新包。
4. **D31 的重审条件一条都没被触发。** 它是这么写的：对外发 npm 且要能力独立发版 / 出现第三方独立维护的能力 /
   需要"装 = 知情同意"的物理隔离（且愿意同时拆 C# 程序集）/ 单包构建测试成为瓶颈。
   HMI 不属于其中任何一条 —— 它和 PLC 面**共用同一个控制器、同一套写后验证、同一份覆盖矩阵**。

### 11.2 建议的落位形态

```
packages/dsh-tia-openness-v17-min/
  controller/OperationsHmiScreen.cs     ← 新增：画面/弹窗/模板/滑入 的导出导入
  controller/OperationsHmiData.cs       ← 新增：变量表/文本列表/图形列表/周期/VBS 的导出导入
  controller/OperationsHmiFaceplate.cs  ← 新增：面板实例的绑定改写（§3.9 的实测路径）
  controller/Protocol.cs                ← OperationCatalog 增加 Hmi* 常量（TS 侧 OPERATIONS 同步）
  src/hmi/tools.ts                      ← 新增：hmi_* 工具（不进 tools.ts，避免它继续长）
  src/hmi/xml-validate.ts               ← 新增：纯静态校验，照 lad-validate.ts 的先例
  src/hmi-entry.ts                      ← 新增：package.json exports "./hmi"
```

- **`./hmi` 行单独声明**：preset 想让某个 agent 是"PLC only"，不写这一行即可。
  这正是 D23/D31 已经落地的机制，不引入新机制。
- **`src/hmi/xml-validate.ts` 走 `lad-validate.ts` 的老路**（纯静态、不需要 TIA、不需要控制器）：
  屏名/屏号唯一性、`Simatic ML ID` 唯一性、`FaceplateTypeName` 是否在本工程存在 ——
  这三类失败本轮**全部实测复现过**（§3.4、§3.5、§3.9），把它们挡在导入之前，成本几乎为零。
- **覆盖矩阵仍是一份**：`matrix-data.mjs` 里 HMI 两章（49 条叶子）逐条改状态，
  按能力分节，`matrix:check` 会强制同步。新包反而会让这份矩阵分裂成两份。

### 11.3 面板实例（faceplate）对落位的影响

它是**本轮新增证据里最影响设计的一条**，方向是"更该并入"：

- 面板实例在 API 里**没有类型**（§3.9），只能经整屏 XML 出现 ⇒ 它的读写路径**和画面完全同构**，
  拆成两个包等于把同一条 XML 管线切两半；
- 本工程 **142/147 张屏**都靠面板拼装 ⇒ HMI 能力的**主用例**就是"派生带面板的屏 + 换接口绑定"，
  它天然属于 L2，不可能作为一个边角特性独立成包；
- 面板类型资产在**项目库**（`ProjectLibrary`）里，而"搬面板定义"这条路径本轮**没验**
  （§10 第 6 条）——这是 HMI 能力里**唯一可能长出新依赖面**的地方，届时应作为 HMI 能力组内的一块，
  仍然不构成拆包理由。

### 11.4 什么情况下才真的该拆

只有这三条成立时重议，都是 D31 的原话条件：

1. HMI 能力要**独立发版 / 独立分发**给不含 PLC 能力的用户；
2. 出现**别人独立维护**的 HMI 能力（那时它应该以 fork / 第三方的身份出现，不是本包的一个子目录）；
3. 需要"**装 = 知情同意**"的物理隔离 —— 注意这条要同时拆 C# 控制器（`OperationsHmi*.cs` 得单独编成
   另一个 exe），也就意味着**同一台机器上两个 Openness 客户端**，与"一个 TIA 会话"直接冲突。
   **就 HMI 而言，第 3 条基本不可能成立。**

### 11.5 一句话回答

> HMI 不是"另一个插件"，而是 `@automation-suite/tia-openness-v17` 的**第三个能力组**
> （前两个是 PLC 基础、在线/硬件）。它需要一个**新的工具行**（`./hmi`）来获得开关粒度，
> 不需要**新的包**——因为包拆不开的是控制器，而控制器本来就必须是同一个。
