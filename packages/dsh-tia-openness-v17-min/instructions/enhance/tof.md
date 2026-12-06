---
instruction: TOF
tiaVersion: V17
partVersion: "1.0 | 1.4"
verified: export-only
source: lab/2026-12-06-swt2-export
---

## 最小 XML 片段

断开延时定时器。与 `TON` 一样**两个版本并存**。

### Version 1.0（语料 7 处）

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

### Version 1.4（语料 1 处）

`TemplateValue` 六项，与 `TON` 1.4 同构
（`f_user_card` / `f_image_card` / `f_imageclassic_card` / `f_imageplus_card` / `time_type` / `codedbool_type`）。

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

## 必填引脚与默认值

| 引脚 | 方向 | 必填 | 说明 |
|---|---|---|---|
| `IN` | 输入 | 是 | 启动条件；**断开后**开始计时 |
| `PT` | 输入 | 是 | 延时长度 |
| `Q` | 输出 | 是 | 仍在延时窗口内为真 |
| `ET` | 输出 | 否 | 已计时间，不读接 `<OpenCon>` |

## 常见错误形态

- **把 `TOF` 当 `TON` 用**：语义相反。`TON` 是"接通后延时置位"，`TOF` 是"断开后延时复位"。
- **版本与模板值不配套**：同 `TON`，1.0 只给 `time_type`，1.4 给六项。
- **实例写成数组却漏了 `AccessModifier="Array"`**：语料里 `TOF` 的实例是 `S_IEC_Timer[1]` 形式，
  数组下标必须写进 `<Component>` 的 `Access` 子元素。
- **引脚小写**：`IN` / `PT` / `Q` / `ET` 大写。

## 备注

- `partVersion`：`1.0`（7 处）与 `1.4`（1 处）并存。
- 语料只有 8 处、6 个文件，样本面比 `TON` 窄；写新逻辑时优先照抄这些文件的接法。
- 粘贴时 UId 必须重新编号。
