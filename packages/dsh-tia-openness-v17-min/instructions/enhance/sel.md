---
instruction: SEL
tiaVersion: V17
partVersion: "1.4"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: LGF_Demo
source: lab/2026-12-06-lgf-gap-export
---

## 最小 XML 片段

二选一（Select）。取自 `LGF_Demo` 的 `FB_DSH_BasicInstructions_Gap`（操作员手写、编译通过）：

```xml
<Part Name="SEL" Version="1.4" UId="25">
  <TemplateValue Name="value_type" Type="Type">Word</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="26">
  <NameCon UId="25" Name="en" />
  <IdentCon UId="20" />
</Wire>
<Wire UId="28">
  <IdentCon UId="21" />
  <NameCon UId="25" Name="G" />
</Wire>
<Wire UId="29">
  <IdentCon UId="22" />
  <NameCon UId="25" Name="IN0" />
</Wire>
<Wire UId="30">
  <IdentCon UId="23" />
  <NameCon UId="25" Name="IN1" />
</Wire>
<Wire UId="31">
  <NameCon UId="25" Name="OUT" />
  <IdentCon UId="24" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**）|
| `G` | 输入 | **是** | 选择位（**大写**）：`G = 0` 取 `IN0`，`G = 1` 取 `IN1` |
| `IN0` | 输入 | **是** | 第一个候选值 |
| `IN1` | 输入 | **是** | 第二个候选值 |
| `OUT` | 输出 | **是** | 结果 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `value_type` | **是** | 数据类型，本样例 `Word`；`IN0`/`IN1`/`OUT` 共用它 |

## 常见错误形态

- **版本号必须写 `1.4`**：`SEL` 在 V17 里是 `Version="1.4"`。写 1.0 会报
  `Cannot find an instruction with name 'SEL' and version '1.0'`。这与 `TON` 截然相反
  （`TON` 的标准 LAD 版本是 1.0，1.4 反而是故障安全变体），**每条指令的版本必须单独确认，不能类推**。
- **元素名全大写 `SEL`**：与 `Round`（`Round`）、`Mux`（`Mux`）的命名习惯都不同。
- **引脚大小写混用**：`en` 小写，`G`/`IN0`/`IN1`/`OUT` 大写。这是真实形态，不要"统一"。
- **`G` 接成非 Bool**：它是选择位，必须是 `Bool`。

## 备注

- **不需要 `<Instance>`**。
- 本条目此前不存在，且**版本是我们此前不认识的信息**：语料 0 样本时无法确定 `SEL` 的版本，
  一度以为与其他字逻辑指令一样不带版本。实测 `1.4`。
- `SEL` 与 `Mux` 的区别：`SEL` 是二选一（`G` 一个选择位），`Mux` 是多选一（`k` 是索引）。
