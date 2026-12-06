---
instruction: O
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

OR 盒（并联分支合并），取自 `030_Faults_Cav_A.xml`（语料 234 处，全部不带 `Version`）：

```xml
<Part Name="O" UId="82">
  <TemplateValue Name="Card" Type="Cardinality">30</TemplateValue>
</Part>
```

`Card` 是**输入支路数**，必须与实际接进来的 `inN` 数量一致。

引脚接线（每条支路一根线，接到 `in1`…`inN`）：

```xml
<Wire UId="86">
  <NameCon UId="52" Name="out" />
  <NameCon UId="82" Name="in1" />
</Wire>
<Wire UId="88">
  <NameCon UId="53" Name="out" />
  <NameCon UId="82" Name="in2" />
</Wire>
<!-- … in3 … in30 … -->
<Wire UId="145">
  <NameCon UId="82" Name="out" />
  <NameCon UId="83" Name="in" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in1` … `inN` | 输入 | 是 | 并联支路，**从 1 开始连续编号**，无 `in0` |
| `out` | 输出 | 是 | 合并后的 RLO |

| 模板值 | 取值 | 说明 |
|---|---|---|
| `Card` | 整数 | 支路数；语料里见过 2、8、30 |

## 常见错误形态

- **用了 `in0`**：编号从 `in1` 开始。
- **`Card` 与实际接线数不一致**：接了 `in1..in5` 却写 `Card=4`，会报模板不匹配。
- **把所有支路写进同一个 `<Wire>`**：语料里每个 `inN` 各自一根 `<Wire>`，
  只有 `<Powerrail>` 那种"多目标"的线才会一根线接多个端点。
- **以为 `O` 是"或线圈"**：它是**盒**，是条件链里的合并元件，不是输出线圈。
- **加 `Version`**：语料 234 处全部没有。

## 备注

- `Version`：**无**。
- `O` 在语料里比想象中常用（234 处、24 个文件），是仅次于 `Contact`/`Coil` 的高频元件。
- 与 `O` 对应的是 `And`（串联盒），本批样本里没出现——不要凭对称性推断它的写法。
- 粘贴时 UId 必须重新编号。

## 编译验证

`O` 的元素形态（`Version` 与模板值）在 `PEI_SinoARP_SWT2`（V17，1155 块）里
导入并编译，**`errorCount == 0`**。验证方式是把这个元素放进一条 TIA 自己的导出
网络（保留原块 Interface 与接线），所以证明的是"这个元素形态可被 TIA 接受"，
不是"整段程序逻辑正确"。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关。
