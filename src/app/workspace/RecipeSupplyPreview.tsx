import { useMemo } from 'react'
import { useTranslation } from '@/common/i18n'
import { parseResourceId } from '@/common/utils/resourceId'
import { graphPorts, type GraphPort } from '@/features/calculation/graphPorts'
import { resultQuantity } from '@/features/canvas/resultSummary'
import type { previewRecipeSupply } from '@/features/recipe-library/recipeSupply'

/** Present one reviewed supply plan and its eligible wired outputs.
 * @param props - Plan to display and output choice owned by the dialog.
 * @param props.preview - Detached insertion plan with compatible outputs.
 * @param props.output - Currently selected output identifier.
 * @param props.onOutputChange - Update the dialog's reviewed output choice.
 * @returns Preview quantities, added definitions and output selector.
 */
export function RecipeSupplyPreview({
  preview,
  output,
  onOutputChange,
}: {
  preview: ReturnType<typeof previewRecipeSupply>
  output: string
  onOutputChange: (output: string) => void
}) {
  const { t } = useTranslation()
  const ports = useMemo(() => {
    if (!preview.plan.nodes[0]) return []
    return graphPorts(
      preview.plan.nodes,
      { [preview.plan.nodes[0].id]: preview.plan.nodes[0].data },
      preview.plan.environment,
    )
  }, [preview])
  /** Format canonical preview flow in its own port units, including native rates.
   * @param port - A final preview port, never a solved production quantity.
   * @returns Value and physical rate unit using the preview's environment.
   */
  const portQuantity = (port: GraphPort): string => {
    const quantity = resultQuantity(port.resourceId, port.port.amount, {
      environment: preview.plan.environment,
      resources: {
        [port.resourceId]: {
          unit: port.port.displayUnit ?? port.port.unit,
          global: port.port.routing_mode === 'global',
        },
      },
    })
    return `${quantity.value} ${quantity.unit}`
  }
  return (
    <section aria-label={t('supply.preview')}>
      <h3>{t('supply.preview')}</h3>
      <p>{preview.plan.nodes[0]?.data.machine_name}</p>
      <p>{t('supply.rates')}</p>
      {(['input', 'output'] as const).map(direction => (
        <section key={direction}>
          <h4>{t(direction === 'input' ? 'library.inputs' : 'library.outputs')}</h4>
          <ul>
            {ports
              .filter(port => port.direction === direction)
              .map((port, index) => (
                <li key={port.portId}>
                  {t(direction === 'input' ? 'supply.inputPort' : 'supply.outputPort', {
                    index: index + 1,
                    resource:
                      preview.plan.registry.entries[port.resourceId]?.displayName || port.port.id,
                  })}{' '}
                  · {portQuantity(port)} ·{' '}
                  {t(port.port.routing_mode === 'global' ? 'canvas.global_bus' : 'network.wired')}
                </li>
              ))}
          </ul>
        </section>
      ))}
      <p>
        {preview.plan.globalResources.length
          ? t('library.globalBus', { resources: preview.plan.globalResources.join(', ') })
          : t('supply.noGlobal')}
      </p>
      <p>
        {preview.plan.addedUnits.length
          ? t('library.addedUnits', { units: preview.plan.addedUnits.join(', ') })
          : t('supply.noUnits')}
      </p>
      {preview.plan.adoptedTicks.map(change => (
        <p key={change.source}>{t('library.tickChange', change)}</p>
      ))}
      <label>
        {t('supply.output')}
        <select
          aria-label={t('supply.output')}
          value={output}
          onChange={event => onOutputChange(event.target.value)}
        >
          <option value="">{t('supply.chooseOutput')}</option>
          {preview.outputs.map(port => (
            <option key={port.portId} value={port.portId}>
              {t('supply.outputPort', {
                index:
                  ports
                    .filter(candidate => candidate.direction === 'output')
                    .findIndex(candidate => candidate.portId === port.portId) + 1,
                resource:
                  preview.plan.registry.entries[port.resourceId]?.displayName ||
                  parseResourceId(port.resourceId).id,
              })}
            </option>
          ))}
        </select>
      </label>
    </section>
  )
}
