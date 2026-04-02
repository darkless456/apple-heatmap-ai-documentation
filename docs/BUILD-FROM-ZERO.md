# 从零实现本项目的推荐路径

本文面向：**不拷贝本仓库、希望从零搭出同等能力**时的**分阶段路线**。每一阶段都有**可交付结果**与**验收方式**，便于你独立实现时自检。  
**已有仓库只想读懂**：请优先 [DEVELOPER-GUIDE.md](./DEVELOPER-GUIDE.md) 与 [ARCHITECTURE.md](./ARCHITECTURE.md)。

---

## 0. 路径设计原则（为何按这个顺序）

1. **先屏幕、后离屏**：先让 R3F + 正交相机 + 一片几何体稳定出图，再引入 FBO，避免同时调试 React、WebGL 与 RenderTarget。  
2. **先单色、后纹理**：先片元输出固定颜色，再采样一张 2D 纹理，再采样「上一帧自己」。  
3. **先单缓冲、后 ping-pong**：先用一个 FBO 验证 `setRenderTarget` / `clear` / `render`，再换成双缓冲交换，避免读写同一纹理的坑。  
4. **先 CPU 指针、后 GPU 合成**：指针归一化在 DOM 上完成并可视化（如 `console.log` 或 HUD），再接入 `uniform`。  
5. **先 draw 语义、后 heat 语义**：`draw.frag` 里把 **B=热度、RG=偏移** 定死并与 `heat.frag` 对齐，再做多段渐变与视频。  
6. **效果稳定后再加工程化**：Leva、SSR 延迟挂载 Canvas、键盘快捷键、文档，都放在管线跑通之后。

若你**更习惯先学理论**，可在阶段 2 前穿插阅读 [ARCHITECTURE.md](./ARCHITECTURE.md) 第 5–6 节（渲染管线与数据格式）。

---

## 1. 前置条件（建议具备什么）

### 1.1 知识与技能

| 领域 | 最低限度 | 做到本项目更舒适 |
|------|-----------|------------------|
| React | 函数组件、`useState`/`useEffect`/`useRef`/`useMemo` | 理解 R3F 何时触发重渲染与 ref 用途 |
| TypeScript | 基本类型、导入 | 为 uniform 与事件写清类型 |
| Web / 浏览器 | 无 | 理解 `pointer` 事件、`getBoundingClientRect`、视频自动播放限制 |
| Three.js | 可零基础跟阶段学 | `Scene`、`Camera`、`Mesh`、`ShaderMaterial`、`Texture` |
| GLSL | 可零基础跟阶段学 | `varying`、`uniform`、`texture2D`/`texture`、`smoothstep`、`mix` |

### 1.2 工具与环境

- Node.js LTS、**pnpm**（或 npm/yarn，与团队一致即可）。  
- 能运行 **Next.js App Router** 项目（`create-next-app`）。  
- 浏览器 **Chrome / Edge** 优先（WebGL 调试工具成熟）。

---

## 2. 总览：阶段路线图

| 阶段 | 名称 | 核心目标 |
|------|------|-----------|
| A | 工程脚手架 | Next + TS + Tailwind（可选）+ 着色器 raw 导入 |
| B | 最小 3D 视口 | R3F `Canvas`、正交相机、全屏平面、验证宽高比 |
| C | 第一段片元着色器 | `ShaderMaterial` + 简单 `frag`（颜色或 UV 渐变） |
| D | 离屏渲染入门 | 单个 FBO、`gl.setRenderTarget`、把 FBO 纹理显示到屏幕 |
| E | Ping-pong 笔触 | 双 FBO、`draw.vert`/`draw.frag`、衰减 + 笔刷叠加 |
| F | 指针与热度（CPU） | DOM 归一化、`useFrame` 热度累积/衰减、接入 `uniform` |
| G | 热力合成（heat） | `heat.vert`/`heat.frag`、采样 `drawMap`、多段 `gradient` |
| H | 资源与遮罩 | Logo 纹理、`maskMap`；`VideoTexture` 与回退逻辑 |
| I | 产品与调试 | Leva、SSR、`InfoPanel`、快捷键、与本文档索引对齐 |

