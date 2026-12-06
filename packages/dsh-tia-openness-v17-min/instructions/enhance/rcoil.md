---
instruction: RCoil
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

复位线圈 `(R)`，取自 `020_Data_HMI.xml`（语料 118 处，全部不带 `Version`）：

```xml
<Part Name="RCoil" UId="38" />
```

引脚接线：

```xml
<Wire UId="56">
  <NameCon UId="37" Name="out" />
  <NameCon UId="38" Name="in" />
</Wire>
<Wire UId="57">
  <IdentCon UId="25" />
  <NameCon UId="38" Name="operand" />
</Wire>
```

同一批语料里正好能看到**常闭触点**与 `RCoil` 一起用的例子（同一文件 `020_Data_HMI.xml`）：

```xml
<Part Name="Contact" UId="46">
  <Negated Name="operand" />
</Part>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 复位条件 |
| `operand` | 输入 | 是 | 被复位的 Bool |
| `out` | 输出 | **否** | 语料里无出线 |

## 常见错误形态

- **把 `RCoil` 当"取反线圈"**：取反线圈是 `Coil` + `<Negated>`，而 `RCoil` 是**复位保持位**。
  两者输出行为不同：取反每拍都写，复位只在条件为真时清零。
- **一条线接多个复位线圈后忘了 operand 各不相同**：语料里确实见过一条 `<Wire>` 接 7 个 `RCoil` 的
  `in`，但每个 `RCoil` 各自有一根 `<Wire>` 指向自己的 `operand`，别把 operand 也共用。
- **加 `Version`**：语料 118 处全部没有。

## 备注

- `Version`：**无**。
- `RCoil` 与 `SCoil` 成对使用是 TIA 里实现保持逻辑的常规写法；要单元素实现见 `Sr`。
- 粘贴时 UId 必须重新编号。

## 编译验证

`RCoil` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
