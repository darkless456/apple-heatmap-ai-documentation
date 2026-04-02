# 着色器与 Uniform 速查

本文与 [ARCHITECTURE.md](./ARCHITECTURE.md) 互补：偏 **符号级**、**类型与含义**，便于对照 `shaders/*.frag` 与 `ShaderMaterial` 调试。

---

## 1. 两套着色器各自解决什么问题

| 着色器 | 顶点 | 片元 | 输出写到哪里 |
|--------|------|------|----------------|
| **draw** | `draw.vert` | `draw.frag` | **FBO** 纹理（笔触累积） |
| **heat** | `heat.vert` | `heat.frag` | **默认帧缓冲**（屏幕） |

---

## 2. `draw` 阶段

### 2.1 顶点着色器 `draw.vert`

- 标准 Three.js 变换：`projectionMatrix * modelViewMatrix * position`。  
- 输出 `vUv` 供片元使用。

### 2.2 片元着色器 `draw.frag` — Uniform 一览

| Uniform | 类型 | 来源（TS） | 含义 |
|---------|------|------------|------|
| `uDraw` | `float` | `Scene` → `drawAmount` | 当前帧笔触强度（热度） |
| `uRadius` | `vec3` | `[-8, 0.9, radiusSize]` | 笔刷形状：`smoothstep` 边界与第三项像素尺度相关半径 |
| `uResolution` | `vec3` | `[canvasWidth, canvasHeight, 1]` | 宽高比校正（`pos.y`、`uv.y` 除以 aspect） |
| `uPosition` | `vec2` | `drawPosition` [0,1] | 笔刷中心 UV |
| `uDirection` | `vec4` | `[dx, dy, 0, 100]` | `xyz * w` 得方向，驱动采样偏移 |
| `uSizeDamping` | `float` | Leva「Hover Heat」 | 传入 shader（与笔刷核/偏移一起参与计算） |
| `uFadeDamping` | `float` | Leva「Hover Heat」 | 整图历史颜色衰减乘子 |
| `uTexture` | `sampler2D` | 上一帧 FBO | Ping-pong 的 **previous** 纹理 |

### 2.3 `draw.frag` 输出 RGB 语义（与 `heat.frag` 约定）

片元写入 `gl_FragColor = vec4(color.rgb, 1.0)`：

| 通道 | 作用 |
|------|------|
| **R / G** | 由方向与距离混合得到偏移相关量，`clamp` 到 `[-1, 1]`；下一帧对 `uTexture` 采样时使用 `uv + offset * 0.01`，形成流动与拖尾 |
| **B** | 热度：`color.b += uDraw * (1.0 - dist)`，在笔刷核内累加 |

`heat.frag` 中对应：`texture2D(drawMap, duv).rgb`，用 **B** 作 `heatDraw`，**RG** 作视频 UV 的 `offset2`。

---

## 3. `heat` 阶段

### 3.1 顶点着色器 `heat.vert`

- 输出 `vUv`、`vClipPosition`（裁剪空间位置），片元用 `vClipPosition.xy / w` 推导 **屏幕相关 UV（`duv`）** 采样 `drawMap`，与平面 `vUv` 采样视频/mask 形成区分。

### 3.2 片元着色器 `heat.frag` — Uniform 一览

**纹理**

| Uniform | 类型 | 来源 | 含义 |
|---------|------|------|------|
| `drawMap` | `sampler2D` | FBO 输出纹理 | 笔触累积（RG 偏移，B 热度） |
| `textureMap` | `sampler2D` | `VideoTexture` 或 Logo | 主底图；`textureLod(..., 0.0)` 采样 |
| `maskMap` | `sampler2D` | Logo 图 | 绿色通道等参与 `mask`，蓝色参与 `logo` 边缘 |

**标量与向量（Leva / 代码）**

