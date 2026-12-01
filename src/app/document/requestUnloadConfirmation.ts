/** Request the browser's confirmation before discarding unsaved changes.
 * @param event - Cancelable navigation event dispatched by the browser.
 */
export function requestUnloadConfirmation(event: BeforeUnloadEvent): void {
  event.preventDefault()
  event.returnValue = ''
}
