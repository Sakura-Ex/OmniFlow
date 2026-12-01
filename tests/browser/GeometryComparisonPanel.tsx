import { useRef, useState, type FormEvent } from 'react'
import { errorMessage } from '../../src/common/utils/errorMessage'
import {
  compareGeometryReports,
  type GeometryComparisonRequest,
  type GeometryReportFile,
} from './node-geometry-comparison'
import { reportSha256 } from './report-sha256'
import { useReportDownload } from './report-download'

const groupLabels = { 'same-version': '同版本', before: '抽取前', after: '抽取后' }
/** Report group that receives a labeled upload control. */
type Role = keyof typeof groupLabels
/** Comparison mode selected in the report import panel. */
type Kind = GeometryComparisonRequest['kind']
/** Uploaded report and the SHA-256 of its bytes when reading and hashing succeed. */
type ImportedFile = GeometryReportFile & { reportFileSha256: string | null }
const beforeAfterRoles = ['before', 'after'] as const

/** Read and hash an uploaded report, retaining the failed phase on error. */
async function readFile(file: File): Promise<ImportedFile> {
  let phase = '读取文件'
  let reportFileSha256 = null
  try {
    const bytes = await file.arrayBuffer()
    phase = '计算文件 SHA-256'
    reportFileSha256 = await reportSha256(bytes)
    phase = '解码 UTF-8'
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { name: file.name, text, reportFileSha256 }
  } catch (error) {
    return { name: file.name, readError: `${phase}失败：${errorMessage(error)}`, reportFileSha256 }
  }
}

/** Render file and capture-condition controls for one comparison side. */
function groupInputs(role: Role) {
  return (
    <fieldset key={role}>
      <legend>{groupLabels[role]}（条件由操作者声明）</legend>
      <label>
        完整 Git 提交哈希 <input name={`${role}-ref`} />
      </label>
      <br />
      <label>
        源码 SHA-256 <input name={`${role}-sourceSha256`} />
      </label>
      <br />
      <label>
        系统缩放 (%) <input name={`${role}-osScalePercent`} type="number" step="any" />
      </label>
      <br />
      <label>
        浏览器缩放 (%) <input name={`${role}-browserZoomPercent`} type="number" step="any" />
      </label>
      <br />
      <label>
        {groupLabels[role]}的三模式报告{' '}
        <input type="file" name={`${role}-files`} multiple accept=".json,application/json" />
      </label>
    </fieldset>
  )
}

/** Read both groups from the submitted form and compare their reports. */
async function compareSelection(form: HTMLFormElement, kind: Kind) {
  const values = new FormData(form)
  /** Collect the files and declared conditions for one group. */
  const readGroup = async (role: Role) => {
    /** Read a role-prefixed field from the submitted form. */
    const read = (field: string) => String(values.get(`${role}-${field}`) ?? '')
    /** Parse a declared percentage, preserving missing input as NaN. */
    const percent = (field: string) => Number(read(field) || Number.NaN)
    const input = form.querySelector<HTMLInputElement>(`input[name="${role}-files"]`)
    return {
      declared: {
        ref: read('ref'),
        sourceSha256: read('sourceSha256'),
        osScalePercent: percent('osScalePercent'),
        browserZoomPercent: percent('browserZoomPercent'),
      },
      files: await Promise.all(Array.from(input?.files ?? [], readFile)),
    }
  }
  const [first, after] = await Promise.all([
    readGroup(kind === 'same-version' ? 'same-version' : 'before'),
    kind === 'before-after' ? readGroup('after') : undefined,
  ])
  const result = compareGeometryReports(
    after ? { kind: 'before-after', before: first, after } : { kind: 'same-version', group: first },
  )
  const filesByRole = { 'same-version': first.files, before: first.files, after: after?.files }
  return {
    ...result,
    groups: result.groups.map(group => ({
      ...group,
      files: group.files.map(file => ({
        ...file,
        reportFileSha256: filesByRole[group.role]?.[file.index]?.reportFileSha256 ?? null,
      })),
    })),
  }
}

/** Comparison outcome and evidence assembled from the panel's selection. */
type Comparison = Awaited<ReturnType<typeof compareSelection>>

