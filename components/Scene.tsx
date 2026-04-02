"use client" // 客户端：指针事件、performance、R3F Hooks

/**
 * 模块总览 — 在 R3F 树中的位置与上下游
 *
 * - 上游：HeatmapScene 把 `containerRef`（与 Canvas 同尺寸的 div）传入，指针事件绑在该 DOM 上而非
 *   WebGL canvas，便于与 Apple 参考实现一致的归一化坐标与「移动检测」逻辑。
 * - 本模块：维护 mouse / direction / heatAmount / drawTexture；用 Leva「Hover Heat」调节笔刷与热度；
 *   每帧 `useFrame` 累积或衰减热度；正交相机随画布宽高比更新视锥。
 * - 下游：`DrawRenderer` 接收 position、direction、drawAmount 与阻尼参数，离屏生成笔触纹理并通过
 *   `onTextureUpdate` 写回 `drawTexture`；`HeatMesh` 仅消费 `drawTexture`（drawMap），不负责指针。
 *
 * 数据流简记：containerRef 指针 → 本组件状态 → DrawRenderer（FBO）→ drawTexture → HeatMesh。
 */

// R3F：每帧钩子；useThree 取相机与画布像素尺寸
import { useFrame, useThree } from "@react-three/fiber"
import { useControls } from "leva"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { OrthographicCamera, Texture } from "three"

import { DrawRenderer } from "./DrawRenderer"
import { HeatMesh } from "./HeatMesh"

