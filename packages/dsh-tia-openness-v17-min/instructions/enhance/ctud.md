---
instruction: CTUD
tiaVersion: V17
partVersion: unverified
verified: export-only
source: none
---

## 最小 XML 片段

**本批次没有样本。**

语料的 471 个含代码块里，`<Part Name="CTUD">` 出现 **0 次**。没有现成 XML 可抄。

## 必填引脚与默认值

**未验证。** 依据 `CTU` 的实测形态与 IEC 61131-3 的 `CTUD` 语义，**推测**为：

| 引脚 | 推测 | 依据 |
|---|---|---|
| `CU` | 加计数脉冲 | 同 `CTU` |
| `CD` | 减计数脉冲 | `CTUD` 独有 |
| `R` | 复位 | 同 `CTU` |
| `LD` | 装载 | `CTUD` 独有 |
| `PV` | 预设值 | 同 `CTU` |
| `QU` | `CV >= PV` | 与 `CTU.Q` 对应 |
| `QD` | `CV <= 0` | 减计数侧 |
| `CV` | 当前值 | 同 `CTU` |

模板值**推测**为 `value_type`。

**以上全部是推测，不是实测。**

## 常见错误形态

- **照抄本文件当已知事实**：零样本条目，无语料背书。
- **以为 `CTUD` 就是把 `CTU` 加一个 `CD`**：它还多了 `LD`，且输出分成 `QU` / `QD` 两路，
  不是单一 `Q`。
- **漏 `<Instance>`**：三个计数器都带实例，这条几乎肯定也需要，但未能实测确认。

## 备注

- `partVersion`：**未验证**（语料 0 处）。
- **补齐方式**：同 `CTD`——在用户新建的 TIA 项目里放一条 `CTUD`、导出、回填，并在 #23 的流程里改为
  `verified: compiled`。
- 在补齐之前，模型**不应**凭本文件写出 `CTUD` 的 XML。
