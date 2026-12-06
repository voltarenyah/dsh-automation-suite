---
instruction: Ge
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

大于等于比较。取自 `240_Bladder_and_Valves_Cav_A.xml`（语料 31 处）：

```xml
<Part Name="Ge" UId="53">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="82"><NameCon UId="52" Name="eno" /><NameCon UId="53" Name="pre" /></Wire>
<Wire UId="84"><IdentCon UId="34" /><NameCon UId="53" Name="in1" /></Wire>
<Wire UId="85"><IdentCon UId="35" /><NameCon UId="53" Name="in2" /></Wire>
<Wire UId="86"><NameCon UId="53" Name="out" /><NameCon UId="61" Name="in1" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO；可接上游盒的 `eno` |
| `in1` | 输入 | 是 | 左操作数 |
| `in2` | 输入 | 是 | 右操作数 |
| `out` | 输出 | 是 | `in1 >= in2` 时为其 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料见 `SInt`/`DInt`/`Real`/`Time` |

## 常见错误形态

- **`SrcType` 与实际类型不符**。
- **省掉 `pre`**。
- **给它加 `Version`**：语料 31 处全部没有。

## 备注

- `Version`：**无**。语料里 `Ge` 同时出现在 `LAD` 与 `F_LAD`。
- 帮助文档名是 **`CMP >=`**，XML 元素名是 **`Ge`**。
- 边界包含等于（与 `Gt` 的区别就在于此）。
- 粘贴时 UId 必须重新编号。

## 编译验证

`ge` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`240_Bladder_and_Valves_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
