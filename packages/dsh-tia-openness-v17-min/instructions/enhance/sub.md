---
instruction: Sub
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

减法。取自 `020_Data_HMI.xml`（语料 20 处）：

```xml
<Part Name="Sub" UId="34" DisabledENO="true">
  <AutomaticTyped Name="SrcType" />
</Part>
```

接线：

```xml
<Wire UId="41"><NameCon UId="33" Name="out" /><NameCon UId="34" Name="en" /></Wire>
<Wire UId="42"><IdentCon UId="24" /><NameCon UId="34" Name="in1" /></Wire>
<Wire UId="43"><IdentCon UId="25" /><NameCon UId="34" Name="in2" /></Wire>
<Wire UId="44"><NameCon UId="34" Name="out" /><IdentCon UId="26" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in1` | 输入 | 是 | 被减数 |
| `in2` | 输入 | 是 | 减数 |
| `out` | 输出 | 是 | `in1 - in2` |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 见下 | 语料里以 `AutomaticTyped` 形式出现 |

## 常见错误形态

- **没有 `Card` 却写 `in3`**：`Sub` 是二元运算，语料 20 处全部只有 `in1`/`in2`，
  且**不带 `Card`**（与 `Add` 不同）。
- **`out` 写成 `out1`**：同 `Add`，输出引脚是 `out`。
- **操作数顺序反了**：`in1 - in2`，减法不满足交换律。
- **给它加 `Version`**：语料 20 处全部没有。

## 备注

- `Version`：**无**。
- 与 `Add` 的差异：`Sub` **没有 `Card`**（固定二元），`Add` 有 `Card` 可多元。
- 粘贴时 UId 必须重新编号。

## 编译验证

`sub` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`020_Data_HMI.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
