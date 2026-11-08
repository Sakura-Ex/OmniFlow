import type { GeometryBaseline } from './geometry-input'

/** Show the fixed post-load source and applied inputs, including every application change. */
export default function GeometryObservationPanel({
  baseline,
}: {
  baseline: GeometryBaseline | null
}) {
  return (
    <details open>
      <summary>已应用输入观测</summary>
      <p>已加载：{baseline ? `${baseline.name} / ${baseline.sha256}` : '尚未成功加载'}</p>
      {baseline && (
        <p>
          源与应用输入{baseline.sourceAppliedSame ? '相同' : '有差异，请查看完整 JSON'}；拓扑一致
        </p>
      )}
      <p>此处保留加载时的输入；当前输入检查与报告下载由后续工具提供。</p>
      <pre data-testid="geometry-input-results" style={{ maxHeight: 150, overflow: 'auto' }}>
        {baseline ? JSON.stringify(baseline) : ''}
      </pre>
    </details>
  )
}
