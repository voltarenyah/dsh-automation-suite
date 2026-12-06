---
instruction: MOVE_BLK_VARIANT
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

MOVE_BLK_VARIANT。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="MOVE_BLK_VARIANT" Version="1.2" UId="27" />
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="28">
  <Powerrail />
  <NameCon UId="27" Name="en" />
</Wire>
<Wire UId="29">
  <IdentCon UId="21" />
  <NameCon UId="27" Name="SRC" />
</Wire>
<Wire UId="30">
  <IdentCon UId="22" />
  <NameCon UId="27" Name="COUNT" />
</Wire>
<Wire UId="31">
  <IdentCon UId="23" />
  <NameCon UId="27" Name="SRC_INDEX" />
</Wire>
<Wire UId="32">
  <IdentCon UId="24" />
  <NameCon UId="27" Name="DEST_INDEX" />
</Wire>
<Wire UId="33">
  <NameCon UId="27" Name="Ret_Val" />
  <IdentCon UId="25" />
</Wire>
<Wire UId="34">
  <NameCon UId="27" Name="DEST" />
  <IdentCon UId="26" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `src` | 输入 | **是** | 源 VARIANT |
| `count` | 输入 | **是** | 元素个数 |
| `dest` | 输出 | **是** | 目标 VARIANT |

## 常见错误形态

- **元素名与菜单同名**：`MOVE_BLK_VARIANT`，带 `Version="1.2"`。
- 与 `MOVE_BLK` 不同：这里**没有** `TemplateValue`，也没有 `Instance`，但**有版本号**。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
