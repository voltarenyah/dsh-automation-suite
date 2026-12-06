---
instruction: ResetIECTimerCoil
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

复位 IEC 定时器线圈 `--( RT )--`，取自 `DSP_Management.xml`（语料仅 1 处）：

```xml
<Part Name="ResetIECTimerCoil" UId="33" />
```

引脚接线：

```xml
<Wire UId="47">
  <NameCon UId="32" Name="out" />
  <NameCon UId="33" Name="in" />
</Wire>
<Wire UId="48">
  <IdentCon UId="26" />
  <NameCon UId="33" Name="operand" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 复位条件 |
| `operand` | 输入 | 是 | 被复位的**定时器实例**（不是 Bool，而是 `TON`/`TOF` 等实例）|
| `out` | 输出 | **否** | 线圈形态，语料里无出线 |

## 常见错误形态

- **`operand` 接一个普通 Bool**：这里要接的是 IEC 定时器的实例（如某个 `TON` 的 `<Instance>` 指向的变量），
  接 Bool 会被类型检查拒。
- **以为它等于把 `TON.IN` 置假**：`IN` 置假只是停止计时，`ET` 保留；`RT` 复位会把累计时间清零。
  要清账用 `RT`，要停表用 `IN`。
- **给它接出线**：`ResetIECTimerCoil` 是线圈，语料里没有 `out`。
- **加 `Version`**：语料 1 处，没有 `Version`。

## 备注

- `Version`：**无**。
- **语料只有 1 处样本**（`DSP_Management.xml`）。这是本批 16 条里样本最少的一条，
  写错的风险相对高，实际使用前最好在目标工程里先找一条现成的对照。
- 与它相关的还有 `ResetIECTimer`（盒形态，非线圈），本批样本里**没有**出现，不要照名字推断写法。
- 粘贴时 UId 必须重新编号。

## 编译验证

`ResetIECTimerCoil` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
