import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const helper = fileURLToPath(new URL('./python-coverage-helper.py', import.meta.url))
/** Invoke the isolated Python helper and parse its JSON response. */
export const pythonHelper = (python, request) =>
  JSON.parse(
    execFileSync(python, ['-I', helper], { input: JSON.stringify(request), encoding: 'utf8' }),
  )
/** Reject malformed Python coverage evidence. */
const fail = message => {
  throw new Error(message)
}
/** Initialize zero line and branch coverage totals. */
const empty = () => ({ lines: { total: 0, covered: 0 }, branches: { total: 0, covered: 0 } })
/** Validate coverage.py records and count covered lines and arcs in scope. */
export function measurePythonFile(record, changed, sourcePath, python) {
  /** Validate and index positive source line numbers. */
  const lines = (values, name) => {
    if (
      !Array.isArray(values) ||
      values.some(value => !Number.isSafeInteger(value) || value <= 0) ||
      new Set(values).size !== values.length
    )
      fail(`Invalid Python ${name}`)
    return values
  }
  const executed = lines(record.executed_lines, 'executed lines')
  const missing = lines(record.missing_lines, 'missing lines')
  const excluded = lines(record.excluded_lines, 'excluded lines')
  const executable = [...executed, ...missing]
  if (
    new Set(executable).size !== executable.length ||
    excluded.some(line => executable.includes(line))
  )
    fail('Overlapping Python executable lines')
  /** Validate and index branch endpoint pairs. */
  const arcs = values => {
    if (
      !Array.isArray(values) ||
      values.some(
        arc =>
          !Array.isArray(arc) ||
          arc.length !== 2 ||
          !Number.isSafeInteger(arc[0]) ||
          arc[0] <= 0 ||
          !Number.isSafeInteger(arc[1]) ||
          arc[1] === 0 ||
          !executable.includes(arc[0]),
      )
    )
      fail('Invalid Python branch arcs')
    return values
  }
  const hitArcs = arcs(record.executed_branches)
  const missArcs = arcs(record.missing_branches)
  const allArcs = [...hitArcs, ...missArcs]
  if (new Set(allArcs.map(arc => arc.join(','))).size !== allArcs.length)
    fail('Duplicate/overlapping Python branch arcs')
  const summary = record.summary
  for (const [name, expected] of Object.entries({
    num_statements: executable.length,
    covered_lines: executed.length,
    missing_lines: missing.length,
    excluded_lines: excluded.length,
    num_branches: allArcs.length,
    covered_branches: hitArcs.length,
    missing_branches: missArcs.length,
  })) {
    if (!Number.isSafeInteger(summary?.[name]) || summary[name] !== expected)
      fail(`Inconsistent Python summary ${name}`)
  }
  const mapping =
    changed === null
      ? { lines: executable, fallback: null }
      : pythonHelper(python, {
          mode: 'locations',
          source: fs.readFileSync(sourcePath, 'utf8'),
          executable,
          changed: [...changed],
        })
  const affected = new Set(mapping.lines)
  const all = empty()
  const diff = empty()
  const uncovered = []
  all.lines = { total: executable.length, covered: executed.length }
  all.branches = { total: allArcs.length, covered: hitArcs.length }
  for (const line of executable)
    if (affected.has(line)) {
      diff.lines.total++
      diff.lines.covered += Number(executed.includes(line))
      if (missing.includes(line)) uncovered.push({ metric: 'lines', line })
    }
  for (const arc of allArcs)
    if (affected.has(arc[0])) {
      const covered = hitArcs.includes(arc)
      diff.branches.total++
      diff.branches.covered += Number(covered)
      if (!covered) uncovered.push({ metric: 'branches', from: arc[0], to: arc[1] })
    }
  return { all, diff, uncovered, fallback: mapping.fallback }
}
