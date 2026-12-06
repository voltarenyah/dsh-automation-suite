---
instruction: TOF
tiaVersion: V17
partVersion: "1.0"
verified: compiled
verifiedAt: 2026-12-06
verifiedIn: PEI_SinoARP_SWT2
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

断开延时定时器。**用 `Version="1.0"`**——标准 LAD 网络里的唯一形态，已编译验证。

取自 `051_SingleServoControl.xml`。注意实例是**数组元素**（`AccessModifier="Array"`）：

```xml
<Part Name="TOF" Version="1.0" UId="37">
  <Instance Scope="LocalVariable" UId="38">
    <Component Name="S_IEC_Timer" AccessModifier="Array">
      <Access Scope="LiteralConstant">
        <Constant>
          <ConstantType>DInt</ConstantType>
          <ConstantValue>1</ConstantValue>
        </Constant>
      </Access>
    </Component>
  </Instance>
  <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>
</Part>
```

### 关于 `Version="1.4"`：不要用它

与 `TON` 同一个结论：语料里 1.4 的 1 处**在 `F_LAD` 故障安全网络里**，`f_*_card`
是故障安全定时器的模板值。放进普通 LAD 块会报：

```
Cannot find an instruction with name 'TOF' and version '1.4' at the object with UID '24'.
```

（实测报错原文。）

### 引脚接线

```xml
<Wire UId="55">
  <NameCon UId="36" Name="out" />
  <NameCon UId="37" Name="IN" />
</Wire>
<Wire UId="56">
  <IdentCon UId="27" />
  <NameCon UId="37" Name="PT" />
</Wire>
<Wire UId="57">
  <NameCon UId="37" Name="Q" />
  <NameCon UId="39" Name="in" />
</Wire>
<Wire UId="58">
  <NameCon UId="37" Name="ET" />
  <OpenCon UId="40" />
</Wire>
```

**引脚挂在 `Part` 的 UId（37）上，不是 `<Instance>` 的 UId（38）。**

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 启动条件；**断开后**开始计时 |
| `PT` | 输入 | 是 | 延时长度 |
| `Q` | 输出 | 是 | 仍在延时窗口内为真 |
| `ET` | 输出 | 否 | 已计时间，不读接 `<OpenCon>` |

| 模板值 | 必填 | 说明 |
|---|---|---|
| `time_type` | 是 | `Time` |

## 常见错误形态

- **写 `Version="1.4"`**：普通 LAD 块里报 `Cannot find an instruction with name 'TOF' and version '1.4'`。
- **给 1.0 加 `f_*_card` / `codedbool_type`**：那是故障安全定时器的模板值。
- **把 `TOF` 当 `TON` 用**：语义相反。`TON` 是"接通后延时置位"，`TOF` 是"断开后延时复位"。
- **引脚接在实例 UId 上**：报 `The part with UId '…' does not exist`。
- **实例写成数组却漏了 `AccessModifier="Array"`**：数组下标必须写进 `<Component>` 的
  `Access` 子元素。
- **引脚小写**：`IN` / `PT` / `Q` / `ET` 大写。

## 备注

- 编译验证：`TOF Version="1.0"` + `time_type=Time` 在 `PEI_SinoARP_SWT2` 上导入并编译，
  **0 错误**。
- 语料只有 8 处、6 个文件，样本面比 `TON` 窄；写新逻辑时优先照抄这些文件的接法。
- 粘贴时 UId 必须重新编号。
