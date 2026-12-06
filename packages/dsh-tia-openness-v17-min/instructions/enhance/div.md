---
instruction: Div
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

除法。取自 `000_Main_PC.xml`（语料 17 处）：

```xml
<Part Name="Div" UId="37" DisabledENO="true">
  <AutomaticTyped Name="SrcType" />
</Part>
```

接线：

```xml
<Wire UId="49"><IdentCon UId="30" /><NameCon UId="37" Name="in1" /></Wire>
<Wire UId="50"><IdentCon UId="31" /><NameCon UId="37" Name="in2" /></Wire>
<Wire UId="51"><NameCon UId="37" Name="out" /><IdentCon UId="32" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in1` | 输入 | 是 | 被除数 |
| `in2` | 输入 | 是 | 除数 |
| `out` | 输出 | 是 | 商 |
| `eno` | 输出 | 否 | 使能输出；**除零时为假** |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 见下 | 语料里以 `AutomaticTyped` 形式出现 |

## 常见错误形态

- **忽略 `eno`**：除数为 0 时 `eno` 变假、`out` 无意义。需要防除零时把 `eno`
  串进后续条件，而不是只读 `out`。
- **`out` 写成 `out1`**。
- **没有 `Card` 却写 `in3`**：`Div` 与 `Sub` 一样是二元、不带 `Card`。
- **给它加 `Version`**：语料 17 处全部没有。

## 备注

- `Version`：**无**。
- 与 `Add` 的差异：`Div` **没有 `Card`**，固定两个操作数。
- 整数除法会截断，需要小数则两侧用 `Real`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`div` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`000_Main_PC.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
