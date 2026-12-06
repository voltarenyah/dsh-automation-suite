---
instruction: NContact
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

**负边沿触点** `--|N|--`，取自 `030_Faults_Cav_A.xml`（语料 30 处）：

```xml
<Part Name="NContact" UId="27" />
```

引脚与 `PContact` 同构（`pre` / `operand` / `bit` / `in` / `out`），只是检测的是**下沿**。

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO |
| `operand` | 输入 | 是 | 被检测边沿的 Bool |
| `bit` | 输入 | 是 | 边沿记忆位，必须可写 |
| `in` | 输入 | 是 | 使能输入 |
| `out` | 输出 | 是 | 本拍检测到下降沿时为真 |

## 常见错误形态

**这条是本文件存在的主要理由：`NContact` 不是常闭触点。**

- **把 `NContact` 当常闭触点**：会写出**逻辑相反**的程序。常闭触点是
  `<Part Name="Contact"><Negated Name="operand" /></Part>`。
  两者语义完全不同：
  - 常闭触点：`operand` 为 **假** 时导通（每拍都成立）；
  - `NContact`：只在 `operand` **由真变假的那一拍**导通一次。
- **找不到 `Negated` 就改用 `NContact`**：这是最容易犯的替换错误。
- **给它加 `Version`**：语料 30 处全部没有。

## 备注

- `Version`：**无**。
- 语料里 `NContact`（30 处）与 `Contact`+`Negated`（25 个文件）**并存**，
  说明 TIA 在不同场景会导出不同形态。照抄时**保持导出的原样**，不要互相替换。
- 粘贴时 UId 必须重新编号。

## 编译验证

`NContact` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
