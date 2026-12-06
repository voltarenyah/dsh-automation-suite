---
instruction: Coil
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

赋值线圈，取自 `Moteur.xml`（语料 264 处，全部不带 `Version`）：

```xml
<Part Name="Coil" UId="40" />
```

引脚接线：

```xml
<Wire UId="58">
  <NameCon UId="39" Name="out" />
  <NameCon UId="40" Name="in" />
</Wire>
<Wire UId="59">
  <IdentCon UId="22" />
  <NameCon UId="40" Name="operand" />
</Wire>
```

**取反线圈 `-(/)` 不是另一个元素**，是 `Coil` 带 `<Negated>`：

```xml
<Part Name="Coil" UId="40">
  <Negated Name="operand" />
</Part>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 从条件链末端接来 |
| `operand` | 输入 | 是 | 被赋值的 Bool |
| `out` | 输出 | **否** | 语料里赋值线圈**没有**出线——它是链的终点 |

`Coil` 与 `Contact` 的关键差别就在 `out`：触点是串联元件（必有出线），线圈是终点（通常无出线）。

## 常见错误形态

- **给线圈接出线**：语料里赋值/置位/复位线圈均无 `out` 线。硬接会让 TIA 报拓扑错误。
- **去找 `NegCoil`**：不存在，取反 = `Coil` + `<Negated Name="operand" />`。
- **把 `Coil` 当置位/复位用**：`(S)` 是 `SCoil`、`(R)` 是 `RCoil`，三个是不同元素。
- **加 `Version` 属性**：语料 264 处全部没有。

## 备注

- `Version`：**无**。
- 同一 `<Wire>` 可以同时接多个线圈的 `in`（并联输出），语料里见过一条线接 7 个 `RCoil`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`Coil` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
