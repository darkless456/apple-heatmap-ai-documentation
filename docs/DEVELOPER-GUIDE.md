# 开发者速览 — 如何快速看懂本项目

面向：**第一次打开仓库**、需要**尽快建立心智模型**并知道「该先读哪、改哪」的开发者。与 [ARCHITECTURE.md](./ARCHITECTURE.md)（架构与数据流）、[SHADER-REFERENCE.md](./SHADER-REFERENCE.md)（着色器与 Uniform 表）配合使用。

---

## 1. 文档地图（建议阅读顺序）

| 顺序 | 文档 | 你会得到什么 |
|------|------|----------------|
| ① | 本文 | 阅读路径、扩展方式、坑与工具链 |
| ② | [ARCHITECTURE.md](./ARCHITECTURE.md) | 两阶段渲染、FBO ping-pong、组件分层与 Mermaid 图 |
| ③ | [SHADER-REFERENCE.md](./SHADER-REFERENCE.md) | `draw`/`heat` 全部 uniform、通道语义、Leva 对应关系 |
| ④ | `components/*` 顶部「模块总览」注释 | 与 Scene / DrawRenderer / HeatMesh 的衔接一句话 |

若你要**从零自己实现**而非只读本仓库，请以 [BUILD-FROM-ZERO.md](./BUILD-FROM-ZERO.md) 为主路径，再把 ②③ 当作对齐参考。

读完 ①②③ 后，改参数优先 Leva；改视觉逻辑优先 `shaders/*.frag`。

---

## 2. 五分钟心智模型（三句话）

1. **Scene** 在 `div` 上监听指针，算出「笔在哪、往哪动、有多热」，交给 **DrawRenderer**。  
2. **DrawRenderer** 每帧把上一帧纹理 + 当前笔刷画进 **FBO**，再把纹理交给 **HeatMesh** 的 `drawMap`。  
3. **HeatMesh** 用 **heat.frag** 把 `drawMap`、视频/Logo、mask 合成，输出屏幕上的热力渐变。

所有「时间上的拖尾、衰减」主要在 **draw.frag + FBO**；所有「颜色条带、对比」主要在 **heat.frag + Leva Heat Map**。

---

## 3. 建议的代码阅读路径

1. `app/page.tsx` — 唯一页面入口。  
2. `components/HeatmapScene.tsx` — SSR、`Canvas`、`containerRef`、键盘与 Leva。  
3. `components/Scene.tsx` — 指针归一化、`heatAmount`、`drawTexture`、子组件 props。  
4. `components/DrawRenderer.tsx` — `useFBO`、`setRenderTarget`、ping-pong 交换。  
5. `components/HeatMesh.tsx` — `VideoTexture`、`useLoader`、Leva、`ShaderMaterial` uniforms。  
6. `shaders/draw.frag` — 笔触如何写进 RGB。  
7. `shaders/heat.frag` — `draw.b` 如何进 `gradient()`、视频如何被采样。

`InfoPanel.tsx` 仅 UI 与回调，与 GPU 无关。

---

## 4. 运行与调试

```bash
pnpm install
pnpm dev
```

浏览器打开开发服务器提示的本地地址（常见为 `http://localhost:3000`）。

- **L**：显示/隐藏 Leva（与面板按钮一致）。  
- **R**：随机 `color2`–`color7`（`Heat Map` 分组，见 `HeatmapScene` 中 `levaStore.setValueAtPath`）。  
- 构建：`pnpm build`；根目录 `next.config.ts` 里 **ESLint 在构建时可能被跳过**（`ignoreDuringBuilds`），上线前建议本地执行 `pnpm lint`。

---

## 5. 静态资源与缺失表现

资源放在 **`public/`**，由 HeatMesh / Loader 直接以根路径引用：

| 文件 | 用途 |
|------|------|
| `logo__dcojfwkzna2q.png` | `maskMap`，视频未就绪时也可作 `textureMap` 回退 |
| `large_2x.mp4` | 背景视频 → `VideoTexture` |

缺视频时仍可依赖 Logo 纹理；缺图会导致加载失败或空白，需自行检查网络面板与控制台。

---

## 6. 工具链要点（不必深挖也能改东西）

| 主题 | 说明 |
|------|------|
| 着色器导入 | `.vert`/`.frag` 通过 `raw-loader`（Webpack）或 Turbopack 规则变成 **字符串**，见 `next.config.ts` |
| TypeScript | `types/shaders.d.ts` 声明 `*.vert`/`*.frag` 等模块，避免 `import` 报类型错误 |
| R3F | `useFrame` = 每帧；`useThree().size` = 画布像素尺寸；`Canvas` 的 `camera` 可被 Scene 里 `OrthographicCamera` 逻辑覆盖 |
| drei `useFBO` | 返回 `WebGLRenderTarget`，`.texture` 即 `sampler2D` 采样对象 |
| Leva | 分组名 **`Heat Map`**、**`Hover Heat`** 与代码字符串必须一致，否则 `levaStore` 改路径会失效 |

---

## 7. 常见坑与边界行为

| 现象 | 可能原因 |
|------|-----------|
| 页面无 WebGL / 报错 | 确认在客户端挂载；HeatmapScene 用 `isClient` 延迟 Canvas |
| 视频不播放 | 浏览器自动播放策略：代码里已 `muted` + `playsInline`，部分环境仍可能需用户手势 |
| 改 Leva 无反应 | 随机色只改 `color2`–`color7`；或路径写错（应为 `Heat Map.xxx`） |
| 笔触很糊或很细 | `DrawRenderer` 的 `size={256}` 为 FBO 分辨率，增大更清晰但更耗显存 |
| README 与代码不一致 | 根 `README.md` 中部分结构描述偏旧；**以 `components/` 实际文件与本文档为准** |

---

## 8. 扩展时通常改哪里

| 目标 | 建议位置 |
|------|-----------|
| 改笔触快慢、半径、淡出 | Leva「Hover Heat」或 `Scene.tsx` / `DrawRenderer` props；`draw.frag` 内公式 |
| 改热力配色与色带 | Leva「Heat Map」或 `heat.frag` 中 `gradient` / `smoothstep` |
| 换视频或遮罩 | `HeatMesh.tsx` 中 `video.src`、`useLoader` 路径 |
| 放大交互区域 | `HeatmapScene.tsx` 里 `w-[390px] h-[390px]` 与布局 |
| 新增一个可调 uniform | `ShaderMaterial.uniforms` + Leva +（若需）`useEffect` 或 `useMemo` 依赖 |

---

## 9. 性能与质量（简记）

- FBO 为 **正方形**，默认 **256×256**，半浮点 RGBA + mipmap；增大提升笔触有效分辨率，代价是带宽与显存。  
- 每帧至少：**1 次离屏 full-screen pass** + **1 次主场景 pass**（HeatMesh 平面）。  
- `HeatMesh` 在 `useMemo` 依赖较多时**整材质重建**；高频 tweak 可考虑改为只更新 `uniforms.xxx.value`（DrawRenderer 对 `uRadius[2]` 已采用该模式）。

---

## 10. 相关仓库信息

页面内与 README 中提到的 **ported by / GitHub** 指向原作者与上游仓库；本套文档描述的是**当前工作区实现行为**，若你 fork 后改了着色器，请同步更新 `docs/` 下说明。
