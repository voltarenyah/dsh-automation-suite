---
instruction: ?=
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

?=。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="?=" UId="23">
  <TemplateValue Name="src_type" Type="Type">Variant</TemplateValue>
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
| `IN` | 输入 | **是** | 源 VARIANT（**大写**） |
| `OUT` | 输出 | **是** | 目标引用（**大写**） |

## 常见错误形态

- **元素名就是 `?=`**：这是唯一以符号命名的元素，在 XML 里不加引号也合法。
- **带模板值 `src_type`=Variant`**，这是它与 `MOVE_BLK` 的又一差别。
- 引脚 `IN`/`OUT` **大写**，而 `MOVE_BLK` 的 `in`/`out` 小写。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
