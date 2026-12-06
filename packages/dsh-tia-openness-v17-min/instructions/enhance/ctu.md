---
instruction: CTU
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

加计数器，取自 `Digital_Interface_Cav.xml`（语料仅 2 处，均 `1.0`）：

```xml
<Part Name="CTU" Version="1.0" UId="28">
  <Instance Scope="LocalVariable" UId="29">
    <Component Name="C_Nb_Cure_Last_Reheat" />
  </Instance>
  <TemplateValue Name="value_type" Type="Type">Int</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="33">
  <NameCon UId="26" Name="out" />
  <NameCon UId="28" Name="CU" />
</Wire>
<Wire UId="35">
  <NameCon UId="27" Name="out" />
  <NameCon UId="28" Name="R" />
</Wire>
<Wire UId="36">
  <IdentCon UId="24" />
  <NameCon UId="28" Name="PV" />
</Wire>
<Wire UId="37">
  <NameCon UId="28" Name="CV" />
  <IdentCon UId="25" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `CU` | 输入 | 是 | 计数脉冲（**只数上升沿**）|
| `R` | 输入 | 是 | 复位，把 `CV` 清零 |
| `PV` | 输入 | 是 | 预设值 |
| `Q` | 输出 | 否 | `CV >= PV` 时为真（语料里这条样本没接）|
| `CV` | 输出 | 是 | 当前计数值 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `value_type` | 是 | `Int`（语料所见；`DInt` 等其他类型未验证）|

## 常见错误形态

- **`value_type` 写成 `time_type`**：计时器用 `time_type`，计数器用 **`value_type`**。两者不同。
- **漏 `<Instance>`**：计数器必须有实例。
- **以为 `CU` 为真就每拍都加**：`CTU` 只在上升沿加一。持续为真只加一次。
- **`R` 接了常量**：语料里 `R` 接的是一个元件的 `out`；接常量真值会让计数器永远清零。

## 备注

- `partVersion`：语料 **2 处，全部 `1.0`**。样本很少。
- `CTD`（减计数）与 `CTUD`（加减计数）在语料里**完全没有出现**——
  本条目不对那两条负责，它们的写法属于**未验证**范围。
- 粘贴时 UId 必须重新编号。

## 编译验证

`CTU` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
