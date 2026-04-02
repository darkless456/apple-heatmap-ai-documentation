"use client" // 页面级入口：Canvas、Leva、键盘、hydration 处理

/**
 * 模块总览 — 整页壳层与 R3F 入口
 *
 * - 职责：全屏黑底布局、约 390×390 的交互容器（`containerRef`）、`<Canvas orthographic>`、Leva 面板、
 *   键盘快捷键（L 显隐 Leva、R 随机热力配色）、以及左上角 `InfoPanel`。
 * - 与 Scene：`containerRef` 挂在包裹 Canvas 的 div 上，传给 `<Scene containerRef={...} />`，使 Scene
 *   能在与视口对齐的 DOM 上监听 `pointermove` / `pointerleave`。
 * - 与 HeatMesh / DrawRenderer：不直接使用；二者作为 `Scene` 的子组件在 Canvas 内挂载，数据流见
 *   `Scene` 与 `HeatMesh` 顶部总览。随机色通过 `levaStore.setValueAtPath('Heat Map.color2'…)` 写入，
 *   与 HeatMesh 内 Leva 分组名一致。
 * - SSR：`isClient` 为 false 时不挂载 Canvas，避免服务端无 WebGL；仅占位块 + InfoPanel（无回调时按钮无操作）。
 *
 * 数据流简记：本模块 → Canvas → Scene（+ DrawRenderer + HeatMesh）；Leva / 键盘 / InfoPanel 旁路控制调试与配色。
 */

import { Canvas } from "@react-three/fiber"
import { Leva, levaStore } from "leva" // levaStore：编程方式改面板值（如随机配色）
import { useCallback, useEffect, useRef, useState } from "react"

import { InfoPanel } from "./InfoPanel"
import { Scene } from "./Scene"

/** 热力图整页入口；架构见文件顶部「模块总览」。 */
export const HeatmapScene = () => {
  const containerRef = useRef<HTMLDivElement>(null) // 与 Canvas 同尺寸的指针捕获区，传给 Scene
  const [levaHidden, setLevaHidden] = useState(true) // 默认隐藏调试面板，L 或按钮切换
  const [isClient, setIsClient] = useState(false) // 避免 SSR 渲染 Canvas（无 WebGL）

  useEffect(() => {
    setIsClient(true)
  }, [])

  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      if (e.key === "l" || e.key === "L") {
        setLevaHidden((prev) => !prev)
      }
    }

    window.addEventListener("keydown", handleKeyPress)
    return () => window.removeEventListener("keydown", handleKeyPress)
  }, [])

  // 为 Heat Map 的 color2–color7 生成协调的 HSL 渐变；color1 保持黑
  const randomizeColors = useCallback(() => {
    const hslToHex = (h: number, s: number, l: number) => {
      s /= 100
      l /= 100
      const k = (n: number) => (n + h / 30) % 12
      const a = s * Math.min(l, 1 - l)
      const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
      const toHex = (x: number) => Math.round(255 * x).toString(16).padStart(2, "0")
      return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
    }

    const base = Math.floor(Math.random() * 360)
    const steps = [15, 35, 55, 85, 140, 200] // 色相偏移步长，拉开 6 个关键色
    const palette = steps.map((step, i) =>
      hslToHex((base + step) % 360, 80 - i * 4, 50 + (i - 3) * 3)
    )

    const keys = ["color2", "color3", "color4", "color5", "color6", "color7"] as const

    keys.forEach((key, i) => {
      try {
        // 路径与 HeatMesh 里 useControls 分组名一致；false 表示不触发多余订阅回调
        levaStore.setValueAtPath(`Heat Map.${key}`, palette[i], false)
      } catch {
        // 控件尚未挂载时忽略
      }
    })
  }, [])

  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      if (e.key === "r" || e.key === "R") {
        e.preventDefault()
        randomizeColors()
      }
    }
    window.addEventListener("keydown", handleKeyPress)
    return () => window.removeEventListener("keydown", handleKeyPress)
  }, [randomizeColors])

  // SSR：只显示占位与 InfoPanel，不挂载 Canvas
  if (!isClient) {
    return (
      <div className="w-full h-screen bg-black relative flex items-center justify-center">
        <InfoPanel />
        <div className="w-[390px] h-[390px] bg-black" />
      </div>
    )
  }

  return (
    <div className="w-full h-screen bg-black relative flex items-center justify-center">
      <Leva hidden={levaHidden} />
      <InfoPanel onToggleControls={() => setLevaHidden((p) => !p)} onRandomizeColors={randomizeColors} />

      {/* 与 Apple 类似的方形视口；touch-none 减少移动端滚动误触 */}
      <div ref={containerRef} className="w-[390px] h-[390px] touch-none select-none">
        <Canvas
          orthographic // 正交投影：无透视，平面热力与 UI 对齐直观
          camera={{
            position: [0, 0, 1],
            left: -2,
            right: 2,
            top: 2,
            bottom: -2,
            near: -1,
            far: 1,
          }}
          gl={{
            antialias: true,
            alpha: true, // 透明背景，露出黑色页面底
            outputColorSpace: "srgb", // 输出到屏幕为 sRGB
          }}
          flat // R3F：线性工作流关闭（与 legacy three 着色器习惯一致时常用）
        >
          <Scene containerRef={containerRef} />
        </Canvas>
      </div>
    </div>
  )
}
