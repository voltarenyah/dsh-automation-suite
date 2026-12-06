---
instruction: InRange
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

区间判断（`min <= in <= max`）。取自 `020_Data_HMI.xml`（语料 12 处）：

```xml
<Part Name="InRange" UId="33">
  <TemplateValue Name="SrcType" Type="Type">Int</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="38"><IdentCon UId="21" /><NameCon UId="33" Name="min" /></Wire>
<Wire UId="39"><IdentCon UId="22" /><NameCon UId="33" Name="in" /></Wire>
<Wire UId="40"><IdentCon UId="23" /><NameCon UId="33" Name="max" /></Wire>
<Wire UId="41"><NameCon UId="33" Name="out" /><NameCon UId="34" Name="en" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO |
| `min` | 输入 | 是 | 下限（**小写**） |
| `in` | 输入 | 是 | 被判断的值 |
| `max` | 输入 | 是 | 上限（**小写**） |
| `out` | 输出 | 是 | 在区间内时为真（Bool） |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料见 `SInt`/`Int`/`Real` |

## 常见错误形态

- **把引脚写成大写 `MIN`/`MAX`**：`InRange` 的是**小写** `min`/`max`。
  这与 `LIMIT` 的全大写 `MN`/`MX` 相反，两个指令最容易搞混的正是这里。
- **搞混三个操作数的顺序**：`LAD-READING.md` 记的顺序是
  **下限、被比较值、上限**，与 XML 引脚 `min` / `in` / `max` 一致。
- **`SrcType` 与实际类型不符**。
- **给它加 `Version`**：语料 12 处全部没有。

## 备注

- `Version`：**无**。
- `out` 是 **Bool**（判断结果），不是限幅后的值。要限幅用 `LIMIT`。
- 与 `LIMIT` 的对照：`InRange` 只判断，`LIMIT` 输出限幅值；
  引脚名大小写风格也相反（`min`/`max` vs `MN`/`MX`）。
- 粘贴时 UId 必须重新编号。

## 编译验证

`inrange` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`020_Data_HMI.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
