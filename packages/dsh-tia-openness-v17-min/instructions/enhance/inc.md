---
instruction: INC
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

INC — 自增。取自 `PLS_Cup_Lower_Raise.xml`（该指令在语料中的实测形态，UId 37）：

```xml
<Part Name="Inc" UId="37" DisabledENO="true">
  <TemplateValue Name="DestType" Type="Type">SInt</TemplateValue>
</Part>
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="63">
  <NameCon UId="36" Name="out" />
  <NameCon UId="37" Name="en" />
</Wire>
<Wire UId="64">
  <IdentCon UId="22" />
  <NameCon UId="37" Name="operand" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `operand` | 输入 | **是** | 被自增的变量（**小写**），**就地修改** |
| `eno` | 输出 | 否 | 使能输出 |

| 类型/模板参数 | 必填 | 说明 |
|---|---|---|
| `DestType` | **是** | 样例为 `SInt`；只有 `DestType`，没有 `SrcType` |

## 常见错误形态

- **没有 `out` 引脚**：`Inc` 修改 `operand` 本身，不是"输入→输出"的盒子。
- 只有 `DestType` 一个类型参数（`DEC` 同形）；`Expt`/`Scale_X` 则同时有 `SrcType` 和 `DestType`。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
