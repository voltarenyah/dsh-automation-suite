---
instruction: Sr
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

置位/复位触发器（置位优先），取自 `CoolingCoupelleSWT2.xml`（语料 12 处，全部不带 `Version`）：

```xml
<Part Name="Sr" UId="39" />
```

引脚是小写，且 `r1` 带编号：

```xml
<Wire UId="56">
  <NameCon UId="37" Name="out" />
  <NameCon UId="39" Name="s" />
</Wire>
<Wire UId="58">
  <NameCon UId="38" Name="out" />
  <NameCon UId="39" Name="r1" />
</Wire>
<Wire UId="59">
  <IdentCon UId="23" />
  <NameCon UId="39" Name="operand" />
</Wire>
<Wire UId="60">
  <NameCon UId="39" Name="q" />
  <NameCon UId="40" Name="in" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `s` | 输入 | 是 | 置位 |
| `r1` | 输入 | 是 | 复位（**注意是 `r1` 不是 `r`**）|
| `operand` | 输入 | 是 | 被保持的 Bool |
| `q` | 输出 | 是 | 触发器的当前状态 |

## 常见错误形态

- **把复位引脚写成 `r`**：语料里是 `r1`。写 `r` 会报引脚不存在。
- **把引脚名大写化**：这里是 `s` / `r1` / `q`，全小写。计时器才是 `IN` / `PT` / `Q` / `ET` 大写。
  这个大小写差异在同一份 XML 里并存，按元素分别记。
- **在 `q` 之后又串 `SCoil`**：`Sr` 已经把置位/复位合成了一个元素，再串线圈是重复逻辑。
- **加 `Version`**：语料 12 处全部没有。

## 备注

- `Version`：**无**。
- `Sr` 是**置位优先**（set dominant）；复位优先的触发器是 `RS`，本批样本里没有出现，
  不要凭名字推断它的引脚——那属于未验证范围。
- 语料只出现在 2 个文件（`030_Faults_Cav_A.xml`、`CoolingCoupelleSWT2.xml`）。
- 粘贴时 UId 必须重新编号。

## 编译验证

`Sr` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
