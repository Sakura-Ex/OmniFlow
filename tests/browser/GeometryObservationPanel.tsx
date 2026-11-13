import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PersistedCanvasDocument } from '../../src/features/file-io/canvasDocument'
import {
  checkGeometryInput,
  geometryInputSnapshot,
  type GeometryBaseline,
  type GeometryInputSnapshot,
} from './geometry-input'
import { stableNodeGeometry } from './geometry-frames'

interface InputObservation {
  capturedAt: string
  inputStable: boolean
  issues: string[]
  start?: GeometryInputSnapshot
  end?: GeometryInputSnapshot
}

function inputSample(
  capture: () => PersistedCanvasDocument,
  name: 'start' | 'end',
  issues: string[],
) {
  let phase = 'capture'
  try {
    const document = capture()
    phase = 'snapshot'
    return geometryInputSnapshot(document)
  } catch (error) {
    issues.push(`${name} ${phase}: ${String(error)}`)
  }
}

/** Check current inputs and collect geometry from the mounted canvas. */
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
  const [measurement, setMeasurement] = useState<{
    baseline: GeometryBaseline
    status: string
    json: string
    reportError?: string
  } | null>(null)
  const measured = measurement?.baseline === baseline ? measurement : null
  const downloadUrl = useRef<string | null>(null)
  const clearDownload = useCallback(() => {
    if (downloadUrl.current !== null) {
      URL.revokeObjectURL(downloadUrl.current)
      downloadUrl.current = null
    }
  }, [])
  useLayoutEffect(() => clearDownload, [baseline, clearDownload])

  const downloadReport = (json: string, filename: string) => {
    let phase = '创建下载地址'
    try {
      downloadUrl.current = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      phase = '触发下载'
      const link = document.createElement('a')
      link.href = downloadUrl.current
      link.download = filename
      link.hidden = true
      document.body.append(link)
      try {
        link.click()
      } finally {
        link.remove()
      }
    } catch (error) {
      clearDownload()
      return `${phase}失败：${String(error)}`
    }
  }

  const inspect = (download: boolean) => {
    if (!baseline) return
    void run(() => {
      clearDownload()
      const capturedAt = new Date().toISOString()
      const issues: string[] = []
      const start = inputSample(capture, 'start', issues)
      const end = inputSample(capture, 'end', issues)
      const comparison =
        start && end
          ? checkGeometryInput(baseline, start, end)
          : {
              inputStable: false,
              issues,
            }
      const result = { capturedAt, start, end, ...comparison }
      let json = ''
      let reportError: string | undefined
      try {
        json = JSON.stringify({ ...baseline, ...result })
        if (download) {
          const issue = downloadReport(json, 'geometry-input.json')
          if (issue) reportError = `输入报告${issue}`
        }
      } catch (error) {
        reportError = `输入报告序列化失败：${String(error)}`
      }
      setChecked({ baseline, result, json, reportError })
    })
  }

  const collect = () => {
    if (!baseline) return
    void run(async () => {
      clearDownload()
      setMeasurement({ baseline, status: '正在采集几何…', json: '' })
      const startedAt = new Date().toISOString()
      const issues: string[] = []
      const start = inputSample(capture, 'start', issues)
      const observed: Awaited<ReturnType<typeof stableNodeGeometry>> =
        start?.normalizedDocumentKey === baseline.appliedKey
          ? await stableNodeGeometry(document, start)
          : { framesObserved: 0 }
      const end = inputSample(capture, 'end', issues)
      if (start && end) issues.push(...checkGeometryInput(baseline, start, end).issues)
      else if (start && start.normalizedDocumentKey !== baseline.appliedKey)
        issues.push('start: Current input differs from the applied baseline')
      else if (end && end.normalizedDocumentKey !== baseline.appliedKey)
        issues.push('end: Current input differs from the applied baseline')
      const { issue, frame, ...sampling } = observed
      if (issue) issues.push(issue)
      const report = {
        schemaVersion: 1,
        measurementVersion: 1,
        name: baseline.name,
        sha256: baseline.sha256,
        startedAt,
        completedAt: new Date().toISOString(),
        status: frame && issues.length === 0 ? 'pass' : 'fail',
        issues,
        start,
        end,
        ...sampling,
        frame,
      }
      const counts = frame?.nodes.reduce((sum, node) => sum + node.anchors.length, 0)
      const status =
        report.status === 'pass'
          ? `几何采集通过 · ${frame?.mode} · ${frame?.nodes.length} 个节点，${counts} 个端口`
          : `几何采集失败 · ${issues.join('；')}`
      try {
        setMeasurement({ baseline, status, json: JSON.stringify(report) })
      } catch (error) {
        setMeasurement({
          baseline,
          status,
          json: '',
          reportError: `几何报告序列化失败：${String(error)}`,
        })
      }
    })
  }

  const downloadMeasurement = () => {
    if (!measured?.json) return
    void run(() => {
      clearDownload()
      const issue = downloadReport(measured.json, 'node-geometry.json')
      setMeasurement({ ...measured, reportError: issue && `几何报告${issue}` })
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
      <button disabled={busy || !baseline} onClick={collect}>
        采集当前模式几何
      </button>
      <button disabled={busy || !measured?.json} onClick={downloadMeasurement}>
        下载几何报告
      </button>
      {measured && <p role="status">{measured.status}</p>}
      {measured?.reportError && <p role="alert">{measured.reportError}</p>}
      <pre data-testid="node-geometry-results" style={{ maxHeight: 150, overflow: 'auto' }}>
        {measured?.json}
      </pre>
    </details>
  )
}
