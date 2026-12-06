---
instruction: Contact
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

常开触点，取自 `000_Main_Safety.xml`（语料 1554 处，全部不带 `Version` 属性）：

```xml
<Part Name="Contact" UId="42" />
```

引脚由 `<Wire>` 接出来，不是写在 `<Part>` 上。一个触点的典型三根线：

```xml
<Wire UId="63">
  <Powerrail />
  <NameCon UId="42" Name="in" />
</Wire>
<Wire UId="64">
  <IdentCon UId="21" />
  <NameCon UId="42" Name="operand" />
</Wire>
<Wire UId="65">
  <NameCon UId="42" Name="out" />
  <NameCon UId="44" Name="in1" />
</Wire>
```

**常闭触点不是另一个元素**，而是同一个 `Contact` 带一个 `<Negated>` 子元素
（取自 `005_Switch_Cav_A.xml`、`020_Data_HMI.xml` 等 25 个文件）：

```xml
<Part Name="Contact" UId="30">
  <Negated Name="operand" />
</Part>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | 从电源轨或上一元件的 `out` 接来 |
| `operand` | 输入 | 是 | 被检测的 Bool（`<IdentCon>` 指向一个 `<Access>`）|
| `out` | 输出 | 是 | 送往下游元件的 `in` / `in1..inN` |

## 常见错误形态

- **去找 `NegContact` / 常闭触点元素**：不存在。常闭 = `Contact` + `<Negated Name="operand" />`。
- **把 `NContact` 当常闭触点**：`NContact` 是**负边沿**触点，语义完全不同。见 `ncontact` 条目。
- **给 `Contact` 加 `Version`**：语料 1554 处全部没有 `Version`。加了可能被拒。
- **把引脚写成 `<Part>` 的属性**：引脚是通过 `<Wire>` + `<NameCon>` 表达的，`<Part>` 上只有
  `Name` / `UId`（以及可能的 `Negated` 子元素）。

## 备注

- `Version`：**无**。触点在语料里从来不带这个属性。
- 多触点并联进一个 OR 盒（`O`）时，每个触点各占一个 UId，全部接 `<NameCon UId="<O>" Name="inN" />`。
- UId 在同一 `CompileUnit` 内与 `Access`/`Part`/`Wire`/`OpenCon` 共用一个空间，**粘贴时必须重新编号**。

## 编译验证

`Contact` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
