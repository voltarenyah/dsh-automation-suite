---
instruction: TP
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

脉冲定时器，取自 `CoolingCoupelleSWT2.xml`（语料仅 1 处）：

```xml
<Part Name="TP" Version="1.0" UId="27">
  <Instance Scope="LocalVariable" UId="28">
    <Component Name="S_ConveyorMotorOutput" />
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="35">
  <NameCon UId="26" Name="out" />
  <NameCon UId="27" Name="IN" />
</Wire>
<Wire UId="36">
  <IdentCon UId="22" />
  <NameCon UId="27" Name="PT" />
</Wire>
<Wire UId="37">
  <NameCon UId="27" Name="Q" />
  <NameCon UId="29" Name="in" />
</Wire>
<Wire UId="38">
  <NameCon UId="27" Name="ET" />
  <OpenCon UId="32" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 上升沿触发，产生一个宽度为 `PT` 的脉冲 |
| `PT` | 输入 | 是 | 脉冲宽度 |
| `Q` | 输出 | 是 | 脉冲期间为真 |
| `ET` | 输出 | 否 | 已计时间 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `time_type` | 是 | `Time` |

## 常见错误形态

- **以为 `IN` 一直为真就持续输出**：`TP` 只在 `IN` 的**上升沿**触发一次，脉冲宽度固定为 `PT`，
  与 `IN` 持续多久无关。要"保持期间一直输出"用 `TON` 或直接跟随。
- **把 `PT` 写成数字**：`PT` 是 `Time` 类型，常量要写成 `T#500MS` 一类（`<TypedConstant>`），
  不能写裸整数。
- **漏 `<Instance>`**：必须有一个实例。

## 备注

- `partVersion`：语料里只观察到 `1.0`，**且只有 1 处**。这个样本量很小，
  实际工程里若碰到 `1.4` 的 `TP`，按 `TON` 1.4 的六项模板类推——但那属于**未验证**，
  本条目只对 `1.0` 的形态负责。
- 粘贴时 UId 必须重新编号。

## 编译验证

`TP` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
