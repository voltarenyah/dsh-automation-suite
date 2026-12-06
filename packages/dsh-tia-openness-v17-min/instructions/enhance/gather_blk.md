---
instruction: GATHER_BLK
tiaVersion: V17
partVersion: "1.2"
verified: compiled
verifiedAt: 2026-12-07
verifiedIn: LGF_Demo
source: lab/2026-12-07-lgf-basic-instructions
---

## 最小 XML 片段

GATHER_BLK。操作员在 `LGF_Demo` 的 `FB_BasicInstructions_LAD` 中手写并编译通过：

```xml
<Part Name="GATHER_BLK" Version="1.2" UId="24" DisabledENO="true">
  <TemplateValue Name="dest_type" Type="Type">Byte</TemplateValue>
  <TemplateValue Name="src_type" Type="Type">Bool</TemplateValue>
  <TemplateValue Name="count_type" Type="Type">UInt</TemplateValue>
</Part>
```

引脚接线（同一 network 里与该 Part 相连的全部线）：

```xml
<Wire UId="25">
  <Powerrail />
  <NameCon UId="24" Name="en" />
</Wire>
<Wire UId="26">
  <IdentCon UId="21" />
  <NameCon UId="24" Name="IN" />
</Wire>
<Wire UId="27">
  <IdentCon UId="22" />
  <NameCon UId="24" Name="COUNT_OUT" />
</Wire>
<Wire UId="28">
  <NameCon UId="24" Name="OUT" />
  <IdentCon UId="23" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**） |
| `IN` | 输入 | **是** | Bool 数组（**大写**） |
| `COUNT_OUT` | 输入 | **是** | 元素个数（**大写**，**不是 `count`**） |
| `OUT` | 输出 | **是** | 位串数组（**大写**） |

## 常见错误形态

- **计数引脚叫 `COUNT_OUT`**，而 `SCATTER_BLK` 的叫 `count`。同族不同名。
- `count_type` 是 **`UInt`**，`SCATTER_BLK` 是 `USInt`。

## 备注

- 本条目由实测导出物生成：元素名、版本号、模板值与引脚名均来自真实编译通过的块，不是从帮助文档推断。
- 粘贴到别的块时 UId 必须整段重新编号。
