---
instruction: Add
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

加法。取自 `020_Data_HMI.xml`（语料 24 处）：

```xml
<Part Name="Add" UId="36" DisabledENO="true">
  <TemplateValue Name="Card" Type="Cardinality">2</TemplateValue>
  <AutomaticTyped Name="SrcType" />
</Part>
```

接线：

```xml
<Wire UId="48"><NameCon UId="35" Name="out" /><NameCon UId="36" Name="en" /></Wire>
<Wire UId="49"><IdentCon UId="30" /><NameCon UId="36" Name="in1" /></Wire>
<Wire UId="50"><IdentCon UId="31" /><NameCon UId="36" Name="in2" /></Wire>
<Wire UId="51"><NameCon UId="36" Name="out" /><IdentCon UId="32" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in1` … `inN` | 输入 | 至少 2 | 加数；`Card` 决定个数 |
| `out` | 输出 | 是 | 和（引脚名就是 `out`，不是 `out1`） |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `Card` | 是 | 加数个数，语料只见到 `2` |
| `SrcType` | 见下 | **以 `AutomaticTyped` 形式出现，不是 `TemplateValue`** |

## 常见错误形态

- **把 `SrcType` 写成 `<TemplateValue Name="SrcType" Type="Type">Int</TemplateValue>`**：
  这是本条最值得注意的地方。语料里 `Add` 的 `SrcType` 以
  **`<AutomaticTyped Name="SrcType" />`** 形式出现（无属性值），
  与比较指令 `Eq`/`Ne` 的 `TemplateValue` 形态不同。
  照抄比较指令的写法可能被接受也可能不被接受——**用 TIA 导出的原样最稳**。
- **`out` 写成 `out1`**：算术指令的输出引脚是 `out`。
  这与 `Move`（`out1`）相反，两者别混。
- **`Card` 与 `inN` 数量不符**。
- **给它加 `Version`**：语料 24 处全部没有。

## 备注

- `Version`：**无**。
- 求和的加数可以多于 2 个：`Card` 写几就有几个 `inN`。语料只见到 `2`，更多个数未实测。
- `Sub`/`Mul`/`Div` 结构接近，但 `Sub`/`Div` 是固定二元、不带 `Card`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`Add` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`020_Data_HMI.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
