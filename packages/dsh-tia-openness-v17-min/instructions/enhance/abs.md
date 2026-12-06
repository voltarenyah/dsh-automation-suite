---
instruction: Abs
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

绝对值。取自 `SinoARP_Raise_Lower_Lid.xml`（语料仅 1 处）：

```xml
<Part Name="Abs" UId="68" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="139"><NameCon UId="67" Name="eno" /><NameCon UId="68" Name="en" /></Wire>
<Wire UId="141"><IdentCon UId="63" /><NameCon UId="68" Name="in" /></Wire>
<Wire UId="142"><NameCon UId="68" Name="out" /><IdentCon UId="64" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 输入值（单数，不是 `in1`） |
| `out` | 输出 | 是 | 绝对值 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料只见 `Real` |

## 常见错误形态

- **写成 `in1`/`in2`**：`Abs` 是单输入，引脚名是 **`in`**。
  它与 `Add`/`Sub`/`Mul`/`Div` 的 `inN` 命名不同。
- **`SrcType` 与实际类型不符**：语料只见 `Real`；整数类型的 `Abs` 未实测。
- **给它加 `Version`**：语料 1 处没有。

## 备注

- `Version`：**无**。
- **样本极少（1 处）**。这一条的引脚集合与 `Neg` 同构（`en`/`in`/`out`/`eno`），
  但只验证过 `Real`。用前请对照目标工程自己导出的写法。
- 粘贴时 UId 必须重新编号。

## 编译验证

`abs` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`SinoARP_Raise_Lower_Lid.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
