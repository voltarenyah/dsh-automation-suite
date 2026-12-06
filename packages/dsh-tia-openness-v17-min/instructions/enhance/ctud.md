---
instruction: CTUD
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: LGF_Demo
source: lab/2026-12-06-lgf-gap-export
---

## 最小 XML 片段

加减计数器。取自 `LGF_Demo` 的 `FB_DSH_BasicInstructions_Gap`（操作员手写、编译通过）：

```xml
<Part Name="CTUD" Version="1.0" UId="29">
  <Instance Scope="GlobalVariable" UId="30">
    <Component Name="IEC_Counter_0_DB_1" />
  </Instance>
  <TemplateValue Name="value_type" Type="Type">Int</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="35">
  <NameCon UId="25" Name="out" />
  <NameCon UId="29" Name="CU" />
</Wire>
<Wire UId="36">
  <IdentCon UId="22" />
  <NameCon UId="29" Name="CD" />
</Wire>
<Wire UId="37">
  <IdentCon UId="23" />
  <NameCon UId="29" Name="R" />
</Wire>
<Wire UId="38">
  <IdentCon UId="24" />
  <NameCon UId="29" Name="LD" />
</Wire>
<Wire UId="39">
  <IdentCon UId="25" />
  <NameCon UId="29" Name="PV" />
</Wire>
<Wire UId="40">
  <NameCon UId="29" Name="QD" />
  <IdentCon UId="26" />
</Wire>
<Wire UId="41">
  <NameCon UId="29" Name="CV" />
  <IdentCon UId="27" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `CU` | 输入 | **是** | 加计数脉冲（**大写**）|
| `CD` | 输入 | **是** | 减计数脉冲 |
| `R` | 输入 | 否 | 复位到 0 |
| `LD` | 输入 | 否 | 装载 `PV` |
| `PV` | 输入 | 否 | 预设值 |
| `QU` | 输出 | 否 | 加到上限时为真 |
| `QD` | 输出 | 否 | 减到 0 时为真 |
| `CV` | 输出 | 否 | 当前值 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `value_type` | **是** | `Int` / `DInt` / `SInt` / `USInt` / `UInt` / `UDInt` |

## 常见错误形态

- **缺 `<Instance>`**：与 `CTU`/`CTD` 一样必须有实例。
- **两个输出接反**：`QU` 是"加到上限"，`QD` 是"减到 0"，语义相反。
- **`R` 与 `LD` 同时为真**：`LD` 的装载优先——不装载时 `R` 才管用，逻辑上要先想清楚。
- **`value_type` 与实际变量类型不符**：`PV`/`CV` 共用它。

## 备注

- 本条目此前是 `unverified`（语料 **0 次**），2026-12-06 由操作员在 `LGF_Demo` 手写并编译通过。
- `CTUD` 是三种计数器里引脚最多的（8 个），`CTU` 5 个、`CTD` 5 个。
- 粘贴时 UId 必须重新编号。
