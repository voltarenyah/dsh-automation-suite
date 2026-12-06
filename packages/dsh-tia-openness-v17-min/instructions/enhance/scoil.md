---
instruction: SCoil
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

置位线圈 `(S)`，取自 `030_Status_Management_Cav_A.xml`（语料 123 处，全部不带 `Version`）：

```xml
<Part Name="SCoil" UId="46" />
```

引脚接线：

```xml
<Wire UId="74">
  <NameCon UId="45" Name="out" />
  <NameCon UId="46" Name="in" />
</Wire>
<Wire UId="75">
  <IdentCon UId="24" />
  <NameCon UId="46" Name="operand" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 置位条件 |
| `operand` | 输入 | 是 | 被置位的 Bool |
| `out` | 输出 | **否** | 与 `Coil` 一样，语料里无出线 |

## 常见错误形态

- **把 `SCoil` 当赋值线圈**：`(S)` 是**保持型**——条件为真时置位一次，条件变假后**继续保持**。
  想每拍都跟随条件请用 `Coil`。这是最常被写错的语义差异。
- **以为要复位就会自动复位**：不会。置位后必须另一个 `RCoil`（或同一个 `Sr` 触发器）来复位。
- **加 `Version`**：语料 123 处全部没有。

## 备注

- `Version`：**无**。
- `Sr`（置位优先触发器）是把 `SCoil` + `RCoil` 合成一个元素，引脚名为 `s` / `r1` / `operand` / `q`，
  与单用 `SCoil` 的接线完全不同。见 `sr` 条目。
- 粘贴时 UId 必须重新编号。

## 编译验证

`SCoil` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
