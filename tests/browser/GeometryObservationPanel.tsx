import { useCallback, useLayoutEffect, useRef, useState } from 'react'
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
    json: string
    reportError?: string
  } | null>(null)
  const current = checked?.baseline === baseline ? checked : null
  const downloadUrl = useRef<string | null>(null)
  const clearDownload = useCallback(() => {
    if (downloadUrl.current !== null) {
      URL.revokeObjectURL(downloadUrl.current)
      downloadUrl.current = null
    }
  }, [])
  useLayoutEffect(() => clearDownload, [baseline, clearDownload])

  const inspect = (download: boolean) => {
    if (!baseline) return
    void run(() => {
      clearDownload()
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
      const result = { capturedAt, start, end, ...comparison }
      let json = ''
      let phase = '序列化'
      let reportError: string | undefined
      try {
        json = JSON.stringify({ ...baseline, ...result })
        if (download) {
          phase = '创建下载地址'
          downloadUrl.current = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
          phase = '触发下载'
          const link = document.createElement('a')
          link.href = downloadUrl.current
          link.download = 'geometry-input.json'
          link.hidden = true
          document.body.append(link)
          try {
            link.click()
          } finally {
            link.remove()
          }
        }
      } catch (error) {
        clearDownload()
        reportError = `输入报告${phase}失败：${String(error)}`
      }
      setChecked({ baseline, result, json, reportError })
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
      <button disabled={busy || !baseline} onClick={() => inspect(false)}>
        校验当前已应用输入
      </button>
      <button disabled={busy || !baseline} onClick={() => inspect(true)}>
        校验并下载当前输入
      </button>
      {current && (
        <p role="status">
          {current.result.inputStable
            ? '当前输入与已应用基准一致'
            : current.result.issues.join('；')}
        </p>
      )}
      {current?.reportError && <p role="alert">{current.reportError}</p>}
      <pre data-testid="geometry-input-results" style={{ maxHeight: 150, overflow: 'auto' }}>
        {current?.json ?? (baseline ? JSON.stringify(baseline) : '')}
      </pre>
    </details>
  )
}
