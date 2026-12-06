---
instruction: (JMP)
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

--(JMP)-- — 条件跳转。取自 `POS_CMD_TOR_FEEDBACK_ANA.xml`（该指令在语料中的实测形态，UId 29）：

```xml
<Part Name="Jump" UId="29" />
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="37">
  <NameCon UId="28" Name="out" />
  <NameCon UId="29" Name="in" />
</Wire>
<Wire UId="38">
  <IdentCon UId="25" />
  <NameCon UId="29" Name="label" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | **是** | RLO 输入（**小写**），为 1 时跳转 |

## 常见错误形态

- **元素名是 `Jump`**，菜单写作 `--(JMP)--`。
- **自闭合空元素**：`<Part Name="Jump" UId="29" />`，没有 TemplateValue、没有 Instance。
- 跳转目标由同一网络里的 `LABEL` 决定；只有 `Jump` 不构成完整跳转。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