/** Render the comparison outcome and its evidence. */
function ComparisonDetails({ result }: { result: Comparison }) {
  return (
    <>
      <p role="status">几何比较 · {result.status.toUpperCase()}</p>
      {result.issues.map(issue => (
        <p key={issue}>{issue}</p>
      ))}
      {result.groups.map(group => (
        <section key={group.role}>
          <h3>{groupLabels[group.role]}</h3>
          {[...group.declarationIssues, ...group.issues].map((issue, index) => (
            <p key={index}>{issue}</p>
          ))}
          <ol>
            {group.files.map(file => {
              const diagnostic = 'diagnostic' in file ? file.diagnostic : undefined
              const mode = diagnostic && 'mode' in diagnostic ? diagnostic.mode : undefined
              const fixtureSha256 =
                diagnostic && 'fixtureSha256' in diagnostic ? diagnostic.fixtureSha256 : undefined
              return (
                <li key={file.index} style={{ overflowWrap: 'anywhere' }}>
                  {file.name} {typeof mode === 'string' ? mode : ''}{' '}
                  {diagnostic?.status?.toUpperCase()}
                  <div>文件 SHA-256：{file.reportFileSha256 ?? '不可用'}</div>
                  {typeof fixtureSha256 === 'string' && (
                    <div>报告内样例 SHA-256：{fixtureSha256}</div>
                  )}
                  {file.issues.map((issue, index) => (
                    <div key={index}>{issue}</div>
                  ))}
                  {diagnostic?.issues?.map((issue, index) => (
                    <div key={index}>采集报告：{issue}</div>
                  ))}
                </li>
              )
            })}
          </ol>
        </section>
      ))}
      <section>
        <h3>模式配对</h3>
        {result.pairs.map(({ expected, actual, status, issues, differences }) => (
          <details key={`${expected.mode}-${actual.mode}`} open={status !== 'pass'}>
            <summary>
              {pairFileLabel(expected)} → {pairFileLabel(actual)} · {status.toUpperCase()}
            </summary>
            <pre style={{ maxHeight: 150, overflow: 'auto' }}>
              {JSON.stringify({ issues, differences }, null, 2)}
            </pre>
          </details>
        ))}
      </section>
    </>
  )
}

/** Label a report pair by group, display mode and source file indices. */
function pairFileLabel({ role, mode, fileIndices }: Comparison['pairs'][number]['expected']) {
  const files = fileIndices.map(index => `#${index + 1}`).join(', ')
  return `${groupLabels[role]} ${mode}${files ? ` (${files})` : ''}`
}

/** Read the selected report files and display the comparator's evidence. */
export default function GeometryComparisonPanel({
  busy,
  run,
}: {
  busy: boolean
  run: (action: () => void | Promise<void>) => Promise<void>
}) {
  const [kind, setKind] = useState<Kind>('same-version')
  const [report, setReport] = useState<{ result: Comparison; json: string } | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const { clearDownload, downloadReport } = useReportDownload()
  /** Discard the previous comparison and invalidate pending reads. */
  const invalidate = () => {
    revision.current++
    clearDownload()
    setReport(null)
    setError('')
  }
  /** Submit the current selection and publish only the current revision’s result. */
  const compare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    void run(async () => {
      invalidate()
      const started = revision.current
      setWorking(true)
      try {
        const result = await compareSelection(form, kind)
        if (started === revision.current) setReport({ result, json: JSON.stringify(result) })
      } catch (error) {
        if (started === revision.current) setError(`比较报告生成失败：${errorMessage(error)}`)
      } finally {
        setWorking(false)
      }
    })
  }
  /** Download the serialized comparison when a report is available. */
  const download = () => {
    if (!report) return
    void run(() => setError(downloadReport(report.json, 'node-geometry-comparison.json') ?? ''))
  }
  return (
    <details>
      <summary>导入报告并比较几何</summary>
      <form noValidate onSubmit={compare} onChange={invalidate}>
        <fieldset disabled={busy}>
          <label>
            比较模式{' '}
            <select value={kind} onChange={event => setKind(event.target.value as Kind)}>
              <option value="same-version">同版本三模式</option>
              <option value="before-after">抽取前后同模式</option>
            </select>
          </label>
          {kind === 'same-version'
            ? groupInputs('same-version')
            : beforeAfterRoles.map(groupInputs)}
          <button type="submit">比较几何</button>
        </fieldset>
      </form>
      {working && <p role="status">正在读取并比较几何报告…</p>}
      {report && <ComparisonDetails result={report.result} />}
      <button disabled={busy || !report} onClick={download}>
        下载比较报告
      </button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <details>
          <summary>比较报告 JSON</summary>
          <pre
            data-testid="geometry-comparison-results"
            style={{ maxHeight: 150, overflow: 'auto' }}
          >
            {report.json}
          </pre>
        </details>
      )}
    </details>
  )
}
