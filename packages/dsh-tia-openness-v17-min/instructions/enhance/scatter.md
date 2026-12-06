---
instruction: SCATTER
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

SCATTER。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="SCATTER" Version="1.2" UId="23" DisabledENO="true">
  <TemplateValue Name="dest_type" Type="Type">Bool</TemplateValue>
  <TemplateValue Name="src_type" Type="Type">Word</TemplateValue>
</Part>
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="24">
  <Powerrail />
  <NameCon UId="23" Name="en" />
</Wire>
<Wire UId="25">
  <IdentCon UId="21" />
  <NameCon UId="23" Name="IN" />
</Wire>
<Wire UId="26">
  <NameCon UId="23" Name="OUT" />
  <IdentCon UId="22" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `IN` | 输入 | **是** | 位串（**大写**），类型由 `src_type` 决定 |
| `OUT` | 输出 | **是** | Bool 数组（**大写**） |

## 常见错误形态

- **元素名 `SCATTER` 与菜单同名**，带 `Version="1.2"`。
- **两个模板值方向容易搞反**：`src_type` 是位串类型（`Word`），`dest_type` 是 `Bool`。
- 引脚 `IN`/`OUT` **大写**。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
