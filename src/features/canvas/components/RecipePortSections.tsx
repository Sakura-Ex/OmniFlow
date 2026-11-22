import { Fragment } from 'react'
import { t } from '@/common/i18n'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import type { RecipeCardPort, useRecipeCardPorts } from './useRecipeCardPorts'
import { NodeResourceLayout } from './nodes/NodeFrame'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import type { ResourceIo } from '@/common/types/resource'
import { classNames } from '@/common/components/classNames'
import styles from './RecipeNode.module.css'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { NodeCategoryHeading } from './nodes/NodeResource'
import { RecipePortRow } from './RecipePortRow'

/** Group one direction's ports by their displayed category.
 * @param props - Resolved ports and their card presentation.
 * @param props.resources - Ports in their computed order.
 * @param props.direction - Flow direction for each handle.
 * @param props.mode - Canvas display density.
 * @returns Category headings and port rows, or an empty list item.
 */
function RecipePortList({
  resources,
  direction,
  mode,
}: {
  resources: RecipeCardPort[]
  direction: ResourceIo
  mode: NodeDisplayMode
}) {
  return (
    <ul className={styles.ports}>
      {groupPortsByCategory(resources).map((entry, index, grouped) => {
        const { portId, definition: category } = entry
        const previous = grouped[index - 1]
        const startsCategory = previous && previous.category !== entry.category
        return (
          <Fragment key={portId}>
            {(!previous || startsCategory) && (
              <NodeCategoryHeading
                label={categoryDisplayName(category.id, category.displayName)}
                color={category.themeColor}
                separated={Boolean(startsCategory)}
              />
            )}
            <RecipePortRow entry={entry} mode={mode} direction={direction} />
          </Fragment>
        )
      })}
      {!resources.length && <li className={styles.empty}>{t('canvas.none')}</li>}
    </ul>
  )
}

/** Show material flow and the utility columns used by the recipe.
 * @param props - Recipe port groups and their card presentation.
 * @param props.ports - Material and utility flows resolved for the card.
 * @param props.mode - Canvas display density.
 * @returns Paired input and output sections in their card order.
 */
export function RecipePortSections({
  ports,
  mode,
}: {
  ports: ReturnType<typeof useRecipeCardPorts>
  mode: NodeDisplayMode
}) {
  const hasUtilities = ports.utilityInputs.length > 0 || ports.utilityOutputs.length > 0
  return (
    <>
      <NodeResourceLayout className={styles.flowGroup}>
        <section className={styles.inputSection}>
          <h3>{t('canvas.inputs')}</h3>
          <RecipePortList resources={ports.inputs} direction="input" mode={mode} />
        </section>
        <section className={styles.outputSection}>
          <h3>{t('canvas.outputs')}</h3>
          <RecipePortList resources={ports.outputs} direction="output" mode={mode} />
        </section>
      </NodeResourceLayout>
      {hasUtilities && (
        <NodeResourceLayout className={classNames(styles.flowGroup, styles.utilities)}>
          <section className={styles.inputSection}>
            <h3>{t('canvas.utility_inputs')}</h3>
            <RecipePortList resources={ports.utilityInputs} direction="input" mode={mode} />
          </section>
          <section className={styles.outputSection}>
            <h3>{t('canvas.utility_outputs')}</h3>
            <RecipePortList resources={ports.utilityOutputs} direction="output" mode={mode} />
          </section>
        </NodeResourceLayout>
      )}
    </>
  )
}
