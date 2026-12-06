---
instruction: (N)
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

--(N)-- — 负边沿置位。取自 `CoolingCoupelleSWT2.xml`（该指令在语料中的实测形态，UId 30）：

```xml
<Part Name="NBox" UId="30" />
```

引脚接线（同一网络里与该 Part 相连的全部线，原样复制）：

```xml
<Wire UId="40">
  <NameCon UId="29" Name="out" />
  <NameCon UId="30" Name="in" />
</Wire>
<Wire UId="41">
  <IdentCon UId="24" />
  <NameCon UId="30" Name="bit" />
</Wire>
<Wire UId="42">
  <NameCon UId="30" Name="out" />
  <NameCon UId="31" Name="in" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `in` | 输入 | **是** | RLO 输入（**小写**） |
| `bit` | 输入 | **是** | 边沿记忆位（**小写**） |
| `out` | 输出 | **是** | 输出（**小写**） |

| 类型/模板参数 | 必填 | 说明 |
|---|---|---|
| `Card` | 否 | 输入路数（基数）；单路时不出现 |

## 常见错误形态

- **元素名是 `NBox`**，菜单写作 `--(N)--`；而 `F_TRIG`/`N_TRIG` 是另外两条指令，不可互换。
- **不要与 `NContact` 混淆**：`NContact`（`--|N|--`）是负边沿触点，`NBox`（`--(N)--`）是负边沿置位盒，图形相似、语义不同。
- `bit` 引脚必须有，它是边沿检测的记忆位；漏接会在导入时就报错（引脚名会出现在错误里）。

## 备注

- **不需要 `<Instance>`**：纯函数盒，没有背景数据。
- 粘贴到别的块时 UId 必须整段重新编号；本页的 UId 只对应上面那个来源网络。
