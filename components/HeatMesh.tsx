"use client" // Next.js：声明为客户端组件（useEffect、浏览器 API 等仅能在客户端运行）

/**
 * 模块总览 — 与 Scene / DrawRenderer 如何衔接
 *
 * - Scene：在容器 div 上读指针位置与「移动热度」，得到 drawPosition、direction、heatAmount，并持有
 *   drawTexture 状态；每帧把上述量交给 DrawRenderer，并把最新的 drawTexture 传给本组件。
 * - DrawRenderer：用双 FBO ping-pong 把笔刷（位置、方向、强度）累积到一张离屏纹理上，通过
 *   onTextureUpdate 回写 Scene 的 drawTexture。这张纹理就是用户在画面上「画出来」的热度遮罩。
 * - HeatMesh（本文件）：把 drawTexture 作为着色器里的 drawMap，与视频/Logo（textureMap、maskMap）
 *   一起在 heat.frag 里合成最终热力渐变；Leva「Heat Map」只影响本材质参数，不参与 FBO 绘制。
 *
 * 数据流简记：指针/热度 → DrawRenderer（FBO）→ drawTexture → HeatMesh.drawMap → 屏幕上的热力平面。
 */

// 热力效果的片元着色器源码（字符串，传给 ShaderMaterial）
import heatFragmentShader from "@/shaders/heat.frag"
// 热力效果的顶点着色器源码
import heatVertexShader from "@/shaders/heat.vert"
// useFrame：R3F 每帧回调；useLoader：在 R3F 中加载纹理等资源
import { useFrame, useLoader } from "@react-three/fiber"
// Leva：调试面板，实时调节 uniform 相关参数
import { useControls } from "leva"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  DoubleSide, // 双面渲染，平面正反都绘制
  LinearFilter, // 纹理缩小/放大时使用线性插值
  Mesh, // 三维网格类型，用于 ref 泛型
  RGBFormat, // 纹理颜色格式（与 three 版本相关；视频纹理常用 RGB）
  RepeatWrapping, // UV 超出 0–1 时重复平铺纹理
  ShaderMaterial, // 自定义顶点/片元着色器的材质
  Texture, // 纹理基类；drawTexture / mask 等均为此类型
  TextureLoader, // 从 URL 加载静态图片为 Texture
  VideoTexture, // 将 <video> 帧作为纹理采样
} from "three"

/**
 * HeatMesh：带热力渐变着色器的平面网格。
 * @param drawTexture 绘制层纹理（如画布笔刷）；可为 null，具体效果见 heat.frag
 */
