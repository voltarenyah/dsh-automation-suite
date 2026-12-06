---
instruction: ROUND
tiaVersion: V17
partVersion: "none"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: LGF_Demo
source: lab/2026-12-06-lgf-gap-export
---

## 最小 XML 片段

四舍五入。取自 `LGF_Demo` 的 `FB_DSH_BasicInstructions_Gap`（操作员手写、编译通过）：

```xml
<Part Name="Round" UId="23" DisabledENO="true">
  <TemplateValue Name="SrcType" Type="Type">Real</TemplateValue>
  <TemplateValue Name="DestType" Type="Type">Int</TemplateValue>
</Part>
```

引脚接线：

```xml
<Wire UId="21">
  <NameCon UId="23" Name="en" />
  <IdentCon UId="20" />
</Wire>
<Wire UId="23">
  <IdentCon UId="21" />
  <NameCon UId="23" Name="in" />
</Wire>
<Wire UId="24">
  <NameCon UId="23" Name="out" />
  <IdentCon UId="22" />
</Wire>
```

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `en` | 输入 | 否 | 使能（**小写**）；不接线则等效常使能 |
| `in` | 输入 | **是** | 被舍入的值，类型由 `SrcType` 决定 |
| `out` | 输出 | **是** | 结果，类型由 `DestType` 决定 |
| `eno` | 输出 | 否 | 使能输出 |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `SrcType` | **是** | 输入类型，本样例 `Real` |
| `DestType` | **是** | 输出类型，本样例 `Int` |

## 常见错误形态

- **元素名大小写**：XML 里是 `Round`（首字母大写），不是 `ROUND`。帮助页与 TIA 菜单都显示
  `ROUND`，两者不同——这是最容易照抄出错的一条。
- **`SrcType`/`DestType` 与实参类型不符**：写到 `in` 的变量必须是 `SrcType`，写到 `out` 的
  必须是 `DestType`。
- **以为有 `en`/`eno` 就必须接**：可以不接；接了就要两条线都写全。
- **`DisabledENO="true"` 不是必需**：它表示不把 `eno` 引出；需要 `eno` 时去掉这个属性。

## 备注

- **不需要 `<Instance>`**：`ROUND` 是纯函数盒，没有背景数据。
- 本条目此前不存在（语料 0 样本），2026-12-06 由操作员在 `LGF_Demo` 手写并编译通过。
- `TRUNC`（截断）是同一族的另一条，已有单独条目；两者区别是"四舍五入"与"直接截尾"。
