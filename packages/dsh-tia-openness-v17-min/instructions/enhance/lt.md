---
instruction: Lt
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

小于比较。取自 `030_Status_Management_Cav_A.xml`（语料 27 处）：

```xml
<Part Name="Lt" UId="30">
  <TemplateValue Name="SrcType" Type="Type">Time</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="36"><NameCon UId="29" Name="out" /><NameCon UId="30" Name="pre" /></Wire>
<Wire UId="37"><IdentCon UId="22" /><NameCon UId="30" Name="in1" /></Wire>
<Wire UId="38"><IdentCon UId="23" /><NameCon UId="30" Name="in2" /></Wire>
<Wire UId="39"><NameCon UId="30" Name="out" /><NameCon UId="31" Name="pre" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO |
| `in1` | 输入 | 是 | 左操作数 |
| `in2` | 输入 | 是 | 右操作数 |
| `out` | 输出 | 是 | `in1 < in2` 时为其 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料见 `SInt`/`Int`/`DInt`/`Real`/`Time` |

## 常见错误形态

- **`SrcType` 与实际类型不符**。
- **省掉 `pre`**。
- **给它加 `Version`**：语料 27 处全部没有。

## 备注

- `Version`：**无**。语料里 `Lt` 同时出现在 `LAD` 与 `F_LAD`。
- 帮助文档名是 **`CMP <`**，XML 元素名是 **`Lt`**。
- 方向：`in1 < in2`。与 `Gt` 相反，别照抄 `Gt` 只改名字而忘了操作数顺序。
- 粘贴时 UId 必须重新编号。

## 编译验证

`lt` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`030_Status_Management_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
