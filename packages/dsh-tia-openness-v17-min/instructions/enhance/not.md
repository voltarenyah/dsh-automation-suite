---
instruction: Not
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

逻辑非。取自 `CoolingCoupelleSWT2.xml`（语料 2 处）：

```xml
<Part Name="Not" UId="32" />
```

接线：

```xml
<Wire UId="45"><NameCon UId="31" Name="out" /><NameCon UId="32" Name="in" /></Wire>
<Wire UId="46"><NameCon UId="32" Name="out" /><NameCon UId="33" Name="in" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | 是 | Bool |
| `out` | 输出 | 是 | 取反 |

**没有 `en` / `eno`**：`Not` 是自闭合元素，不带使能引脚，也不需要模板值。

## 常见错误形态

- **给它补 `en`/`eno`**：语料 2 处都是自闭合的 `<Part Name="Not" UId="..."/>`，
  没有使能引脚。按算术指令的习惯补上去会报引脚不存在。
- **把 `Not` 当算术取负**：逻辑非。算术取负是 `Neg`。
- **给它加 `Version` 或 `TemplateValue`**：语料都没有。

## 备注

- `Version`：**无**。
- **样本极少（2 处）**。
- 线段反相（`--|NOT|--`）在语料里是另一个元素形态，与 `Not` 盒不同；
  本条目只覆盖盒形态。
- 粘贴时 UId 必须重新编号。

## 编译验证

`not` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`CoolingCoupelleSWT2.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
