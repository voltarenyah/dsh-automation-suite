---
instruction: TONR
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

时间累加器（可保持），取自 `Digital_Interface_Cav.xml`（语料 33 处，全部 `1.0`）：

```xml
<Part Name="TONR" Version="1.0" UId="42">
  <Instance Scope="LocalVariable" UId="43">
    <Component Name="T_Time_Bead_Close" />
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

引脚接线——**比 `TON` 多一个 `R`**：

```xml
<Wire UId="59">
  <NameCon UId="40" Name="out" />
  <NameCon UId="42" Name="IN" />
</Wire>
<Wire UId="62">
  <NameCon UId="41" Name="out" />
  <NameCon UId="42" Name="R" />
</Wire>
<Wire UId="63">
  <IdentCon UId="31" />
  <NameCon UId="42" Name="PT" />
</Wire>
<Wire UId="64">
  <NameCon UId="42" Name="Q" />
  <NameCon UId="44" Name="en" />
</Wire>
<Wire UId="65">
  <NameCon UId="42" Name="ET" />
  <OpenCon UId="45" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 累加使能 |
| `R` | 输入 | **是（`TONR` 独有）** | 复位，把 `ET` 清零 |
| `PT` | 输入 | 是 | 目标时间 |
| `Q` | 输出 | 是 | `ET` 达到 `PT` 时为真 |
| `ET` | 输出 | 否 | 累计时间；**`TONR` 的价值就在这里，通常要读** |

## 常见错误形态

- **照 `TON` 的引脚接，漏掉 `R`**：这是 `TONR` 与 `TON` 唯一的引脚差异，漏了必报。
  反过来，`TON` 没有 `R`，把 `R` 接到 `TON` 上也会报错。
- **不读 `ET`**：`TONR` 的用途就是"断电/断信号后累计时间仍保留"，不读 `ET` 等于没用它。
- **以为 `R` 会在 `Q` 到时后自动清**：不会，必须显式给 `R` 信号。
- **模板值给多了**：`TONR` 1.0 只接受 `time_type`，加 `codedbool_type` 等会失败。

## 备注

- `partVersion`：语料 33 处**全部 `1.0`**，没观察到 `1.4`。
- 语料 6 个文件都用到它，是这批计时器里除 `TON` 外最常用的一个。
- 粘贴时 UId 必须重新编号。

## 编译验证

`TONR` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
