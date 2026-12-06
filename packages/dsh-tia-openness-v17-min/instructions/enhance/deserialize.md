---
instruction: Deserialize
tiaVersion: V17
partVersion: "2.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

Deserialize。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="Deserialize" Version="2.2" UId="25">
  <TemplateValue Name="src_type" Type="Type">Variant</TemplateValue>
  <TemplateValue Name="dest_type" Type="Type">Variant</TemplateValue>
</Part>
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="26">
  <Powerrail />
  <NameCon UId="25" Name="en" />
</Wire>
<Wire UId="27">
  <IdentCon UId="21" />
  <NameCon UId="25" Name="SRC_ARRAY" />
</Wire>
<Wire UId="28">
  <IdentCon UId="22" />
  <NameCon UId="25" Name="POS" />
</Wire>
<Wire UId="29">
  <NameCon UId="25" Name="Ret_Val" />
  <IdentCon UId="23" />
</Wire>
<Wire UId="30">
  <NameCon UId="25" Name="DEST_VARIABLE" />
  <IdentCon UId="24" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能 |
| `in` | 输入 | **是** | 源 VARIANT |
| `out` | 输出 | **是** | 目标 VARIANT |

## 常见错误形态

- **版本是 `2.2`**，不是 1.x——整个 Move 组里版本最高的两条之一。
- 两个模板值 `src_type` / `dest_type` 都是 `Variant`。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