| Uniform | 类型 | 典型来源 | 含义 |
|---------|------|----------|------|
| `opacity` | `float` | Leva | 与 `amount` 相乘得 `v`，控制底图 `map` 混合 |
| `amount` | `float` | 每帧写 `1.0`（`HeatMesh` `useFrame`） | 整体效果强度 |
| `scale` | `vec2` | Leva `scaleX/Y` | UV 缩放 |
| `offset` | `vec2` | Leva `offsetX/Y` | UV 偏移（mask 与主 UV 都会加） |
| `power` | `float` | Leva | 对 `video.r` 的 `pow`，调对比 |
| `color1`…`color7` | `vec3` | Leva hex → 0–1 RGB | 七段渐变端点 |
| `blend` | `vec4` | Leva `blend1`–`blend4` | 各段 `smoothstep` 中心位置 |
| `fade` | `vec4` | Leva `fade1`–`fade4` | 各段过渡宽度 |
| `maxBlend` | `vec4` | Leva `maxBlend1`–`maxBlend4` | 额外两段混合控制（`gradient` 内 `p5/p6` 与 `f5/f6`） |
| `heat` | `vec4` | 常量 `[0,0,0,1.02]` | 传入 shader；当前片元主线逻辑未使用其分量时可视为预留 |
| `blendVideo` | `float` | 常量 `1.0` | **当前 `heat.frag` 正文未读取**（与 Apple 原版对齐的遗留 uniform） |
| `rnd` | `float` | 每帧 `Math.random()` | **当前 `heat.frag` 正文未读取** |
| `stretch` | `vec4` | 常量 `[1,1,0,0]` | **当前 `heat.frag` 正文未读取** |

> 未使用的 uniform 仍会被 Three.js 上传；若要精简需在片元中删除声明并同步 TS。

### 3.3 `heat.frag` 主线（阅读代码时的锚点）

1. 由 `vClipPosition` 得 `duv`，采样 **`drawMap`** → `draw`。  
2. `heatDraw = draw.b`，再乘 `mask`、视频亮度因子 `h` 等。  
3. `video` 采样用 `wuv + offset2`，`offset2 = draw.rg * 0.01`。  
4. `map` 主要来自 `video.r`，经 `power`、竖直 `smoothstep`、`v` 混合。  
5. `finalColor = gradient(map + heatDraw)`，再饱和度、径向 `fade2`、`amount` 混合到黑色。

细节以仓库内 `shaders/heat.frag` 为准。

---

## 4. Leva 分组与代码中的字符串

| Leva 分组名 | 定义位置 | 主要影响 |
|-------------|----------|----------|
| `Hover Heat` | `Scene.tsx` | `sizeDamping`, `fadeDamping`, `heatSensitivity`, `heatDecay`, `radiusSize` |
| `Heat Map` | `HeatMesh.tsx` | 渐变、UV、`opacity`、`power` 等 |

`HeatmapScene` 随机色使用路径：`Heat Map.color2` … `Heat Map.color7`（**区分大小写与空格**）。

---

## 5. GPU 纹理格式（与本项目相关）

| 资源 | 格式 / 设置 | 说明 |
|------|-------------|------|
| FBO（Draw） | `HalfFloatType` + `RGBAFormat` + `LinearSRGBColorSpace` + mipmap | 高精度累积与过滤 |
| 视频纹理 | `RGBFormat`（Three 版本相关）+ `LinearFilter` + `RepeatWrapping` | `VideoTexture` 每帧更新 |
| Logo 遮罩 | `TextureLoader` + `RepeatWrapping` | `maskMap` / 回退 `textureMap` |

---

## 6. 与 Apple 原版的关系（技术向）

实现意图是 **行为与视觉对齐 Apple 活动页 WebGL**（指针归一化、正交相机、ping-pong、uniform 命名与部分常量）。具体数值以本仓库 Leva 默认值与着色器为准；升级 Three.js 时注意 `RGBFormat` 等 API 变更。

---

*若你修改 uniform 名称或增减字段，请同步更新本文档与 `docs/ARCHITECTURE.md` 中的数据流描述。*
