---
instruction: Mul
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

乘法。取自 `000_Main_PC.xml`（语料 11 处）：

```xml
<Part Name="Mul" UId="29" DisabledENO="true">
  <TemplateValue Name="Card" Type="Cardinality">2</TemplateValue>
  <AutomaticTyped Name="SrcType" />
</Part>
```

接线：

```xml
<Wire UId="35"><IdentCon UId="24" /><NameCon UId="29" Name="in1" /></Wire>
<Wire UId="36"><IdentCon UId="25" /><NameCon UId="29" Name="in2" /></Wire>
<Wire UId="37"><NameCon UId="29" Name="out" /><IdentCon UId="26" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in1` … `inN` | 输入 | 至少 2 | 因子；`Card` 决定个数 |
| `out` | 输出 | 是 | 积 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `Card` | 是 | 因子个数，语料见 `2` |
| `SrcType` | 见下 | 同时见到 `AutomaticTyped` 与 `TemplateValue` 两种形态 |

## 常见错误形态

- **两种 `SrcType` 形态混用**：语料里 `Mul` 的 `SrcType` **既见过
  `<AutomaticTyped Name="SrcType" />`，也见过 `<TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>`**。
  两者都来自真实导出，说明 TIA 会按上下文选形态。照抄**目标块里已有的那种**，不要自创。
- **`out` 写成 `out1`**。
- **给它加 `Version`**：语料 11 处全部没有。

## 备注

- `Version`：**无**。
- `Mul` 是唯一在本语料里**同时**出现 `AutomaticTyped` 与 `TemplateValue` 两种 `SrcType`
  形态的算术指令（`Add`/`Sub`/`Div` 只见前者）。这一点值得在拷片段时特别核对。
- 粘贴时 UId 必须重新编号。

## 编译验证

`mul` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`000_Main_PC.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
