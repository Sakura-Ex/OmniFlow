import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const importedDocument = fileURLToPath(
  new URL('../../fixtures/documents/scenario-applied.json', import.meta.url),
)

const menuTrigger = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const menuAction = (page: Page, name: string | RegExp) =>
  page.getByRole('menu').getByRole('menuitem', { name })
const summary = (page: Page) => page.getByRole('complementary', { name: 'Core results' })
const demand = (page: Page) =>
  page.getByTestId('rf__node-target-1').getByRole('textbox', { name: /Demand \(minimum\)/ })

async function selectCommand(
  page: Page,
  menu: 'File' | 'Edit' | 'Help' | 'Add',
  name: string | RegExp,
) {
  await menuTrigger(page, menu).click()
  await menuAction(page, name).click()
}

async function expectGraph(page: Page, nodes: number, edges: number) {
  await expect(page.getByTestId(/^rf__node-/)).toHaveCount(nodes)
  await expect(page.getByTestId(/^rf__edge-/)).toHaveCount(edges)
}

async function expectVerifiedMachines(page: Page, count: number) {
  await expect(summary(page).getByRole('status')).toHaveText('Verified optimum')
  await expect(
    summary(page).getByText(`Installed machines ${count}`, { exact: true }),
  ).toBeVisible()
}

async function changeDemand(page: Page, value: string) {
  const field = demand(page)
  await expect(field).toHaveValue('10')
  await field.fill(value)
  await field.press('Enter')
  await expect(field).toHaveValue(value)
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('omniflow.ui.locale', 'en'))
  await page.goto('/')
})

test('automatically calculates the starter production line', async ({ page }) => {
  await expectGraph(page, 8, 7)
  await expectVerifiedMachines(page, 13)
})

test('retains the outdated result until the edited demand is recalculated', async ({ page }) => {
  await expectVerifiedMachines(page, 13)
  await changeDemand(page, '5')
  await expect(summary(page).getByRole('status')).toContainText('Previous result · Outdated')
  await expect(summary(page).getByText('Installed machines 13', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Calculate', exact: true }).click()
  await expectVerifiedMachines(page, 7)
})

test('opens a saved named production line from recents after starting a new line', async ({
  page,
}) => {
  const name = 'Edited starter line'
  await changeDemand(page, '5')
  await selectCommand(page, 'File', 'Save as…')
  const save = page.getByRole('dialog', { name: 'Save as' })
  await save.getByRole('textbox', { name: 'Production-line name' }).fill(name)
  await save.getByRole('button', { name: 'Save copy' }).click()
  await expect(save).toBeHidden()
  await expect(page.getByTitle(name, { exact: true })).toBeVisible()

  await selectCommand(page, 'File', /^New$/)
  await expectGraph(page, 0, 0)
  await expect(page.getByTitle(name, { exact: true })).toBeHidden()

  await selectCommand(page, 'File', 'Open recent')
  const recent = page.getByRole('dialog', { name: 'Recent documents' })
  const option = recent.getByRole('option', { name: /^1\. Edited starter line · / })
  await expect(option).toBeAttached()
  await recent.getByRole('combobox').selectOption({ label: await option.innerText() })
  await recent.getByRole('button', { name: 'Open selected production line' }).click()
  await expect(recent).toBeHidden()
  await expect(page.getByTitle(name, { exact: true })).toBeVisible()
  await expectGraph(page, 8, 7)
  await expect(demand(page)).toHaveValue('5')
})

test('closes a native modal with Escape and restores focus to its trigger', async ({ page }) => {
  await selectCommand(page, 'Help', 'Keyboard shortcuts')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog.and(page.locator('dialog:modal'))).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(menuTrigger(page, 'Help')).toBeFocused()
})

test('imports a fixture, resets history and undoes and redoes a scenario application', async ({
  page,
}) => {
  await expectGraph(page, 8, 7)
  await changeDemand(page, '5')
  await menuTrigger(page, 'Edit').click()
  await expect(menuAction(page, /^Undo\b/)).toBeEnabled()
  await page.keyboard.press('Escape')

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    selectCommand(page, 'File', 'Import…'),
  ])
  const confirmed = page.waitForEvent('dialog').then(async dialog => {
    await dialog.accept()
    expect(dialog.type()).toBe('confirm')
    expect(dialog.message()).toBe(
      'This production line has unsaved changes. Discard them and continue?',
    )
  })
  await Promise.all([chooser.setFiles(importedDocument), confirmed])
  await expectGraph(page, 4, 3)
  await expect(page.getByTestId('rf__node-reservoir')).toBeVisible()
  await expect(page.getByTestId('rf__edge-reservoir-level')).toBeAttached()
  await menuTrigger(page, 'Edit').click()
  await expect(menuAction(page, /^Undo\b/)).toBeDisabled()
  await expect(menuAction(page, /^Redo\b/)).toBeDisabled()
  await page.keyboard.press('Escape')

  await selectCommand(page, 'File', 'Scenarios')
  const scenarios = page.getByRole('dialog', { name: 'Scenarios' })
  const name = 'Imported production line'
  await scenarios.getByRole('textbox', { name: 'Scenario name' }).fill(name)
  await scenarios.getByRole('button', { name: 'Save current scenario' }).click()
  await expect(scenarios.getByRole('status')).toHaveText(`Saved scenario: ${name}`)
  await scenarios.getByRole('button', { name: 'Close' }).click()

  await selectCommand(page, 'Add', 'Source node')
  await expectGraph(page, 5, 3)
  await selectCommand(page, 'File', 'Scenarios')
  const candidate = scenarios.getByRole('combobox', { name: 'Candidate' })
  const option = candidate.getByRole('option', { name: /^Imported production line · / })
  await expect(option).toBeAttached()
  await candidate.selectOption({ label: await option.innerText() })
  await scenarios.getByRole('button', { name: 'Apply candidate to canvas' }).click()
  await expect(scenarios).toBeHidden()
  await expectGraph(page, 4, 3)

  await selectCommand(page, 'Edit', /^Undo\b/)
  await expectGraph(page, 5, 3)
  await selectCommand(page, 'Edit', /^Redo\b/)
  await expectGraph(page, 4, 3)
  await expect(page.getByTestId('rf__node-reservoir')).toBeVisible()
})
