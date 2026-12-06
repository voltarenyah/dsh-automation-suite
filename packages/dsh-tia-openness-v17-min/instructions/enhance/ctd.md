---
instruction: CTD
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: LGF_Demo
source: lab/2026-12-06-lgf-gap-export
---

## 最小 XML 片段

减计数器。取自 `LGF_Demo` 的 `FB_DSH_BasicInstructions_Gap`（操作员手写、编译通过）：

```xml
<Part Name="CTD" Version="1.0" UId="26">
  <Instance Scope="GlobalVariable" UId="27">
    <Component Name="IEC_Counter_0_DB" />
  </Instance>
  <TemplateValue Name="value_type" Type="Type">Int</TemplateValue>
</Part>
```

引脚接线（同一网络里的实际写法）：

```xml
<Wire UId="28">
  <Powerrail />
  <NameCon UId="25" Name="in" />
</Wire>
<Wire UId="30">
  <NameCon UId="25" Name="out" />
  <NameCon UId="26" Name="CD" />
</Wire>
<Wire UId="31">
  <IdentCon UId="22" />
  <NameCon UId="26" Name="LD" />
</Wire>
<Wire UId="32">
  <IdentCon UId="23" />
  <NameCon UId="26" Name="PV" />
</Wire>
<Wire UId="33">
  <NameCon UId="26" Name="CV" />
  <IdentCon UId="24" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `CD` | 输入 | **是** | 减计数脉冲（**大写**）|
| `LD` | 输入 | **是** | 装载 `PV`，`CTD` 独有 |
| `PV` | 输入 | **是** | 预设值，类型由 `value_type` 决定 |
| `Q` | 输出 | 否 | `CV <= 0` 时为真（本样例未接）|
| `CV` | 输出 | 否 | 当前值 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `value_type` | **是** | 计数数据类型（`Int` / `DInt` / `SInt` / `USInt` / `UInt` / `UDInt`）|

## 常见错误形态

- **缺 `<Instance>`**：计数器必须有实例（全局 DB 或多重实例）。本样例是
  `<Instance Scope="GlobalVariable">` 指向 `IEC_Counter_0_DB`。
- **引脚写成小写 `cd` / `ld` / `pv`**：`CTD` 的引脚全大写，与 `Mux` 的
  `k`/`in0`/`out` 小写形成对照。
- **`LD` 不接**：这个引脚不能悬空，它决定何时把 `PV` 装进 `CV`。要"不装载"就接一个常 FALSE。
- **`value_type` 与实际变量类型不符**：`PV`/`CV` 共用这个模板值，写 `Int` 却接 `DInt` 变量会失败。

## 备注

- 本条目此前是 `unverified`（PEI_SinoARP_SWT2 语料里 `CTD` 出现 **0 次**）。2026-12-06 由
  操作员在 `LGF_Demo` 中手写并编译通过，现升为 `compiled`。
- `CTD` 与 `CTU` 的区别只在计数方向与 `LD` 引脚：`CTU` 有 `R`（复位）和 `CU`，没有 `LD`。
- 粘贴时 UId 必须重新编号；`<Powerrail />` 只出现在网络最左端那根线上。
