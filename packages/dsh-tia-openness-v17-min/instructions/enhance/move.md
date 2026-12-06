---
instruction: Move
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

值移动。取自 `030_Status_Management_Cav_A.xml`（语料 265 处）：

```xml
<Part Name="Move" UId="30" DisabledENO="true">
  <TemplateValue Name="Card" Type="Cardinality">1</TemplateValue>
</Part>
```

接线（1 个输出时引脚名是 `out1`，不是 `out`）：

```xml
<Wire UId="36"><NameCon UId="29" Name="out" /><NameCon UId="30" Name="en" /></Wire>
<Wire UId="37"><IdentCon UId="22" /><NameCon UId="30" Name="in" /></Wire>
<Wire UId="38"><NameCon UId="30" Name="out1" /><IdentCon UId="23" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 源值 |
| `out1` … `outN` | 输出 | 至少 1 | **命名从 1 起**；`Card` 决定个数 |
| `eno` | 输出 | 否 | 使能输出；`DisabledENO="true"` 时不需要 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `Card` | 是 | 输出个数，语料见 `1`/`2`/`3`/`4`/`10` |

## 常见错误形态

- **写成 `out` 而不是 `out1`**：单输出的 `Move` 引脚名也是 `out1`。
  `Move` 的引脚从 1 编号，即使只有一个。报错形如
  `references a connection named 'out', ... which does not exist`。
- **`Card` 与实际连的 `outN` 数量不符**：TIA 按 `Card` 校验引脚集合。
- **给它加 `Version`**：语料 265 处（LAD 与 F_LAD 都有）全部**没有** `Version`。

## 备注

- `Version`：**无**。语料里 `Move` 同时出现在 `LAD` 与 `F_LAD` 网络，两处都不带版本。
- `DisabledENO="true"` 是**元素属性**，不是模板值；它出现时不必接 `eno`。
  语料两种都有：带 `DisabledENO` 的不接 `eno`，不带的会接。
- 多输出时所有 `outN` 都要接，或按 TIA 导出的原样保留。
- 粘贴时 UId 必须重新编号。

## 编译验证

`move` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`030_Status_Management_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
