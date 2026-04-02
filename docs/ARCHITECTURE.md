# Apple Event 热力体验 — 架构与设计说明

本文描述本仓库的整体设计方案、模块划分、**渲染管线**与**数据如何流动**，并解释 FBO 离屏渲染、正交投影、双通道笔触纹理等在项目中的具体含义。实现上是对 Apple 活动页相关视觉与交互的复刻/移植（见页面内署名与 GitHub 链接）。

**更多文档**：[文档索引](./README.md) · [从零实现路径](./BUILD-FROM-ZERO.md) · [开发者速览](./DEVELOPER-GUIDE.md) · [着色器与 Uniform 速查](./SHADER-REFERENCE.md)。

---

## 1. 项目概述

用户在固定大小的方形区域内移动指针：移动越快、越持续，「热度」越高；GPU 将热度与方向写入一张**离屏纹理**，最终片元着色器把**视频 / Logo 底图**与这张「绘制图」结合，输出**多段渐变热力色**。

特点概括：

- **两阶段 GPU 工作流**：先 **Draw Pass**（累积笔触），再 **Heat Pass**（合成与上色）。
- **DOM 指针 + WebGL 合成**：指针事件绑在包裹 Canvas 的 `div` 上，与画布像素对齐，便于归一化坐标。
- **可调参数**：Leva 面板分为「Hover Heat」（笔触/FBO）与「Heat Map」（最终渐变与 UV）；支持键盘 **L**（显隐面板）、**R**（随机渐变色）。

---

## 2. 技术栈

| 层级 | 技术 |
|------|------|
| 框架 | Next.js 15（App Router）、React 19 |
| 3D | Three.js、`@react-three/fiber`（R3F）、`@react-three/drei`（`useFBO`） |
| 调试 UI | Leva（`levaStore` 用于编程改值） |
| 样式 | Tailwind CSS 4 |
| 着色器 | `.vert` / `.frag` 经 `raw-loader`（Webpack）或 Turbopack 规则导入为字符串 |

着色器加载配置见根目录 `next.config.ts`。

---

## 3. 目录与入口

```
app/
  page.tsx          # 挂载 HeatmapScene
  layout.tsx
components/
  HeatmapScene.tsx  # 页面壳：Canvas、Leva、SSR、键盘、InfoPanel
  Scene.tsx         # R3F 子树：指针逻辑、子组件编排
  DrawRenderer.tsx  # 离屏 FBO ping-pong，输出笔触纹理
  HeatMesh.tsx      # 全屏平面 + heat 着色器 + 视频/Logo
  InfoPanel.tsx     # 左上角文案与按钮
shaders/
  draw.vert / draw.frag   # 笔触累积
  heat.vert / heat.frag   # 热力合成与渐变
public/               # logo 图、large_2x.mp4 等静态资源
```

**入口数据流**：`app/page.tsx` → `HeatmapScene` → `<Canvas><Scene /></Canvas>`。

---

## 4. 逻辑架构（分层）

```mermaid
flowchart TB
  subgraph page [HeatmapScene 页面层]
    SSR[isClient / SSR 占位]
    Leva[Leva 面板]
    Keys[键盘 L / R]
    Info[InfoPanel]
    Div[containerRef div 390x390]
    CV[Canvas orthographic]
  end
  subgraph r3f [R3F Scene 层]
    SC[Scene]
    DR[DrawRenderer]
    HM[HeatMesh]
  end
  Div -->|pointermove / leave| SC
  SC --> DR
  SC --> HM
  DR -->|onTextureUpdate Texture| SC
  SC -->|drawTexture| HM
  CV --> SC
```

- **HeatmapScene**：不直接操作 `DrawRenderer` / `HeatMesh` 的 props；只提供 `containerRef` 和 Canvas。
- **Scene**：唯一编排者：把指针与热度变成 `DrawRenderer` 的参数，并把 FBO 产出的 `Texture` 传给 `HeatMesh`。
- **DrawRenderer**：无 DOM 输出（`return null`），仅在 `useFrame` 里写 FBO。
- **HeatMesh**：可见的 `<mesh>` + `ShaderMaterial`，并内部加载视频与 Logo 纹理。

