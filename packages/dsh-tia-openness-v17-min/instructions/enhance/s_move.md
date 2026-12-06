---
instruction: S_Move
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

字符串移动（自闭合，无模板值）。取自 `030_Status_Management_Cav_A.xml`（语料 19 处）：

```xml
<Part Name="S_Move" UId="30" DisabledENO="true" />
```

接线：

```xml
<Wire UId="38"><NameCon UId="29" Name="out" /><NameCon UId="30" Name="en" /></Wire>
<Wire UId="39"><IdentCon UId="25" /><NameCon UId="30" Name="in" /></Wire>
<Wire UId="40"><NameCon UId="30" Name="out" /><IdentCon UId="26" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 源 **STRING / WSTRING** |
| `out` | 输出 | 是 | 目标 **STRING / WSTRING** |
| `eno` | 输出 | 否 | 使能输出 |

**没有 `TemplateValue`**：语料 19 处全部是自闭合元素。

## 常见错误形态

**这条是本文件存在的主要理由：`S_Move` 不是 `Move`。**

- **把 `S_Move` 当 `Move` 的别名**：两者是**不同指令**。
  - `Move`：值移动，有 `Card` 模板值，输出引脚是 `out1`；
  - `S_Move`：**字符串**移动，无模板值，输出引脚是 `out`，且 `in`/`out` 必须是
    `STRING`/`WSTRING`。
  用错会得到类型不匹配或引脚不存在。
- **给 `S_Move` 加 `Card`**：它不需要，加了会报模板值非法。
- **输出引脚写 `out1`**：`S_Move` 的是 `out`。
- **加 `Version`**：语料 19 处全部没有。

## 备注

- `Version`：**无**。
- 与 `Move` 的完整对照：`Move` 多元（`Card`）、`out1..outN`、值类型；
  `S_Move` 单元、`out`、字符串类型。**别名映射里两者被刻意标为"不同指令"**。
- 严格来说「字符串移动」的文档页是 `S_MOVE`，而「值移动」是 `MOVE`——
  帮助文档同样区分大小写。
- 粘贴时 UId 必须重新编号。

## 编译验证

`s_move` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`030_Status_Management_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
