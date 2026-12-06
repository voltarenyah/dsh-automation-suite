---
instruction: (RET)
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

--(RET)-- — 返回。取自 `Moulex_Cycle.xml`（该指令在语料中的实测形态，UId 39）：

```xml
<Part Name="Return" UId="39" />
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="57">
  <NameCon UId="38" Name="eno" />
  <NameCon UId="39" Name="in" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | **是** | RLO 输入（**小写**），为 1 时从块返回 |

## 常见错误形态

- **元素名是 `Return`**，菜单写作 `--(RET)--`。
- **自闭合空元素**：`<Part Name="Return" UId="39" />`。
- FB 有输出参数时，`Return` 会跳过剩余的赋值——放在网络末尾之外要小心。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
