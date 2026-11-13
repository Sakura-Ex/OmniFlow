import { useState } from 'react'
import type { PersistedCanvasDocument } from '../../src/features/file-io/canvasDocument'
import {
  checkGeometryInput,
  geometryInputSnapshot,
  type GeometryBaseline,
  type GeometryInputSnapshot,
} from './geometry-input'

interface InputObservation {
  capturedAt: string
  inputStable: boolean
  issues: string[]
  start?: GeometryInputSnapshot
  end?: GeometryInputSnapshot
}

/** Check current captures and display them alongside the fixed source and applied inputs. */
export default function GeometryObservationPanel({
  baseline,
  capture,
  busy,
  run,
}: {
  baseline: GeometryBaseline | null
  capture: () => PersistedCanvasDocument
  busy: boolean
  run: (action: () => void | Promise<void>) => Promise<void>
}) {
  const [checked, setChecked] = useState<{
    baseline: GeometryBaseline
    result: InputObservation
  } | null>(null)
  const result = checked?.baseline === baseline ? checked.result : null
  const inspect = () => {
    if (!baseline) return
    void run(() => {
      const capturedAt = new Date().toISOString()
      const issues: string[] = []
      const sample = (name: 'start' | 'end') => {
        let phase = 'capture'
        try {
          const document = capture()
          phase = 'snapshot'
          return geometryInputSnapshot(document)
        } catch (error) {
          issues.push(`${name} ${phase}: ${String(error)}`)
        }
      }
      const start = sample('start')
      const end = sample('end')
      const comparison =
        start && end
          ? checkGeometryInput(baseline, start, end)
          : {
              inputStable: false,
              issues,
            }
      setChecked({ baseline, result: { capturedAt, start, end, ...comparison } })
    })
  }
  return (
    <details open>
      <summary>已应用输入观测</summary>
      <p>已加载：{baseline ? `${baseline.name} / ${baseline.sha256}` : '尚未成功加载'}</p>
      {baseline && (
        <p>
          源与应用输入{baseline.sourceAppliedSame ? '相同' : '有差异，请查看完整 JSON'}；拓扑一致
        </p>
      )}
      {!baseline && <p>请先成功加载验证样例。</p>}
      <button disabled={busy || !baseline} onClick={inspect}>
        校验当前已应用输入
      </button>
      {result && (
        <p role="status">
          {result.inputStable ? '当前输入与已应用基准一致' : result.issues.join('；')}
        </p>
      )}
      <pre data-testid="geometry-input-results" style={{ maxHeight: 150, overflow: 'auto' }}>
        {baseline ? JSON.stringify({ ...baseline, ...result }) : ''}
      </pre>
    </details>
  )
}
