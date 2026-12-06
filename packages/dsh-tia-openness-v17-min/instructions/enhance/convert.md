---
instruction: Convert
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

类型转换（显式 CONV 盒）。取自 `000_Main_PC.xml`（语料 5 处）：

```xml
<Part Name="Convert" UId="36" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">LInt</TemplateValue>
  <TemplateValue Name="DestType" Type="Type">Real</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="47"><IdentCon UId="28" /><NameCon UId="36" Name="in" /></Wire>
<Wire UId="48"><NameCon UId="36" Name="out" /><IdentCon UId="29" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 源值（单数，不是 `in1`） |
| `out` | 输出 | 是 | 转换结果 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 源类型：语料见 `DInt`/`LInt`/`Real` |
| `DestType` | 是 | 目标类型：语料见 `Int`/`Real` |

## 常见错误形态

- **只写 `DestType` 不写 `SrcType`**：两个都要。TIA 用 `SrcType` 校验接线类型。
- **`SrcType` 与实际输入类型不符**：会报类型不匹配。
- **`out` 写成 `out1`**。
- **给它加 `Version`**：语料 5 处全部没有。

## 备注

- `Version`：**无**。
- 帮助文档里这条叫 **`CONVERT`**，XML 元素名是 **`Convert`**；
  **不是** `CONV`（`CONV` 是帮助页里的另一个叫法，映射见 `aliases.json`）。
- **样本较少（5 处）**，且 `SrcType`/`DestType` 组合只覆盖了少数几种。
- 算术指令之间常常**不需要**显式 `Convert`——TIA 会做隐式转换；
  手写时容易双写。只有当类型确实需要显式改变时才用它。
- 粘贴时 UId 必须重新编号。

## 编译验证

`convert` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`000_Main_PC.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
