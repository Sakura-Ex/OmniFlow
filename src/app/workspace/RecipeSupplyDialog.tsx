import { useEffect, useMemo, useRef, useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { Combobox } from '@/common/components/Combobox'
import { useTranslation } from '@/common/i18n'
import { parseResourceId } from '@/common/utils/resourceId'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import {
  readRecipeLibrary,
  currentLibraryEntries,
  type RecipeLibrarySnapshot,
} from '@/features/recipe-library/library'
import {
  buildRecipeProducerCatalog,
  filterRecipeProducers,
} from '@/features/recipe-library/recipeProducers'
import {
  getRecipeSupplyTarget,
  previewRecipeSupply,
  connectRecipeSupply,
  type RecipeSupplyAddress,
} from '@/features/recipe-library/recipeSupply'
import type { RecipeInstantiationPlan } from '@/features/recipe-library/instantiation'
import { graphPorts, type GraphPort } from '@/features/calculation/graphPorts'
import { resultQuantity } from '@/features/canvas/resultSummary'
import styles from './ConstraintTrialDialog.module.css'

/** Review exactly one upstream recipe and one explicit wired output before inserting either.
 * @param props - Existing input address and application library-insertion transaction.
 * @param props.address - Persistent target input identity, rechecked by the supply domain.
 * @param props.getPosition - Current insertion origin owned by the canvas.
 * @param props.onInstantiate - Existing guarded, asynchronous library-head and history commit path.
 * @param props.onClose - Close without modifying the document.
 * @returns A single-step supplier picker; candidates do not prove production feasibility.
 */
export function RecipeSupplyDialog({
  address,
  getPosition,
  onInstantiate,
  onClose,
}: {
  address: RecipeSupplyAddress
  /** Read the canvas position for inserting a recipe library plan. */
  getPosition: () => { x: number; y: number }
  /**
   * Insert the chosen recipe supply plan into the current document.
   * @param plan - Plan selected in the supply dialog.
   * @returns Promise that settles after the insertion request.
   */
  onInstantiate: (plan: RecipeInstantiationPlan) => Promise<void>
  /** Close the recipe supply dialog. */
  onClose: () => void
}) {
  const { t } = useTranslation()
  const lifetime = useRef({ active: false, busy: false })
  const [library, setLibrary] = useState<RecipeLibrarySnapshot>({ entries: [], heads: [] })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState('')
  const [adoptTicks, setAdoptTicks] = useState(false)
  const [preview, setPreview] = useState<ReturnType<typeof previewRecipeSupply> | null>(null)
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  // These subscriptions keep the domain's current target validation live while the modal is open.
  const nodes = useCanvasStore(state => state.nodes),
    recipes = useRecipeStore(state => state.recipes)
  useCanvasStore(state => state.edges)
  useCanvasStore(state => state.networkConfiguration)
  const environment = useSettingsStore(state => state.units)
  const entries = useGlobalResourceTable(state => state.entries)
  const target = (() => {
    try {
      return { port: getRecipeSupplyTarget(address), error: '' }
    } catch (failure) {
      return { port: null, error: failure instanceof Error ? failure.message : String(failure) }
    }
  })()
  useEffect(() => {
    const state = lifetime.current
    let cancelled = false
    state.active = true
    void readRecipeLibrary().then(
      value => {
        if (!cancelled && state.active) {
          setLibrary(value)
          setLoading(false)
        }
      },
      (failure: unknown) => {
        if (!cancelled && state.active) {
          setError(String(failure))
          setLoading(false)
        }
      },
    )
    return () => {
      cancelled = true
      state.active = false
    }
  }, [])
  // Reads and insertion remain owner-managed; loading alone does not block dismissal.
  const { ref: dialog, onCancel } = useModalDialog({
    /**
     * Close the supply dialog through its current cancellation rules.
     * @returns {void}
     */
    onRequestClose: () => close(),
  })
  const targetResource = target.port?.resourceId
  const catalog = useMemo(() => {
    try {
      const current = currentLibraryEntries(library),
        producers = buildRecipeProducerCatalog(current)
      return { entries: current, producers, error: '' }
    } catch (failure) {
      return {
        entries: [],
        producers: null,
        error: failure instanceof Error ? failure.message : String(failure),
      }
    }
  }, [library])
  const candidates =
    targetResource && catalog.producers
      ? filterRecipeProducers(catalog.entries, catalog.producers, '', targetResource)
      : []
  const selectedEntry = candidates.find(entry => entry.id === selected)
  const ports = useMemo(() => {
    if (!preview?.plan.nodes[0]) return []
    return graphPorts(
      preview.plan.nodes,
      { [preview.plan.nodes[0].id]: preview.plan.nodes[0].data },
      preview.plan.environment,
    )
  }, [preview])
  /**
   * Run an asynchronous supply dialog action and report its status.
   * @param action - Planning or insertion action.
   * @returns Promise that settles after running the action and updating dialog status.
   */
  const run = async (action: () => Promise<void>) => {
    const state = lifetime.current
    if (state.busy) return
    state.busy = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      if (state.active) setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      state.busy = false
      if (state.active) setBusy(false)
    }
  }
  /**
   * Build a recipe supply plan from the current selections.
   * @returns {void}
   */
  const generate = () =>
    void run(async () => {
      setPreview(null)
      setOutput('')
      const current = await readRecipeLibrary()
      if (!lifetime.current.active) return
      setLibrary(current)
      const entry = currentLibraryEntries(current).find(candidate => candidate.id === selected)
      if (!entry) throw new Error(t('library.outdatedSelection'))
      const result = previewRecipeSupply(entry, address, getPosition(), adoptTicks)
      setPreview(result)
      setOutput(result.outputs.length === 1 ? result.outputs[0].portId : '')
    })
  /**
   * Connect the chosen plan output to the target port and insert the plan.
   * @returns {void}
   */
  const apply = () =>
    void run(async () => {
      if (!preview || !output || !preview.outputs.some(port => port.portId === output))
        throw new Error(t('supply.chooseOutput'))
      const plan = connectRecipeSupply(preview.plan, address, output)
      await onInstantiate(plan)
      if (lifetime.current.active) onClose()
    })
  /** Dismiss the recipe supply dialog. */
  const close = () => {
    if (!lifetime.current.busy) onClose()
  }
  const resourceName = target.port
    ? entries[target.port.resourceId]?.displayName || parseResourceId(target.port.resourceId).id
    : ''
  const targetName =
    recipes[address.nodeId]?.machine_name ||
    nodes.find(node => node.id === address.nodeId)?.data.label ||
    t('supply.targetFallback')
  /** Format canonical preview flow in its own port units, including native rates.
   * @param port - A final preview port, never a solved production quantity.
   * @returns Value and physical rate unit using the preview's environment.
   */
  const portQuantity = (port: GraphPort): string => {
    if (!preview) return ''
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
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="recipe-supply-title"
      onCancel={onCancel}
    >
      <h2 id="recipe-supply-title">{t('supply.title')}</h2>
      <p>{t('supply.scope')}</p>
      <p>{t('supply.target', { resource: resourceName, node: targetName })}</p>
      {(error || target.error || catalog.error) && (
        <p role="alert">{error || target.error || catalog.error}</p>
      )}
      {(loading || busy) && <p role="status">{t('library.working')}</p>}
      <fieldset disabled={busy || loading}>
        <label>
          {t('supply.candidate')}
          <Combobox
            aria-label={t('supply.candidate')}
            value={selected}
            onChange={value => {
              setSelected(value)
              setPreview(null)
              setOutput('')
              setError('')
            }}
            options={[
              { value: '', label: t('supply.chooseCandidate') },
              ...candidates.map(entry => ({
                value: entry.id,
                label: `${entry.name} · ${entry.recipeId} · ${entry.sourceName ?? entry.sourceId}`,
              })),
            ]}
          />
        </label>
        {!loading && !candidates.length && <p>{t('supply.noCandidates')}</p>}
        {catalog.producers && catalog.producers.unavailable.length > 0 && (
          <p>
            {t('library.unavailableProducers', { count: catalog.producers.unavailable.length })}
          </p>
        )}
        {selectedEntry && (
          <p>
            {t('supply.ticks', {
              source: selectedEntry.environment.ticksPerSecond,
              target: environment.ticksPerSecond,
            })}
          </p>
        )}
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={adoptTicks}
            onChange={event => {
              setAdoptTicks(event.target.checked)
              setPreview(null)
              setOutput('')
            }}
          />
          {t('library.adoptTicks')}
        </label>
        <button type="button" disabled={!selectedEntry || !target.port} onClick={generate}>
          {t('library.previewNodes')}
        </button>
        <button
          type="button"
          onClick={() =>
            void run(async () => {
              const current = await readRecipeLibrary()
              if (lifetime.current.active) {
                setLibrary(current)
                setPreview(null)
                setOutput('')
                setLoading(false)
              }
            })
          }
        >
          {t('library.reload')}
        </button>
        {preview && (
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
                            preview.plan.registry.entries[port.resourceId]?.displayName ||
                            port.port.id,
                        })}{' '}
                        · {portQuantity(port)} ·{' '}
                        {t(
                          port.port.routing_mode === 'global'
                            ? 'canvas.global_bus'
                            : 'network.wired',
                        )}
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
                onChange={event => setOutput(event.target.value)}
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
        )}
      </fieldset>
      <footer>
        <button disabled={busy} onClick={close}>
          {t('common.close')}
        </button>
        <button
          disabled={
            busy ||
            loading ||
            !target.port ||
            !preview?.outputs.some(port => port.portId === output)
          }
          onClick={apply}
        >
          {t('supply.addConnect')}
        </button>
      </footer>
    </dialog>
  )
}
