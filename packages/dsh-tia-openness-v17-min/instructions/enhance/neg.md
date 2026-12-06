---
instruction: Neg
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

取负（算术取反）。取自 `SinoARP_Raise_Lower_Lid.xml`（语料 1 处）：

```xml
<Part Name="Neg" UId="49" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">DInt</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="68"><NameCon UId="48" Name="out" /><NameCon UId="49" Name="en" /></Wire>
<Wire UId="69"><IdentCon UId="27" /><NameCon UId="49" Name="in" /></Wire>
<Wire UId="70"><NameCon UId="49" Name="out" /><IdentCon UId="28" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 数值 |
| `out` | 输出 | 是 | 取负后的值 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料只见 `DInt` |

## 常见错误形态

- **把 `Neg` 当逻辑非**：`Neg` 是**算术取负**（`-x`）；
  逻辑非是 `<Part Name="Not" />`。两者完全不同。
- **写成 `in1`**：`Neg` 单输入，引脚名是 `in`。
- **给它加 `Version`**：语料 1 处没有。

## 备注

- `Version`：**无**。
- **样本极少（1 处）**，且只验证过 `DInt`。用前对照目标工程。
- 与 `Not` 的对照见 `not.md`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`neg` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`SinoARP_Raise_Lower_Lid.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
