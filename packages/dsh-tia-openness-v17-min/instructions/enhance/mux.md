---
instruction: MUX
tiaVersion: V17
partVersion: "none"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: LGF_Demo
source: lab/2026-12-06-lgf-gap-export
---

## 最小 XML 片段

多路选择（Multiplex）。取自 `LGF_Demo` 的 `FB_DSH_BasicInstructions_Gap`（操作员手写、编译通过）：

```xml
<Part Name="Mux" UId="26">
  <TemplateValue Name="Card" Type="Cardinality">2</TemplateValue>
  <TemplateValue Name="SrcType" Type="Type">DInt</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="30">
  <NameCon UId="26" Name="en" />
  <IdentCon UId="20" />
</Wire>
<Wire UId="32">
  <IdentCon UId="21" />
  <NameCon UId="26" Name="k" />
</Wire>
<Wire UId="33">
  <IdentCon UId="22" />
  <NameCon UId="26" Name="in0" />
</Wire>
<Wire UId="34">
  <IdentCon UId="23" />
  <NameCon UId="26" Name="in1" />
</Wire>
<Wire UId="35">
  <IdentCon UId="24" />
  <NameCon UId="26" Name="else" />
</Wire>
<Wire UId="36">
  <NameCon UId="26" Name="out" />
  <IdentCon UId="25" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**）|
| `k` | 输入 | **是** | 索引（**小写**）：选第几路输入 |
| `in0` … `inN` | 输入 | **是** | 候选值，**全部小写、从 0 起编号** |
| `else` | 输入 | 否 | `k` 越界时输出这个值 |
| `out` | 输出 | **是** | 结果（小写）|
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `Card` | **是** | 输入路数（`Cardinality`），本样例 `2` → `in0`/`in1` |
| `SrcType` | **是** | 数据类型，本样例 `DInt` |

## 常见错误形态

- **元素名是 `Mux`**（首字母大写、其余小写），不是帮助页写的 `MUX`，也不是全大写。
  这是照抄菜单最容易错的一条。
- **`Card` 与引脚数必须一致**：`Card = 2` 就必须有 `in0`、`in1`；写 3 只接两路会报
  `The operand required at the input or output is missing`。
- **引脚全小写**：`k`/`in0`/`in1`/`else`/`out`。与 `SEL` 的大写 `G`/`IN0`/`IN1`/`OUT`
  形成直接对照，两者混用是常见错误。
- **`k` 越界未处理**：不接 `else` 时，`k` 超出 `0..Card-1` 的结果未定义。

## 备注

- **不需要 `<Instance>`**。
- `SrcType` 用 `TemplateValue Name="SrcType" Type="Type"`，而 `ADD`/`SUB` 等算术指令用
  `<AutomaticTyped Name="SrcType" />`——两者都是"类型参数"，但写法不同。
- 本条目此前不存在（语料 0 样本），2026-12-06 由操作员在 `LGF_Demo` 手写并编译通过。
- `Mux` 与 `SEL` 的区别：`SEL` 二选一用 Bool 的 `G`，`Mux` 多选一用整数 `k`。
