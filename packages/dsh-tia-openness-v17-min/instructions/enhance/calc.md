---
instruction: Calc
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

复合算术表达式。取自 `CoolingCoupelleSWT2.xml`（语料 21 处）：

```xml
<Part Name="Calc" UId="29" DisabledENO="true">
  <Equation>ln(IN1)/LN(IN2)</Equation>
  <TemplateValue Name="Card" Type="Cardinality">2</TemplateValue>
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="34"><NameCon UId="28" Name="out" /><NameCon UId="29" Name="en" /></Wire>
<Wire UId="35"><IdentCon UId="23" /><NameCon UId="29" Name="in1" /></Wire>
<Wire UId="36"><IdentCon UId="24" /><NameCon UId="29" Name="in2" /></Wire>
<Wire UId="37"><NameCon UId="29" Name="out" /><IdentCon UId="25" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in1` … `inN` | 输入 | 按 `Card` | 表达式的操作数 |
| `out` | 输出 | 是 | 计算结果 |
| `eno` | 输出 | 否 | 使能输出 |

| 子元素 / 模板值 | 必填 | 说明 |
|---|---|---|
| `<Equation>` | 是 | **表达式本体**，`IN1`/`IN2`… 指代 `in1`/`in2` |
| `Card` | 是 | 操作数个数，语料见 `2`/`3`/`4` |
| `SrcType` | 是 | 语料见 `Int`/`DInt`/`Real`/`LReal` |

## 常见错误形态

- **忘了 `<Equation>`**：这是 `Calc` 与小号算术指令最根本的区别。
  没有表达式就没有运算。
- **`Equation` 里用了 `in1` 小写**：表达式里的占位符是**大写** `IN1`、`IN2`
  （实测导出是 `ln(IN1)/LN(IN2)`），而引脚名是小写 `in1`。两者不通用。
- **`Card` 与实际 `inN` 数量不符**：`Equation` 里引用到的最大编号要与 `Card` 一致。
- **`Equation` 里用了未连接的 `INn`**：每个被引用的占位符都要有对应输入。
- **给它加 `Version`**：语料 21 处全部没有。

## 备注

- `Version`：**无**。
- `Equation` 里的函数名大小写**照原样保留**（实测见到 `ln(...)` 与 `LN(...)` 混用），
  说明大小写在此处不敏感，但拷贝时以目标块导出的写法为准。
- `Calc` 适合一条复合表达式（如 `ln(a)/ln(b)`）替代多个算术盒串联；
  简单二元运算仍应优先用 `Add`/`Sub`/`Mul`/`Div`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`calc` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`CoolingCoupelleSWT2.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
