---
instruction: T_CONV
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

时间值转换。取自 `035_Exchange_HOL_Cav_A.xml`（语料 5 处）：

```xml
<Part Name="T_CONV" Version="1.2" UId="26">
  <TemplateValue Name="src_type" Type="Type">Time</TemplateValue>
  <TemplateValue Name="dest_type" Type="Type">DInt</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="29"><IdentCon UId="21" /><NameCon UId="26" Name="IN" /></Wire>
<Wire UId="30"><NameCon UId="26" Name="eno" /><NameCon UId="27" Name="en" /></Wire>
<Wire UId="31"><NameCon UId="26" Name="OUT" /><IdentCon UId="22" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `IN` | 输入 | 是 | 源时间值（**大写**） |
| `OUT` | 输出 | 是 | 转换结果（**大写**） |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `src_type` | 是 | **小写下划线**；语料只见 `Time` |
| `dest_type` | 是 | **小写下划线**；语料只见 `DInt` |

## 常见错误形态

- **引脚写成小写 `in`/`out`**：`T_CONV` 的是**大写** `IN`/`OUT`。
- **模板值写成 `SrcType`/`DestType`**：`T_CONV` 的是**小写下划线**
  `src_type`/`dest_type`，与 `Convert` 的 `SrcType`/`DestType` **不同**。
  这是最容易照抄错的一处。
- **给它加错版本**：语料 5 处全部是 `Version="1.2"`。省略 `Version` 或写别的值都可能失败。
- **把 `T_CONV` 当 `Convert`**：不同指令，模板值命名风格相反。

## 备注

- `Version`：**`1.2`**（语料 5 处一致）。
- 三种风格在同一元素里并存：元素名大写、引脚名大写、模板值名小写加下划线。
  按导出的原样抄，不要"统一风格"。
- **样本较少（5 处）**，只覆盖 `Time → DInt`。
- 相关：`T_ADD`/`T_SUB`/`T_DIFF` 同属时间运算族，本语料有 `T_ADD`(1)/`T_SUB`(3)，
  但尚未单独建条目。
- 粘贴时 UId 必须重新编号。

## 编译验证

`t_conv` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`035_Exchange_HOL_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
