---
instruction: LIMIT
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

上下限限幅。取自 `SinoARP_Raise_Lower_Lid.xml`（语料 1 处）：

```xml
<Part Name="LIMIT" Version="1.0" UId="52" DisabledENO="true">
  <TemplateValue Name="value_type" Type="Type">DInt</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="77"><IdentCon UId="33" /><NameCon UId="52" Name="MN" /></Wire>
<Wire UId="78"><IdentCon UId="34" /><NameCon UId="52" Name="IN" /></Wire>
<Wire UId="79"><IdentCon UId="35" /><NameCon UId="52" Name="MX" /></Wire>
<Wire UId="80"><NameCon UId="52" Name="OUT" /><IdentCon UId="36" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `MN` | 输入 | 是 | 下限 |
| `IN` | 输入 | 是 | 被限幅的值 |
| `MX` | 输入 | 是 | 上限 |
| `OUT` | 输出 | 是 | 限幅结果 |
| `eno` | 输出 | 否 | 使能输出 |

**注意：引脚名全大写**（`MN`/`IN`/`MX`/`OUT`），与本条目以外的算术指令
（`in`/`out` 小写）不同。

| 模板值 | 必填 | 说明 |
|---|---|---|
| `value_type` | 是 | **小写下划线**风格，语料只见 `DInt` |

## 常见错误形态

- **把引脚写成小写 `mn`/`in`/`mx`/`out`**：`LIMIT` 的引脚是**全大写**。
  这是与 `Add`/`Move` 等最容易混的一处：**元素名大写、模板值名小写、引脚名大写**，
  三者风格不一致。
- **模板值写成 `ValueType` / `Value_Type`**：是 `value_type`（全小写加下划线）。
- **`MN` 大于 `MX`**：逻辑上无意义，运行结果不可预期。
- **给它加错版本**：语料 1 处是 `Version="1.0"`。

## 备注

- `Version`：**`1.0`**（唯一一处样本）。
- **样本极少（1 处）**，只覆盖 `DInt`。用前对照目标工程。
- 与 `InRange` 的区别：`LIMIT` 把值**限幅**后输出；`InRange` 只**判断**是否在区间内。
- 粘贴时 UId 必须重新编号。

## 编译验证

`limit` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`SinoARP_Raise_Lower_Lid.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