---

## 5. 渲染管线总览

### 5.1 两趟绘制（每帧）

1. **Draw Pass（离屏）**  
   - 绑定 **RenderTarget（FBO）**，清空，用正交相机渲染**一个全屏平面**。  
   - 片元着色器读取**上一帧**的同尺寸纹理，按笔刷位置/方向/强度做混合与衰减，写入**当前 FBO**。  
   - 交换「当前 / 上一」FBO，进入下一帧。  
   - 将**本帧写入完成**的那张纹理通过回调交给 React 状态（供下一阶段采样）。

2. **Heat Pass（默认帧缓冲）**  
   - R3F 正常渲染场景：`HeatMesh` 平面占据视口。  
   - `heat.frag` 采样：`drawMap`（上一步纹理）、`textureMap`（视频或 Logo 占位）、`maskMap`（Logo 遮罩），输出最终颜色到屏幕。

### 5.2 为何需要 FBO（Framebuffer Object）

- **FBO** 把「渲染结果」写到**纹理**或 renderbuffer，而不是直接显示到屏幕。  
- 本项目用 FBO 存**可循环反馈**的数据：当前帧输出依赖上一帧同一纹理 → 形成**时间上的累积与淡出**（笔触轨迹、热度残留）。  
- 若直接在屏幕缓冲上读回上一帧同一像素，会受限于 API 与同步问题；**离屏纹理 + ping-pong** 是经典做法。

### 5.3 Ping-Pong 双缓冲

维护两个同规格 FBO（记为 A、B）：

- 每帧：**读** `previous` 的 color attachment，**写** `current`。  
- 帧末：**交换** `current` 与 `previous` 的语义（指针或引用交换）。  
- 这样本帧写入不会覆盖本帧采样源，避免「读写竞争」。

实现要点见 `DrawRenderer.tsx`（`useFBO`、`gl.setRenderTarget`、`onTextureUpdate`）。

---

## 6. 数据流与数据格式

### 6.1 指针 → Scene 状态（CPU / React）

| 数据 | 类型 / 范围 | 含义 | 消费者 |
|------|-------------|------|--------|
| `mouse` | `[number, number]`，约 `[-1,1]`（Y 翻转） | 指针在裁剪空间风格的坐标 | 换算为 `drawPosition` |
| `drawPosition` | `[0,1]×[0,1]` | 笔刷中心 UV | `DrawRenderer` → `uPosition` |
| `direction` | `[dx, dy, 0, 100]` | 归一化平面上的位移 × 乘子 | `DrawRenderer` → `uDirection` |
| `heatAmount` / `heatRef` | `number`，累积上限约 `1.3`，衰减至 ~0 | 指针「在动」时上升，静止时衰减 | `DrawRenderer` → `uDraw` |
| `drawTexture` | `THREE.Texture \| null` | FBO 颜色纹理（每帧更新） | `HeatMesh` → `drawMap` |

**「是否在移动」**：`pointermove` 后 50ms 内视为移动，用于累积热度；离开容器则重置 `direction` 等。

### 6.2 Draw Pass 纹理格式（GPU，`draw.frag`）

FBO 使用 **RGBA、半浮点**（`HalfFloatType`）、线性颜色空间、mipmap 等，配置见 `DrawRenderer` 内 `fboParams`。

片元输出 `vec4(color.rgb, 1.0)`，其中 **RGB 被赋予不同语义**（与 `heat.frag` 配套）：

| 通道 | 角色（简述） |
|------|----------------|
| **R / G** | 由指针方向驱动的偏移量相关量，经 `clamp(-1,1)`；用于下一帧对历史纹理采样时 **UV 扰动**，并把「流动感」传给后续阶段 |
| **B** | **热度/强度**：在笔刷核心里叠加 `uDraw`，外围随距离衰减 |

