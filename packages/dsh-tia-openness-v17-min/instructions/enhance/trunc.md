---
instruction: Trunc
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

截断取整。取自 `240_Bladder_and_Valves_Cav_A.xml`（语料 1 处）：

```xml
<Part Name="Trunc" UId="27" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
  <TemplateValue Name="DestType" Type="Type">DInt</TemplateValue>
</Part>
```

接线：

```xml
<Wire UId="31"><NameCon UId="26" Name="eno" /><NameCon UId="27" Name="en" /></Wire>
<Wire UId="33"><IdentCon UId="24" /><NameCon UId="27" Name="in" /></Wire>
<Wire UId="34"><NameCon UId="27" Name="out" /><IdentCon UId="25" /></Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 是 | 使能 |
| `in` | 输入 | 是 | 浮点源值 |
| `out` | 输出 | 是 | 整数结果 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | 是 | 语料只见 `Real` |
| `DestType` | 是 | 语料只见 `DInt` |

## 常见错误形态

- **把 `Trunc` 当四舍五入**：`Trunc` 是**截断**（向零取整），不是四舍五入。
  四舍五入是 `Round`，但本语料**没有 `Round` 样本**（见 `enhance/` 下无该文件）。
- **只写一个类型**：`SrcType` 与 `DestType` 都要。
- **给它加 `Version`**：语料 1 处没有。

## 备注

- `Version`：**无**。
- **样本极少（1 处）**，只覆盖 `Real → DInt`。用前对照目标工程。
- 与 `Convert` 的区别：`Trunc` 固定做浮点→整数的截断语义；
  `Convert` 是通用类型转换。
- 粘贴时 UId 必须重新编号。

## 编译验证

`trunc` 的元素形态（`Version` 与模板值/子元素）在 `PEI_SinoARP_SWT2`（TIA V17，1155 块）里
**导入并编译通过，`errorCount == 0`**（2026-12-06）。

验证方式：把该元素原样放进一条 TIA 自己的导出网络（复制整个源块、只改块名，
保留原 `Interface` 与接线），再导入并编译整台 PLC。所以它证明的是
"**这个元素形态可被 TIA 接受**"，不是"整段程序逻辑正确"。

来源块：`240_Bladder_and_Valves_Cav_A.xml`（网络语言 `LAD`）。

工程自带 10 条"报警实例缺多语言文本"的警告，与本次验证无关，因此判定只看
`errorCount`，不看警告数。
