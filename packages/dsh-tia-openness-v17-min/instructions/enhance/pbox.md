---
instruction: PBox
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

正边沿线圈 `--(P)--`，取自 `051_SingleServoControl.xml`（语料 11 处，全部不带 `Version`）：

```xml
<Part Name="PBox" UId="36" />
```

引脚接线：

```xml
<Wire UId="53">
  <NameCon UId="35" Name="out" />
  <NameCon UId="36" Name="in" />
</Wire>
<Wire UId="54">
  <IdentCon UId="26" />
  <NameCon UId="36" Name="bit" />
</Wire>
<Wire UId="55">
  <NameCon UId="36" Name="out" />
  <NameCon UId="37" Name="IN" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 本拍的 RLO |
| `bit` | 输入 | 是 | 边沿记忆位，必须是可写 Bool |
| `out` | 输出 | 是 | 检测到上升沿的那一拍为真 |

与 `PContact` 的差别：`PBox` **没有** `pre` 和 `operand`，它检测的是进来的 RLO 本身，
不是某个位；`PContact` 检测的是 `operand` 那个信号。

## 常见错误形态

- **照 `PContact` 的引脚去接 `PBox`**：`PBox` 没有 `pre` / `operand`，多接会报未知引脚。
- **`bit` 接常量**：记忆位必须可写。
- **以为 `PBox` 也是"触点"**：它是线圈形态，通常是链的终点，`out` 之后一般不再串元件。
- **加 `Version`**：语料 11 处全部没有。

## 备注

- `Version`：**无**。
- 语料里 `PBox` 只出现在 4 个文件（`051_SingleServoControl.xml`、`CoolingCoupelleSWT2.xml`、
  `Digital_Interface_Cav.xml`、`Moulex_Cycle.xml`），样本面较窄；写新逻辑时优先沿用这些文件里的接法。
- 粘贴时 UId 必须重新编号。

## 编译验证

`PBox` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
