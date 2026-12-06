---
instruction: SCALE_X
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

SCALE_X — 缩放。取自 `Moteur.xml`（该指令在语料中的实测形态，UId 39）：

```xml
<Part Name="Scale_X" UId="39" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
  <TemplateValue Name="DestType" Type="Type">Real</TemplateValue>
</Part>
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="47">
  <NameCon UId="38" Name="eno" />
  <NameCon UId="39" Name="en" />
</Wire>
<Wire UId="49">
  <IdentCon UId="25" />
  <NameCon UId="39" Name="min" />
</Wire>
<Wire UId="50">
  <IdentCon UId="26" />
  <NameCon UId="39" Name="value" />
</Wire>
<Wire UId="51">
  <IdentCon UId="27" />
  <NameCon UId="39" Name="max" />
</Wire>
<Wire UId="52">
  <NameCon UId="39" Name="out" />
  <IdentCon UId="28" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `value` | 输入 | **是** | 待缩放值（**小写**），**不是 `in`** |
| `min` | 输入 | **是** | 目标下限（**小写**） |
| `max` | 输入 | **是** | 目标上限（**小写**） |
| `out` | 输出 | **是** | 结果（**小写**） |
| `eno` | 输出 | 否 | 使能输出 |

| 类型/模板参数 | 必填 | 说明 |
|---|---|---|
| `SrcType` | **是** | 样例为 `Real` |
| `DestType` | **是** | 样例为 `Real` |

## 常见错误形态

- **输入引脚名是 `value`，不是 `in`**：这一条最容易照抄 `LIMIT`/`OUT_Range` 时写错。
- `min`/`max` 是**输出**范围，输入值落在 0..1 之间才合理（`0.0` 映射到 `min`，`1.0` 到 `max`）。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
