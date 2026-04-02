"use client" // 客户端：WebGL 离屏渲染、R3F、drei

/**
 * 模块总览 — 与 Scene / HeatMesh 如何衔接
 *
 * - 上游：Scene 每帧传入 `position`（笔刷中心 UV）、`direction`（位移驱动的方向 vec4）、`drawAmount`
 *   （热度强度 → `uDraw`），以及 Leva「Hover Heat」中的阻尼与半径；不负责读 DOM。
 * - 本模块：双 FBO ping-pong，片元着色器读「上一帧纹理」并叠当前笔刷，避免同纹理读写；`useFrame` 内
 *   `setRenderTarget` 离屏渲染，交换 current/previous 后把本帧结果交给回调。
 * - 下游：`onTextureUpdate(currentTarget.texture)` 由 Scene 接住并 `setDrawTexture`，最终 HeatMesh
 *   把该纹理作为 `drawMap` 与视频/遮罩合成；本组件不渲染任何可见 `<mesh>`（`return null`）。
 *
 * 数据流简记：Scene 的笔刷参数 → 本模块 FBO 累积 → Texture → Scene.drawTexture → HeatMesh。
 */

// 笔触累积与淡出的着色器（读上一帧纹理 + 当前笔刷参数）
import drawFragmentShader from "@/shaders/draw.frag"
import drawVertexShader from "@/shaders/draw.vert"
import { useFrame, useThree } from "@react-three/fiber"
import { useFBO } from "@react-three/drei"
import { useEffect, useMemo } from "react"
import {
  HalfFloatType, // FBO 颜色缓冲用半浮点，便于高精度混合/淡出
  LinearFilter,
  LinearMipmapLinearFilter, // 缩小用三线性（配合 mipmap）
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene, // 注意：与文件内 Scene 组件无关，此为 three.js 的 Scene
  ShaderMaterial,
  Texture,
  LinearSRGBColorSpace, // 与 sRGB 显示链路配合的线性空间写入 FBO
} from "three"

/** 两个 FBO 共用参数：半浮点 RGBA、线性颜色空间、生成 mipmap、无深度模板 */
const fboParams = {
  type: HalfFloatType,
  format: RGBAFormat,
  colorSpace: LinearSRGBColorSpace,
  depthBuffer: false,
  stencilBuffer: false,
  minFilter: LinearMipmapLinearFilter,
  magFilter: LinearFilter,
  generateMipmaps: true,
}

/** 离屏笔触累积；要点见文件顶部「模块总览」。 */
export const DrawRenderer = ({
  size = 256, // FBO 宽高（正方形）；越大笔触越细、越清晰，越耗显存
  position, // [0,1]×[0,1] 笔刷中心 UV（来自 Scene 的 drawPosition）
  direction, // [dx, dy, z, w] 指针位移与乘子，传入 draw shader 作方向性笔触
  drawAmount, // 热度/绘制强度 → uniform uDraw
  onTextureUpdate, // 每帧传入「本帧渲染目标」的 texture（供 HeatMesh 采样）
  sizeDamping, // uSizeDamping：笔刷尺寸随动/阻尼
  fadeDamping, // uFadeDamping：历史像素衰减
  radiusSize, // uRadius 第三分量：笔刷半径尺度
}: {
  size?: number
  position: [number, number]
  direction: [number, number, number, number]
  drawAmount: number
  onTextureUpdate: (texture: Texture) => void
  sizeDamping: number
  fadeDamping: number
  radiusSize: number
}) => {
  const { size: canvasSize } = useThree() // 实际 WebGL 画布像素尺寸 → uResolution 前两维

  const dynamicRadius = radiusSize

  const fboA = useFBO(size, size, fboParams)
  const fboB = useFBO(size, size, fboParams)

  // current：本帧要写入的目标；previous：采样用的上一帧（对象引用在 swap 时会变语义）
  const renderTargets = useMemo(
    () => ({
      current: fboA,
      previous: fboB,
    }),
    [fboA, fboB]
  )

  const { drawScene, drawCamera, material } = useMemo(() => {
    const drawScene = new Scene()
    const drawCamera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10)
    drawCamera.position.z = 1

    const material = new ShaderMaterial({
      uniforms: {
        uRadius: { value: [-8, 0.9, dynamicRadius] }, // vec3：前两分量固定为参考实现常量，[2] 为可调半径
        uPosition: { value: [0, 0] }, // 笔刷中心，运行时 effect 同步 position
        uDirection: { value: [0, 0, 0, 0] },
        uResolution: { value: [canvasSize.width, canvasSize.height, 1] }, // 屏幕/画布分辨率相关
        uTexture: { value: renderTargets.previous.texture }, // 上一帧颜色（首帧为 fboB）
        uSizeDamping: { value: sizeDamping },
        uFadeDamping: { value: fadeDamping },
        uDraw: { value: 0 }, // 绘制强度
      },
      vertexShader: drawVertexShader,
      fragmentShader: drawFragmentShader,
      depthTest: false, // 全屏四边形，不需要深度
      transparent: true,
    })

    const mesh = new Mesh(new PlaneGeometry(1, 1), material)
    drawScene.add(mesh)

    return { drawScene, drawCamera, material }
  }, [renderTargets, dynamicRadius, sizeDamping, fadeDamping, canvasSize])

  // 半径 Leva 变更时只改 vec3 第三分量，避免整材质重建
  useEffect(() => {
    material.uniforms.uRadius.value[2] = dynamicRadius
  }, [material, dynamicRadius])

  useEffect(() => {
    material.uniforms.uPosition.value = position
    material.uniforms.uDirection.value = direction
    material.uniforms.uDraw.value = drawAmount
  }, [material, position, direction, drawAmount])

  useFrame(({ gl }) => {
    const currentTarget = renderTargets.current
    const previousTarget = renderTargets.previous

    material.uniforms.uTexture.value = previousTarget.texture

    const originalTarget = gl.getRenderTarget()
    gl.setRenderTarget(currentTarget)
    gl.clear()
    gl.render(drawScene, drawCamera)
    gl.setRenderTarget(originalTarget)

    const temp = renderTargets.current
    renderTargets.current = renderTargets.previous
    renderTargets.previous = temp

    // 注意：交给 HeatMesh 的是「刚写完的」那一帧纹理（交换前即 currentTarget）
    onTextureUpdate(currentTarget.texture)
  })

  return null // 不向 R3F 树插入可见物体；仅副作用渲染
}
