---
instruction: PContact
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

正边沿触点 `--|P|--`，取自 `020_Data_HMI.xml`（语料 49 处，全部不带 `Version`）：

```xml
<Part Name="PContact" UId="27" />
```

注意它有**四个**引脚，比普通触点多一个 `pre` 和一个 `bit`：

```xml
<Wire UId="34">
  <Powerrail />
  <NameCon UId="27" Name="pre" />
  <NameCon UId="29" Name="in" />
</Wire>
<Wire UId="35">
  <IdentCon UId="22" />
  <NameCon UId="27" Name="bit" />
</Wire>
<Wire UId="36">
  <IdentCon UId="21" />
  <NameCon UId="27" Name="operand" />
</Wire>
<Wire UId="37">
  <NameCon UId="27" Name="out" />
  <NameCon UId="28" Name="in" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `pre` | 输入 | 是 | 前置 RLO（从电源轨或上一元件来）|
| `operand` | 输入 | 是 | 被检测边沿的 Bool |
| `bit` | 输入 | 是 | **边沿记忆位**，必须是可写的 Bool（不能是常量）|
| `in` | 输入 | 是 | 使能输入（与 `pre` 分开）|
| `out` | 输出 | 是 | 本拍检测到上升沿时为真 |

## 常见错误形态

- **只接三个引脚**：`PContact` 比 `Contact` 多 `pre` 和 `bit`。漏 `bit` 会报引脚未连接。
- **`bit` 接常量或只读变量**：记忆位要被写，接 `<TypedConstant>` 或输入区变量会被拒。
- **把 `PContact` 当 `PBox`**：`PContact` 是触点（`--|P|--`，串联在条件链里）；
  `PBox` 是线圈（`--(P)--`，`bit` 记忆位、输出到链尾）。引脚不完全相同，见 `pbox` 条目。
- **加 `Version`**：语料 49 处全部没有。

## 备注

- `Version`：**无**。
- 语料里 `PContact` 的 `bit` 位与 `operand` 位是**两个不同的变量**，不要图省事共用。
- 粘贴时 UId 必须重新编号。

## 编译验证

`PContact` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
