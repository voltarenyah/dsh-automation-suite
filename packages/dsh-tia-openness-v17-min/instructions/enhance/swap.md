---
instruction: SWAP
tiaVersion: V17
partVersion: none
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

SWAP。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="Swap" UId="23" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">Word</TemplateValue>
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
  <NameCon UId="23" Name="in" />
</Wire>
<Wire UId="26">
  <NameCon UId="23" Name="out" />
  <IdentCon UId="22" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `in` | 输入 | **是** | 待交换值（**小写**） |
| `out` | 输出 | **是** | 结果（**小写**） |

## 常见错误形态

- **元素名是 `Swap`**（首字母大写），菜单是 `SWAP`。
- 模板值名是 **`SrcType`**（大写 S），而 `SCATTER` 用的是小写 `src_type`。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
