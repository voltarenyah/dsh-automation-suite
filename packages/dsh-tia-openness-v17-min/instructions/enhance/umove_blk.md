---
instruction: UMOVE_BLK
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

UMOVE_BLK。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="MoveBlockU" UId="24" DisabledENO="true" />
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="25">
  <Powerrail />
  <NameCon UId="24" Name="en" />
</Wire>
<Wire UId="26">
  <IdentCon UId="21" />
  <NameCon UId="24" Name="in" />
</Wire>
<Wire UId="27">
  <IdentCon UId="22" />
  <NameCon UId="24" Name="count" />
</Wire>
<Wire UId="28">
  <NameCon UId="24" Name="out" />
  <IdentCon UId="23" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `in` | 输入 | **是** | 源起始元素 |
| `count` | 输入 | **是** | 元素个数 |
| `out` | 输出 | **是** | 目标起始元素 |

## 常见错误形态

- **元素名是 `MoveBlockU`**：菜单的 `U` 前缀在元素名里变成了**后缀**。
- 与 `MOVE_BLK` 的差别只在"不可被中断"，XML 形态完全同构。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