export const HeatMesh = ({ drawTexture }: { drawTexture: Texture | null }) => {
  const meshRef = useRef<Mesh>(null) // 指向 <mesh>，便于后续 imperative 操作（当前主要为预留）
  const timeRef = useRef(0) // 累计帧间隔时间（当前未写入 shader，可扩展动画）
  const videoRef = useRef<HTMLVideoElement | null>(null) // 保存 video DOM，清理时用
  const [videoTexture, setVideoTexture] = useState<VideoTexture | null>(null) // 视频首帧就绪后的纹理；未就绪前材质用 mask 顶替

  // Leva 分组 "Heat Map"：下列值会传入 ShaderMaterial.uniforms
  const {
    power, // 热力曲线/对比强度（类似对热度做幂次）
    opacity, // 材质整体透明度 0–1
    scaleX, // textureMap 在 U 方向的 UV 缩放
    scaleY, // textureMap 在 V 方向的 UV 缩放
    offsetX, // UV 水平偏移
    offsetY, // UV 垂直偏移
    color1, // 渐变色带关键点 1（hex）
    color2,
    color3,
    color4,
    color5,
    color6,
    color7, // 渐变色带关键点 7（hex）
    blend1, // 色段之间混合位置/阈值（与 heat.frag 中 blend vec4 对应）
    blend2,
    blend3,
    blend4,
    fade1, // 各段过渡柔和程度（可 >1 表示更宽过渡）
    fade2,
    fade3,
    fade4,
    maxBlend1, // 各段混合强度上限
    maxBlend2,
    maxBlend3,
    maxBlend4,
  } = useControls("Heat Map", {
    power: { value: 0.8, min: 0.1, max: 2.0, step: 0.01 },
    opacity: { value: 1.0, min: 0.0, max: 1.0, step: 0.01 },
    scaleX: { value: 1.0, min: 0.1, max: 3.0, step: 0.01 },
    scaleY: { value: 1.0, min: 0.1, max: 3.0, step: 0.01 },
    offsetX: { value: 0.0, min: -1.0, max: 1.0, step: 0.001 },
    offsetY: { value: 0.0, min: -1.0, max: 1.0, step: 0.001 },
    color1: "#000000",
    color2: "#073dff",
    color3: "#53d5fd",
    color4: "#fefcdd",
    color5: "#ffec6a",
    color6: "#f9d400",
    color7: "#a61904",
    blend1: { value: 0.4, min: 0.0, max: 1.0, step: 0.001 },
    blend2: { value: 0.7, min: 0.0, max: 1.0, step: 0.001 },
    blend3: { value: 0.81, min: 0.0, max: 1.0, step: 0.001 },
    blend4: { value: 0.91, min: 0.0, max: 1.0, step: 0.001 },
    fade1: { value: 1.0, min: 0.0, max: 2.0, step: 0.001 },
    fade2: { value: 1.0, min: 0.0, max: 2.0, step: 0.001 },
    fade3: { value: 0.72, min: 0.0, max: 2.0, step: 0.001 },
    fade4: { value: 0.52, min: 0.0, max: 2.0, step: 0.001 },
    maxBlend1: { value: 0.8, min: 0.0, max: 1.0, step: 0.001 },
    maxBlend2: { value: 0.87, min: 0.0, max: 1.0, step: 0.001 },
    maxBlend3: { value: 0.5, min: 0.0, max: 2.0, step: 0.001 },
    maxBlend4: { value: 0.27, min: 0.0, max: 2.0, step: 0.001 },
  })

  // 将 #RRGGBB 转为 GLSL 常用的 0–1 范围 [r,g,b]
  const hexToRGB = useCallback((hex: string): [number, number, number] => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex) // 解析六位十六进制颜色
    return result
      ? [
          parseInt(result[1], 16) / 255, // R 分量归一化
          parseInt(result[2], 16) / 255, // G
          parseInt(result[3], 16) / 255, // B
        ]
      : [0, 0, 0] // 解析失败则黑色
  }, [])

  // 与 Apple 页面类似：用 logo 图作为遮罩纹理（maskMap / 视频未就绪时的 textureMap）
  const maskTexture = useLoader(TextureLoader, "/logo__dcojfwkzna2q.png")

  // 挂载时创建隐藏 video，加载完成后生成 VideoTexture
  useEffect(() => {
    const video = document.createElement("video") // 不插入 DOM，仅作纹理源
    video.src = "/large_2x.mp4" // 视频资源路径
    video.loop = true // 循环播放
    video.muted = true // 静音（满足多数浏览器自动播放策略）
    video.playsInline = true // iOS 内联播放，避免全屏
    video.autoplay = true // 尝试自动播放

    video.preload = "auto" // 尽早缓冲数据
    video.crossOrigin = "anonymous" // 跨域资源；若画布读像素需 CORS

    const onVideoLoad = () => {
      const texture = new VideoTexture(video) // 每帧从 video 更新 GPU 纹理
      texture.minFilter = LinearFilter // 缩小时线性过滤
      texture.magFilter = LinearFilter // 放大时线性过滤
      texture.format = RGBFormat // 不含 alpha 的 RGB（依 three 版本可能为常量别名）
      texture.flipY = true // 与 WebGL 纹理坐标约定对齐（与 UV 上下翻转相关）
      texture.wrapS = texture.wrapT = RepeatWrapping // S/T 方向重复包裹，与 Apple getBlurTexture 类行为一致
      setVideoTexture(texture) // 触发重渲染，材质改用视频纹理
    }

    video.addEventListener("loadeddata", onVideoLoad) // 首帧数据可用时建纹理
    video.load() // 开始加载

    const playPromise = video.play() // 尝试播放
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // 浏览器拦截自动播放时静默忽略
      })
    }

    videoRef.current = video // 保存引用供卸载时清理

    return () => {
      video.removeEventListener("loadeddata", onVideoLoad)
      video.pause()
      video.src = "" // 释放资源
    }
  }, [])

  // mask 加载后统一包裹模式并标记需上传 GPU
  useEffect(() => {
    if (maskTexture) {
      maskTexture.wrapS = maskTexture.wrapT = RepeatWrapping
      maskTexture.needsUpdate = true
    }
  }, [maskTexture])

  // 依赖变化时重建 ShaderMaterial（避免每帧 new；uniform 对象引用随实例更新）
  const material = useMemo(() => {
    return new ShaderMaterial({
      uniforms: {
        blendVideo: { value: 1.0 }, // 片元中视频与其它层混合相关（固定为全开，具体见 heat.frag）
        drawMap: { value: drawTexture }, // 用户绘制纹理
        textureMap: { value: videoTexture || maskTexture }, // 主彩色源：优先视频，否则 logo
        maskMap: { value: maskTexture }, // 形状/alpha 遮罩
        scale: { value: [scaleX, scaleY] }, // UV 缩放 → shader 内 scale
        offset: { value: [offsetX, offsetY] }, // UV 偏移
        opacity: { value: opacity },
        amount: { value: 1.0 }, // 效果强度；useFrame 中每帧写回 1.0
        color1: { value: hexToRGB(color1) },
        color2: { value: hexToRGB(color2) },
        color3: { value: hexToRGB(color3) },
        color4: { value: hexToRGB(color4) },
        color5: { value: hexToRGB(color5) },
        color6: { value: hexToRGB(color6) },
        color7: { value: hexToRGB(color7) },
        blend: { value: [blend1, blend2, blend3, blend4] },
        fade: { value: [fade1, fade2, fade3, fade4] },
        power: { value: power },
        rnd: { value: 0 }, // useFrame 每帧写入随机数，供噪声/抖动
        maxBlend: { value: [maxBlend1, maxBlend2, maxBlend3, maxBlend4] },
        heat: { value: [0, 0, 0, 1.02] }, // 片元热力相关常量 vec4（含义见 heat.frag）
        stretch: { value: [1, 1, 0, 0] }, // UV 拉伸等 vec4（含义见 heat.frag）
      },
      vertexShader: heatVertexShader,
      fragmentShader: heatFragmentShader,
      transparent: true, // 参与 alpha 混合
      side: DoubleSide, // 平面两侧都渲染
    })
  }, [
    maskTexture,
    drawTexture,
    videoTexture,
    scaleX,
    scaleY,
    offsetX,
    offsetY,
    opacity,
    power,
    color1,
    color2,
    color3,
    color4,
    color5,
    color6,
    color7,
    blend1,
    blend2,
    blend3,
    blend4,
    fade1,
    fade2,
    fade3,
    fade4,
    maxBlend1,
    maxBlend2,
    maxBlend3,
    maxBlend4,
    hexToRGB, // 稳定引用，一般不变
  ])

  // 每帧更新：累加时间；刷新 shader 用的随机与 amount
  useFrame((_, delta) => {
    timeRef.current += delta // delta 为与上一帧间隔（秒）
    if (material) {
      material.uniforms.rnd.value = Math.random()
      material.uniforms.amount.value = 1.0
    }
  })

  return (
    <mesh ref={meshRef}>
      <planeGeometry /> {/* 默认 1x1 平面，可在父级 scale */}
      <primitive object={material} /> {/* 将 useMemo 创建的材质挂到 mesh */}
    </mesh>
  )
}