上一帧颜色会先乘 `uFadeDamping` 做整体衰减，再叠新笔触。

### 6.3 Heat Pass 如何消费 `drawMap`（`heat.frag`）

- 使用基于裁剪位置推导的 `duv` 采样 `drawMap`，得到 `draw.rgb`。  
- **`draw.b`（`heatDraw`）**：与 `maskMap`、视频亮度等相乘后，进入 `gradient(map + heatDraw)`，驱动热力配色。  
- **`draw.rg`**：缩放后作为 `offset2`，偏移视频采样 UV，形成随笔触变化的折射/拖尾感。  
- `textureMap`：优先为 **VideoTexture**（`/large_2x.mp4`），未就绪时回退为 Logo 纹理。  
- `maskMap`：Logo 图；绿色通道等用于限制绘制区域、边缘等（见着色器内 `mask` / `logo`）。

### 6.4 正交相机与视口

- **Canvas** 使用正交相机；**Scene** 内根据 `useThree().size` 更新 `OrthographicCamera` 的 left/right/top/bottom，使平面与视口宽高比一致。  
- 正交投影无透视缩短，适合 **UI 式**、**与 DOM 方块对齐** 的热力平面。

---

## 7. 重要概念速查

| 概念 | 在本项目中的作用 |
|------|------------------|
| **离屏渲染** | Draw Pass 写入 FBO 纹理，不直接显示 |
| **FBO / RenderTarget** | `useFBO` 创建的渲染目标，带 color attachment（纹理） |
| **Ping-pong** | 双 FBO 交替作为「读上一帧 / 写当前帧」 |
| **ShaderMaterial** | `draw` 与 `heat` 两套材质，uniform 由 React 同步 |
| **VideoTexture** | 每帧从 `<video>` 更新 GPU 纹理，作 `textureMap` |
| **Leva** | 调试参数；`Heat Map.*` 路径与 `levaStore.setValueAtPath` 随机配色一致 |
| **R3F `useFrame`** | 每帧钩子：Draw 里驱动 FBO，`Scene` 里更新热度与 direction，`HeatMesh` 里更新随机 uniform 等 |
| **SSR** | `HeatmapScene` 用 `isClient` 避免服务端挂载 WebGL |

---

## 8. 调试与交互

- **L**：切换 Leva 显示（与 InfoPanel「toggle controls」一致）。  
- **R**：随机化 `color2`–`color7`（保留 `color1` 黑），通过 `levaStore` 写入。  
- Leva 分组：  
  - **Hover Heat**：`sizeDamping`、`fadeDamping`、`heatSensitivity`、`heatDecay`、`radiusSize` → 笔触与热度时间行为。  
  - **Heat Map**：渐变关键点、`blend` / `fade` / `maxBlend`、`power`、UV `scale` / `offset`、`opacity` 等 → 最终外观。

---

## 9. 依赖与构建说明

- 使用 **pnpm**（见 `package.json` 的 `packageManager`）。  
- 开发：`pnpm dev`（Turbopack）；生产构建沿用 `next.config` 中 Webpack 的 `raw-loader` 规则处理着色器。  
- 若仅使用 Turbopack，需确保 `turbopack.rules` 已对 `*.vert`/`*.frag` 等到齐（与仓库配置一致）。

---

## 10. 延伸阅读（代码内文档）

各组件源码顶部有 **「模块总览」** 注释（与本文互补）：`HeatmapScene.tsx`、`Scene.tsx`、`DrawRenderer.tsx`、`HeatMesh.tsx`、`InfoPanel.tsx`。着色器细节以 `shaders/*.frag` 为准，本文对通道语义做了与实现一致的概括。

---

*文档与当前仓库实现同步撰写；若你改动 uniform 或 FBO 尺寸，请同步更新本节与组件注释。*
