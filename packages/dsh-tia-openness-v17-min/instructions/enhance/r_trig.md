---
instruction: R_TRIG
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

上升沿检测（带实例）。取自 `R800_CU4_UpdateTool_A.xml`（语料 6 处）：

```xml
<Part Name="R_TRIG" Version="1.0" UId="26">
  <Instance Scope="GlobalVariable" UId="27">
    <Component Name="R_TRIG_DB_5" />
  </Instance>
</Part>
```

接线：

```xml
<Wire UId="32"><NameCon UId="25" Name="out" /><NameCon UId="26" Name="CLK" /></Wire>
<Wire UId="33"><NameCon UId="26" Name="Q" /><IdentCon UId="22" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `CLK` | 输入 | 是 | 被检测信号（**大写**） |
| `Q` | 输出 | 是 | 本拍检测到上升沿时为真（**大写**） |

**必须有 `<Instance>`**：`R_TRIG` 是带背景数据的指令，语料 6 处全部带实例。

## 常见错误形态

- **漏掉 `<Instance>`**：`R_TRIG` 需要背景 DB 记住上一拍的 `CLK`。
  批 A 的实测证明这类错误**导入能过、编译才报**
  （`The operand required at the input or output is missing or has an incorrect data type.`）。
- **引脚写成小写 `clk`/`q`**：`CLK`/`Q` 是**大写**。
- **把 `R_TRIG` 当 `PContact` 用**：`PContact` 是**触点**（串在逻辑链里、靠 `bit` 记忆位），
  `R_TRIG` 是**盒指令**（带实例 DB）。两者用途相近但形态完全不同。
- **省略 `Version`**：语料 6 处全部是 `Version="1.0"`。

## 备注

- `Version`：**`1.0`**。
- 与 `PContact`/`PBox` 的对照：那两者属于位逻辑（memory bit），
  `R_TRIG` 属于带实例的盒指令。
- `F_TRIG`（下降沿）结构相同，但**本语料 0 样本**，未建条目。
- 粘贴时 UId 必须重新编号，`<Instance>` 里的实例名要换成目标工程里真实存在的实例。

## 编译验证

`r_trig` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`R800_CU4_UpdateTool_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
