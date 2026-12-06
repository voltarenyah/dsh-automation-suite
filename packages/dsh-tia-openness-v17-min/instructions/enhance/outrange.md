---
instruction: OUT_Range
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

OUT_Range — 值不在范围内。取自 `Sino_PEI_Recipe_Checking.xml`（该指令在语料中的实测形态，UId 39）：

```xml
<Part Name="OutRange" UId="39">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
</Part>
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="58">
  <Powerrail />
  <NameCon UId="46" Name="en" />
  <NameCon UId="39" Name="pre" />
  <NameCon UId="40" Name="pre" />
  <NameCon UId="41" Name="pre" />
  <NameCon UId="42" Name="pre" />
</Wire>
<Wire UId="59">
  <IdentCon UId="21" />
  <NameCon UId="39" Name="min" />
</Wire>
<Wire UId="60">
  <IdentCon UId="22" />
  <NameCon UId="39" Name="in" />
</Wire>
<Wire UId="61">
  <IdentCon UId="23" />
  <NameCon UId="39" Name="max" />
</Wire>
<Wire UId="62">
  <NameCon UId="39" Name="out" />
  <NameCon UId="43" Name="in1" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `min` | 输入 | **是** | 下限（**小写**） |
| `in` | 输入 | **是** | 被检查的值（**小写**） |
| `max` | 输入 | **是** | 上限（**小写**） |
| `out` | 输出 | **是** | `in < min` 或 `in > max` 时为真（**小写**） |
| `pre` | 输入 | 否 | 前级使能；样例中与其它盒共用一条线 |

| 类型/模板参数 | 必填 | 说明 |
|---|---|---|
| `SrcType` | **是** | 样例为 `Real` |

## 常见错误形态

- **引脚全小写** `min`/`in`/`max`/`out`。同一族的 `LIMIT` 用**大写** `MN`/`MX`，两者看似对称，写法完全不同。
- 元素名是 `OutRange`（驼峰），菜单写作 `OUT_Range`。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
