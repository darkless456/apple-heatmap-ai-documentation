/**
 * 模块总览 — 与 HeatmapScene / Leva / 键盘 的关系
 *
 * - 职责：固定左上角文案、外链，以及两个无样式按钮（toggle controls、randomize colors）；自身不引用
 *   three、leva 或 R3F，无本地 3D 状态。
 * - 上游：HeatmapScene 传入 `onToggleControls` / `onRandomizeColors`（可选）。客户端挂载后，按钮与
 *   全局快捷键 L / R 做同一件事：前者切换 Leva 显隐，后者调用 `randomizeColors` 改 Heat Map 配色。
 * - 下游：无；仅触发父组件回调。SSR 首屏若未传回调，按钮点击无效果，属预期。
 *
 * 数据流简记：用户点击 → 父组件 setState / `randomizeColors` → Leva 或面板显隐；不经过 Scene。
 */

import Link from "next/link"

/** Props 由 HeatmapScene 注入；见文件顶部「模块总览」。 */
type InfoPanelProps = {
  /** 点击后切换 Leva 显示（与 L 键相同逻辑，由父组件 setState） */
  onToggleControls?: () => void
  /** 点击后随机化热力渐变色（与 R 键相同） */
  onRandomizeColors?: () => void
}

export const InfoPanel = ({ onToggleControls, onRandomizeColors }: InfoPanelProps) => {
  return (
    // fixed + safe-area：刘海屏顶部留白；z-10 压在 Canvas 之上
    <div className="fixed top-0 left-4 text-white text-sm font-mono z-10 pt-[calc(16px+env(safe-area-inset-top))]">
      <div>Apple Event experience recreation</div>
      <div>
        <button
          type="button"
          onClick={onToggleControls}
          className="underline inline px-0 py-0 m-0 bg-transparent border-0 cursor-pointer text-inherit"
        >
          toggle controls (L)
        </button>
      </div>
      <div>
        <button
          type="button"
          onClick={onRandomizeColors}
          className="underline inline px-0 py-0 m-0 bg-transparent border-0 cursor-pointer text-inherit"
        >
          randomize colors (R)
        </button>
      </div>
      <div>
        ported by{" "}
        <Link className="underline" target="_blank" href="https://vladik.xyz/">
          vladik.xyz
        </Link>
      </div>
      <div>
        <Link
          className="underline"
          target="_blank"
          href="https://github.com/vladmdgolam/apple-event-2025"
        >
          view on github
        </Link>
      </div>
    </div>
  )
}