下面按阶段展开：**做什么 → 推荐文件结构 → 如何验收 → 常见错误**。

---

## 阶段 A — 工程脚手架

### 目标

能 `import` `.vert`/`.frag` 为字符串，并在页面里挂载一个占位组件。

### 建议步骤

1. `create-next-app`（TypeScript、App Router、Tailwind 按个人喜好）。  
2. 配置 **raw-loader** 或 Turbopack 规则，使 `*.vert`/`*.frag` 变为 `string`（见本仓库 `next.config.ts`）。  
3. 添加 `types/shaders.d.ts` 声明模块（见本仓库 `types/shaders.d.ts`）。  
4. 安装：`three`、`@react-three/fiber`、`@react-three/drei`、`leva`（Leva 可阶段 I 再装）。

### 验收

- 任意页面 `console.log` 一段导入的 shader 字符串，长度 > 0，无构建错误。

### 常见错误

- 仅配 Webpack 未配 Turbopack（或反之），导致 `pnpm dev` 与 `pnpm build` 行为不一致。

---

## 阶段 B — 最小 3D 视口

### 目标

黑色背景上有一块**稳定铺满视口**的平面（或清晰可辨的矩形），使用**正交相机**。

### 建议步骤

1. 新建页面组件，内层 `<Canvas orthographic camera={{ ... }}>`（初始可用简单 `left/right/top/bottom`）。  
2. 内放 `<mesh><planeGeometry /><meshBasicMaterial color="..." /></mesh>`，先不用自定义 shader。  
3. 用 **与成品类似的外层 div 固定尺寸**（例如 390×390），体会 DOM 与 WebGL 视口对齐方式。

### 验收

- 调整窗口大小或 div 尺寸时，平面行为符合预期（后续阶段 B2 再像本仓库 `Scene` 一样用 `OrthographicCamera` 按 `size` 更新视锥）。

### 进阶（对齐本仓库）

- 在 R3F 内用 `useThree` 取 `size`，每帧或 `useEffect` 更新 `OrthographicCamera` 的 `left/right/top/bottom`（参见 `Scene.tsx`）。

### 常见错误

- 使用透视相机导致 UV/热力与 DOM 方块不对齐，调试困难。

---

## 阶段 C — 第一段自定义片元着色器

### 目标

用 `ShaderMaterial` 替代 `meshBasicMaterial`，片元能输出**依赖 `vUv` 的颜色**（例如渐变），确认 `vertexShader` / `fragmentShader` 管线无误。

### 建议步骤

1. 写最简 `pass.vert`：`gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);` `vUv = uv;`  
2. 写 `pass.frag`：`gl_FragColor = vec4(vUv, 0.0, 1.0);` 或渐变。  
3. 在 React 里 `new ShaderMaterial({ uniforms: {}, vertexShader, fragmentShader })`，用 `<primitive object={material} attach="material" />` 或等价方式挂上 mesh。

### 验收

- 拖动/缩放窗口时，UV 图案与几何体一致，无报错、无全黑。

### 常见错误

- Three 版本差异：`gl_FragColor` vs `out vec4 fragColor`（本仓库为较传统写法，需与 Three 模板一致）。

---

## 阶段 D — 离屏渲染入门（单 FBO）

### 目标

理解：**渲染目标可以不是屏幕**。第一次把场景画进纹理，再把纹理贴到**屏幕上的平面**。

### 建议步骤

1. 使用 `WebGLRenderTarget` 或 `@react-three/drei` 的 `useFBO(width, height)`。  
2. 在 `useFrame` 中：`getRenderTarget` → `setRenderTarget(fbo)` → `clear` → `render(smallScene, orthoCamera)` → `setRenderTarget(null)`。  
3. `smallScene` 里仍是一个全屏四边形，材质可以是阶段 C 的 shader 或简单材质。  
4. 主场景里的「屏幕平面」使用 `fbo.texture` 的 `MeshBasicMaterial` 或采样该纹理的 shader。

