---
instruction: Ne
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

不等于比较。取自 `020_Data_HMI.xml`（语料 64 处）：

```xml
<Part Name="Ne" UId="36">
  <TemplateValue Name="SrcType" Type="Type">Int</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="50"><Powerrail /><NameCon UId="36" Name="pre" /><NameCon UId="44" Name="in" /></Wire>
<Wire UId="51"><IdentCon UId="21" /><NameCon UId="36" Name="in1" /></Wire>
<Wire UId="52"><IdentCon UId="22" /><NameCon UId="36" Name="in2" /></Wire>
<Wire UId="53"><NameCon UId="36" Name="out" /><NameCon UId="37" Name="pre" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO，可直接接 `<Powerrail />` |
| `in1` | 输入 | 是 | 左操作数 |
| `in2` | 输入 | 是 | 右操作数 |
| `out` | 输出 | 是 | 两值不等时为真 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料见 `SInt`/`Int`/`DInt`/`LInt`/`USInt`/`UDInt`/`Time` |

## 常见错误形态

- **`SrcType` 与实际类型不符**：见 `Eq` 的同一说明。
- **省掉 `pre`**：比较盒必须先有前置条件。
- **给它加 `Version`**：语料 64 处全部没有。

## 备注

- `Version`：**无**。
- 帮助文档名是 **`CMP <>`**，XML 元素名是 **`Ne`**。
- 与 `Eq` 结构完全一致，只有语义与元素名不同。
- 粘贴时 UId 必须重新编号。

## 编译验证

`ne` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`020_Data_HMI.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