/** @param containerRef 可交互区域 ref，用于指针坐标相对容器归一化 */
export const Scene = ({
  containerRef,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>
}) => {
  // 鼠标在「裁剪空间」 roughly [-1,1]×[-1,1]（Y 与 Apple 一致为翻转后）
  const [mouse, setMouse] = useState<[number, number]>([0, 0])
  // 当前热度标量，驱动 DrawRenderer 的笔刷强度（会传给 draw shader 的 uDraw）
  const [heatAmount, setHeatAmount] = useState(0)
  // DrawRenderer 每帧 ping-pong 渲染得到的纹理，作为 HeatMesh 的 drawMap
  const [drawTexture, setDrawTexture] = useState<Texture | null>(null)
  // [deltaX, deltaY, z, w]：指针位移归一化分量 + 乘子（w 固定 100）；供笔刷方向/拉伸
  const [direction, setDirection] = useState<[number, number, number, number]>([0, 0, 0, 100])
  const heatRef = useRef(0) // 热度浮点累加器（可超过 1 再 clamp），与 heatAmount state 同步
  const lastMousePos = useRef<[number, number]>([0.5, 0.5]) // 上一帧归一化 UV（0–1）
  const lastTime = useRef(performance.now()) // 上次 pointermove 时间戳（ms）
  const holdRef = useRef(false) // 指针在容器内且最近是否在移动（配合时间窗判断 isMoving）
  const { camera, size } = useThree((state) => ({ camera: state.camera, size: state.size }))

  // Leva「Hover Heat」：控制热度累积/衰减与笔刷半径（传给 DrawRenderer）
  const { sizeDamping, fadeDamping, heatSensitivity, heatDecay, radiusSize } = useControls(
    "Hover Heat",
    {
      sizeDamping: { value: 0.8, min: 0.0, max: 1.0, step: 0.01 }, // 笔刷尺寸阻尼（draw shader）
      fadeDamping: { value: 0.98, min: 0.9, max: 1.0, step: 0.001 }, // 历史纹理淡出速度
      heatSensitivity: { value: 0.5, min: 0.1, max: 2.0, step: 0.05 }, // 移动时热度上升快慢
      heatDecay: { value: 0.95, min: 0.8, max: 0.99, step: 0.01 }, // 停止移动后热度衰减乘子
      radiusSize: { value: 85, min: 20, max: 300, step: 5 }, // 笔刷半径（像素量级，传入 uRadius）
    }
  )

  // 正交相机视锥与画布宽高比一致，使平面铺满视口（与 Apple 正交设置对齐）
  useEffect(() => {
    if (camera && camera instanceof OrthographicCamera) {
      const aspect = size.width / size.height
      let width, height

      if (aspect >= 1) {
        height = 1
        width = aspect
      } else {
        width = 1
        height = 1 / aspect
      }

      camera.left = -width / 2
      camera.right = width / 2
      camera.top = height / 2
      camera.bottom = -height / 2
      camera.near = -1
      camera.far = 1
      camera.updateProjectionMatrix()
    }
  }, [camera, size])

  // 在容器 div 上监听指针（非 Canvas），坐标相对容器 rect 归一化
  const handleDOMPointerMove = useCallback(
    (e: PointerEvent) => {
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect()
        const clientX = e.clientX - rect.x
        const clientY = e.clientY - rect.y

        const normalizedX = clientX / rect.width
        const normalizedY = clientY / rect.height

        const x = 2 * (normalizedX - 0.5)
        const y = 2 * -(normalizedY - 0.5) // Y 轴翻转，与 WebGL/Apple 约定一致

        const deltaX = normalizedX - lastMousePos.current[0]
        const deltaY = normalizedY - lastMousePos.current[1]

        setDirection([deltaX, deltaY, 0, 100])

        holdRef.current = true

        setMouse([x, y])
        lastMousePos.current = [normalizedX, normalizedY]
        lastTime.current = performance.now()
      }
    },
    [containerRef]
  )

  const handleDOMPointerLeave = useCallback(() => {
    holdRef.current = false
    setDirection([0, 0, 0, 100])
  }, [])

  useEffect(() => {
    const canvas = containerRef.current
    if (!canvas) return

    canvas.addEventListener("pointermove", handleDOMPointerMove)
    canvas.addEventListener("pointerleave", handleDOMPointerLeave)

    return () => {
      canvas.removeEventListener("pointermove", handleDOMPointerMove)
      canvas.removeEventListener("pointerleave", handleDOMPointerLeave)
    }
  }, [handleDOMPointerMove, handleDOMPointerLeave, containerRef])

  // 每帧：根据「是否在移动」累积或衰减热度；每帧末尾把 direction 清零避免残留
  useFrame((_, delta) => {
    const now = performance.now()
    const timeSinceLastMove = now - lastTime.current

    const isMoving = holdRef.current && timeSinceLastMove < 50

    if (isMoving) {
      const heatIncrease = heatSensitivity * delta * 60
      heatRef.current += heatIncrease
      heatRef.current = Math.min(1.3, heatRef.current)
      setHeatAmount(heatRef.current)
    } else if (heatRef.current > 0) {
      heatRef.current *= heatDecay
      heatRef.current = heatRef.current < 0.001 ? 0 : heatRef.current
      setHeatAmount(heatRef.current)
    }

    setDirection((prev) => (prev[0] !== 0 || prev[1] !== 0 ? [0, 0, 0, 100] : prev))
  })

  // 把 [-1,1] 的 mouse 映回 [0,1]，与 DrawRenderer / FBO UV 期望一致
  const drawPosition = useMemo<[number, number]>(() => {
    const x = 0.5 * mouse[0] + 0.5
    const y = 0.5 * mouse[1] + 0.5
    return [x, y]
  }, [mouse])

  return (
    <>
      {/* 离屏双缓冲绘制热度笔触纹理，回调最新纹理给 HeatMesh */}
      <DrawRenderer
        size={256}
        position={drawPosition}
        direction={direction}
        drawAmount={heatAmount}
        onTextureUpdate={setDrawTexture}
        sizeDamping={sizeDamping}
        fadeDamping={fadeDamping}
        radiusSize={radiusSize}
      />
      <HeatMesh drawTexture={drawTexture} />
    </>
  )
}
