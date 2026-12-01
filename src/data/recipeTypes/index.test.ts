import { expect, it } from 'vitest'
import { deriveFixedUtilities, getRecipeTypeDefinition, getUtilityDefForResource } from './index'

it('resolves generated fixed utilities using the registered local identity', () => {
  const recipeType = getRecipeTypeDefinition('gt_electric')
  const { utilityInputs } = deriveFixedUtilities(recipeType, { eu_per_tick: 32 })
  expect(utilityInputs).toHaveLength(1)
  for (const { port, definition } of utilityInputs) {
    expect(getUtilityDefForResource(port, recipeType.id)).toBe(definition)
    expect(getUtilityDefForResource({ ...port, _uid: undefined }, recipeType.id)).toBeNull()
    expect(getUtilityDefForResource({ ...port, _uid: 'utility-' }, recipeType.id)).toBeNull()
    expect(getUtilityDefForResource({ ...port, _uid: 'utility-unknown' }, recipeType.id)).toBeNull()
    expect(
      getUtilityDefForResource({ ...port, _uid: 'utility-constructor' }, recipeType.id),
    ).toBeNull()
    expect(getUtilityDefForResource({ ...port, _uid: 'other-gt_energy' }, recipeType.id)).toBeNull()
  }
})
