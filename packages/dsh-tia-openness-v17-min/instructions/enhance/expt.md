---
instruction: EXPT
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

EXPT — 幂运算。取自 `G7_Management.xml`（该指令在语料中的实测形态，UId 29）：

```xml
<Part Name="Expt" UId="29" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">DInt</TemplateValue>
  <TemplateValue Name="DestType" Type="Type">Real</TemplateValue>
</Part>
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="34">
  <NameCon UId="28" Name="out" />
  <NameCon UId="29" Name="en" />
</Wire>
<Wire UId="35">
  <IdentCon UId="23" />
  <NameCon UId="29" Name="in1" />
</Wire>
<Wire UId="36">
  <IdentCon UId="24" />
  <NameCon UId="29" Name="in2" />
</Wire>
<Wire UId="37">
  <NameCon UId="29" Name="eno" />
  <NameCon UId="30" Name="en" />
</Wire>
<Wire UId="38">
  <NameCon UId="29" Name="out" />
  <IdentCon UId="25" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `in1` | 输入 | **是** | 底数（**小写**） |
| `in2` | 输入 | **是** | 指数（**小写**） |
| `out` | 输出 | **是** | 结果（**小写**） |
| `eno` | 输出 | 否 | 使能输出 |

| 类型/模板参数 | 必填 | 说明 |
|---|---|---|
| `SrcType` | **是** | 样例为 `DInt` |
| `DestType` | **是** | 样例为 `Real`——输入输出可以不同型 |

## 常见错误形态

- 引脚是 `in1`/`in2`/`out`（**小写**）；`MOD` 也是这两个输入名，但 `MOD` 的类型参数用 `AutomaticTyped`。
- `SrcType` 与 `DestType` 可以不同（样例 DInt → Real），这与 `Convert` 的用法容易混。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
