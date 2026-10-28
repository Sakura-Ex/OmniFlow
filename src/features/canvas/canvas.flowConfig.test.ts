import { expect, it } from 'vitest'
import { nodeTypes, edgeTypes } from './canvas.flowConfig'
import { RecipeNode } from './components/RecipeNode'
import { SourceNode } from './components/SourceNode'
import { TargetNode } from './components/TargetNode'
import { SplitterNode } from './components/SplitterNode'
import { CustomEdge } from './components/CustomEdge'

it('registers every persisted node kind and the default edge with stable renderer identities', () => {
  expect(nodeTypes).toEqual({ recipeNode: RecipeNode, sourceNode: SourceNode, targetNode: TargetNode, splitterNode: SplitterNode })
  expect(edgeTypes).toEqual({ default: CustomEdge })
  expect(Object.isFrozen(nodeTypes)).toBe(true)
  expect(Object.isFrozen(edgeTypes)).toBe(true)
})
