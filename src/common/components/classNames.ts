/**
 * Join CSS class names in order, keeping composed class strings intact.
 * @param names - Class names, with empty strings and absent or inactive classes omitted.
 * @returns The class attribute value.
 */
export function classNames(...names: Array<string | false | undefined>): string {
  return names.filter(Boolean).join(' ')
}