### 验收

- 离屏内容变化时，屏幕上显示的纹理同步变化；无「全黑」或「未定义纹理」。

### 常见错误

- 忘记 `gl.setRenderTarget(null)`，后续 UI 或场景全画进 FBO。  
- FBO 尺寸为 0 或未 `setSize` 随画布更新。

---

## 阶段 E — Ping-pong 与 draw 语义

### 目标

实现 **双 FBO**：每帧读 **previous**、写 **current**，帧末交换；片元逻辑与本仓库 **draw.frag** 对齐思想即可（不必第一版就像素级一致）。

### 建议步骤

1. 定义两个 `useFBO(size, size, options)`，`size` 先用 **256**。  
2. `useFrame` 开始：`material.uniforms.uTexture.value = previous.texture`。  
3. 渲染到 `current`，结束后交换 `current`/`previous` 引用（对象可变引用交换，见 `DrawRenderer.tsx`）。  
4. 实现 **衰减**：上一帧颜色乘 `uFadeDamping`（如 0.98）。  
5. 实现 **笔刷**：在 `uPosition` 附近按距离加权叠加 `uDraw` 到 **蓝色通道**（或你约定的热度通道）；**RG** 写入与方向相关的偏移（见 [SHADER-REFERENCE.md](./SHADER-REFERENCE.md) 第 2.3 节）。  
6. 将 **本帧写入完成的纹理** 暴露给父组件（回调 `onTextureUpdate` 或 state），供下一阶段采样。

### 验收

- 鼠标静止时笔触逐渐淡出；移动时 B 通道累积；RG 导致下一帧采样偏移（可见「流动」）。  
- 无闪烁、无整屏噪点（若有时，优先查是否读写同一 FBO）。

### 常见错误

- **未 ping-pong**：同一纹理既采样又写入，结果未定义。  
- `uResolution` 与 `uPosition` 的 aspect 处理与 `draw.frag` 不一致，笔刷成椭圆或错位。

---

## 阶段 F — 指针与热度（CPU 侧）

### 目标

在 **包裹 Canvas 的 div** 上监听 `pointermove` / `pointerleave`，得到 **[0,1] UV** 与 **位移**，用 `useFrame` 实现「移动则升温、静止则衰减」，并传入阶段 E 的 `uniform`。

### 建议步骤

1. `getBoundingClientRect()`，`(clientX - rect.left) / rect.width` 等归一化（注意 Y 是否翻转与 shader 约定一致）。  
2. `heatRef` + `setHeatAmount` 或类似，**移动时间窗**（本仓库约 50ms）内视为 moving。  
3. `direction` 用当前归一化坐标减上一帧，乘固定 `w`（如 100）写入 `vec4`。  
4. 将 `drawPosition`、`direction`、`drawAmount` 绑定到 Draw 材质（`useEffect` 或每帧改 `uniform`）。

### 验收

- 不动时热度下降；快速划动时热度上升有上限；离开区域时方向/状态合理重置。

### 常见错误

- 把事件绑在 `canvas` 上却与 `div` 尺寸不一致，导致 UV 偏移。  
- `delta` 时间单位与 `useFrame` 的 `delta`（秒）混用，热度快慢与帧率严重耦合——应用 `delta * 60` 一类归一（见本仓库 `Scene.tsx`）。

---

## 阶段 G — heat 合成与渐变

### 目标

第二套 shader：**采样阶段 E 产出的纹理作为 `drawMap`**，把 **B 通道**映射进多段颜色渐变；可选先不接视频，仅用纯色或噪声纹理作底图。

### 建议步骤

1. `heat.vert` 输出 `vUv` 与 `vClipPosition`（与本仓库一致便于 `duv` 采样 `drawMap`）。  
2. `heat.frag`：`draw = texture2D(drawMap, duv)`，`heatDraw = draw.b`，再 `gradient(map + heatDraw)`；`gradient` 用多组 `smoothstep` + `mix`（见本仓库 `heat.frag`）。  
3. 先用 **静态 `textureMap`**（甚至 `maskMap` 同图）跑通，再替换为视频。

