import { getLocale, type Locale } from './index'
import { domainEn, domainZhCN, type DomainMessageKey } from './domainMessages'

/** One bidirectional diagnostic template matcher. */
type MessagePattern = { key: DomainMessageKey; pattern: RegExp }
/** A file warning retains the edge identity independently of any display delimiters it contains. */
type EdgeRepairWarning = { key: 'domain.migrationEdge'; value: string; detail: string }

/**
 * Escape regular expression metacharacters in a diagnostic string fragment.
 * @param value - Literal fragment to match.
 * @returns Escaped fragment safe to include in a regular expression.
 */
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const keys = Object.keys(domainZhCN) as DomainMessageKey[]
const exact = new Map<string, DomainMessageKey>()
const patterns: MessagePattern[] = []
const placeholder = /\{[a-zA-Z]+\}/g

// These are presentation aliases only; response status fields remain unchanged.
for (const [source, key] of Object.entries({
  success: 'domain.success',
  infeasible: 'domain.infeasible',
  unbounded: 'domain.unbounded',
  limit_reached: 'domain.limitReached',
  solver_error: 'domain.solverError',
  invalid_model: 'domain.invalidModel',
} as const))
  exact.set(source, key)

for (const key of keys)
  for (const catalog of [domainZhCN, domainEn]) {
    const template = catalog[key]
    let cursor = 0
    let expression = ''
    for (const match of template.matchAll(placeholder)) {
      const name = match[0].slice(1, -1)
      // The offset distinguishes repeated fields while preserving capture order.
      expression +=
        escapePattern(template.slice(cursor, match.index)) +
        '(?<' +
        name +
        cursor.toString() +
        '>.+?)'
      cursor = match.index + match[0].length
    }
    if (cursor === 0) exact.set(template, key)
    else
      patterns.push({
        key,
        pattern: new RegExp('^' + expression + escapePattern(template.slice(cursor)) + '$'),
      })
  }

/** Translate recognized domain text without changing quantities or identities.
 * @param message - Diagnostic text, or a file warning with its original edge identity and display detail.
 * @param language - Selected presentation language.
 * @returns Localized known diagnostics; unknown backend details remain unchanged.
 */
export function translateDiagnostic(
  message: string | EdgeRepairWarning,
  language: Locale = getLocale(),
): string {
  if (typeof message === 'string') return translate(message, language, 0)

  const catalog = language === 'en' ? domainEn : domainZhCN
  return catalog[message.key].replace(/\{(value|detail)\}/g, (_, name) =>
    name === 'value' ? message.value : message.detail,
  )
}

/** Match only known complete messages, then preserve their surrounding diagnostic context.
 * @param message - Diagnostic text or a located diagnostic wrapper.
 * @param language - Selected presentation language.
 * @param depth - Bounded recursion for nested diagnostic wrappers.
 * @returns Translated text with raw domain identity fragments preserved.
 */
function translate(message: string, language: Locale, depth: number): string {
  if (depth > 8 || !message) return message
  const catalog = language === 'en' ? domainEn : domainZhCN
  const key = exact.get(message)
  if (key) return catalog[key]
  for (const { key, pattern } of patterns) {
    const groups = pattern.exec(message)?.groups
    if (!groups) continue
    const values = new Map<string, string>()
    for (const [group, value] of Object.entries(groups)) {
      const name = group.replace(/\d+$/, '')
      values.set(
        '{' + name + '}',
        name === 'detail' || name === 'status' ? translate(value, language, depth + 1) : value,
      )
    }
    return catalog[key]
      .split(/(\{[a-zA-Z]+\})/g)
      .map(part => values.get(part) ?? part)
      .join('')
  }

  // Zod errors retain their paths, codes and input values; only messages are display text.
  if (message.trimStart().startsWith('[')) {
    try {
      const issues: unknown = JSON.parse(message)
      if (
        Array.isArray(issues) &&
        issues.length &&
        issues.every(
          (issue: unknown): issue is { message: string; path: unknown[] } =>
            issue !== null &&
            typeof issue === 'object' &&
            'message' in issue &&
            typeof issue.message === 'string' &&
            'path' in issue &&
            Array.isArray(issue.path),
        )
      ) {
        let changed = false
        const localized = []
        for (const issue of issues) {
          const translated = translate(issue.message, language, depth + 1)
          if (translated !== issue.message) changed = true
          localized.push({ ...issue, message: translated })
        }
        return changed ? JSON.stringify(localized, null, 2) : message
      }
    } catch {
      // A port address or arbitrary backend detail is not a validation issue list.
    }
  }
  if (message.includes('\n'))
    return message
      .split('\n')
      .map(line => translate(line, language, depth + 1))
      .join('\n')
  if (message.includes('; '))
    return message
      .split('; ')
      .map(part => translate(part, language, depth + 1))
      .join('; ')
  const [, rawPrefix, , rawDetail] = /^(.*?)(: |：)(.+)$/.exec(message) ?? []
  if (rawPrefix !== undefined && rawDetail !== undefined) {
    const detail = translate(rawDetail, language, depth + 1)
    const prefix = translate(rawPrefix, language, depth + 1)
    if (detail !== rawDetail || prefix !== rawPrefix) return `${prefix}: ${detail}`
  }
  return message.replace(
    /^(.*?) — (.+)$/,
    (_, location: string, detail: string) =>
      `${location} — ${translate(detail, language, depth + 1)}`,
  )
}
