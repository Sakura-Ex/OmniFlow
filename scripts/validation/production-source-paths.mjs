/** Identify directory segments excluded from production source analysis. */
export const excludedPath = file =>
  file
    .split('/')
    .some(part =>
      [
        '',
        '.',
        '..',
        'tests',
        'test',
        'specs',
        '__tests__',
        'generated',
        '__generated__',
        'fixtures',
      ].includes(part),
    ) || /^src\/common\/i18n(?:\/|$)/.test(file)

/** Match eligible TypeScript implementation paths below src. */
export function isSource(file) {
  return (
    file.startsWith('src/') &&
    /\.tsx?$/.test(file) &&
    !excludedPath(file) &&
    !file.includes('\\') &&
    !/\.(test|spec|generated)\.|\.d\.tsx?$/.test(file)
  )
}