### 验收

- 划动时热力色带随 `heatDraw` 变化；`draw.rg` 能带动底图 UV 扰动（若已实现）。

### 常见错误

- `drawMap` 用 `vUv` 采样、而 `draw.frag` 写入逻辑却按屏幕空间设计，导致笔触与热力错位——应对齐本仓库 **duv** 与 **vUv** 的分工（见 [ARCHITECTURE.md](./ARCHITECTURE.md)）。

---

## 阶段 H — 视频、Logo 与 SSR

### 目标

`textureMap` = `VideoTexture`（`muted`、`playsInline`、`loadeddata` 后创建）；未就绪时回退 Logo；`maskMap` 用 Logo；`RepeatWrapping` 等与现实现一致。

### 建议步骤

1. `TextureLoader` 加载 `public` 下 PNG。  
2. `document.createElement('video')`，设置 `src`、`crossOrigin`（若需），`VideoTexture`。  
3. 在 Next 中页面级 **`use client`** 与 **`isClient`** 延迟挂载 `Canvas`，避免 SSR 访问 `window`/`document`（见 `HeatmapScene.tsx`）。

### 验收

- 视频循环播放；禁音下自动播放成功率较高；首屏无 hydration 报错。

### 常见错误

- 视频无 `muted` 导致自动播放被拦。  
- 未处理「视频未加载完成」时 `textureMap` 为 `undefined` 的崩溃。

---

## 阶段 I — 产品化与可调参

### 目标

开发体验与成品接近本仓库：Leva 两分组、L/R 快捷键、`InfoPanel`、文档链接。

### 建议步骤

1. `useControls('Hover Heat', ...)` 与 `useControls('Heat Map', ...)`，字段与 shader uniform 一一对应。  
2. `levaStore.setValueAtPath('Heat Map.color2', ...)` 实现随机配色（路径与分组名一致）。  
3. 根 `README` 或 `docs/README.md` 维护索引（可照搬本仓库结构）。

### 验收

- 新人仅凭文档可在本地跑通；所有快捷键与按钮行为可预期。

---

## 3. 时间与难度粗估（自学场景，仅供参考）

| 阶段 | 粗略耗时（有经验 Web 前端） | 粗略耗时（初接触 WebGL） |
|------|------------------------------|---------------------------|
| A–C | 0.5–1 天 | 2–4 天 |
| D–E | 1–2 天 | 3–7 天 |
| F–G | 1–2 天 | 3–5 天 |
| H–I | 1 天 | 2–4 天 |

像素级对齐 Apple 原版需要额外 **反复对照** 与 **数值微调**，不计入上述「功能完整」估算。

---

## 4. 自检清单（上线前）

- [ ] 双 FBO 每帧交换，无单缓冲回读。  
- [ ] `drawMap` 的 RGB 语义与 `heat.frag` 一致。  
- [ ] 正交相机与 DOM 方块宽高比一致。  
- [ ] SSR 下不创建 WebGL；客户端再挂载 Canvas。  
- [ ] 视频失败时有纹理回退。  
- [ ] `pnpm build` 与 `pnpm dev` 着色器加载方式均可用（若两种打包都启用）。

---

## 5. 与现有文档的关系

| 文档 | 在「从零实现」中的用法 |
|------|------------------------|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 理解最终长什么样、数据往哪流 |
| [SHADER-REFERENCE.md](./SHADER-REFERENCE.md) | 对齐 uniform 名与通道语义 |
| [DEVELOPER-GUIDE.md](./DEVELOPER-GUIDE.md) | 跑起来以后，对照本仓库文件阅读 |

---

## 6. 小结：「最佳路径」一句话

**先正交平面与自定义 shader，再单 FBO 离屏，再双 FBO ping-pong（draw），再接 DOM 指针与热度，最后 heat 合成与视频/Leva/SSR** —— 每一步都能独立在屏幕上「看见结果」，是错误成本最低、也最容易坚持完成的路径。
