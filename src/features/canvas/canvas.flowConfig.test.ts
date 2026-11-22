import { expect, it } from 'vitest'
import { nodeTypes, edgeTypes } from './canvas.flowConfig'
import { RecipeNode } from './components/nodes/RecipeNode'
import { SourceNode } from './components/nodes/SourceNode'
import { TargetNode } from './components/nodes/TargetNode'
import { SplitterNode } from './components/nodes/SplitterNode'
import { CustomEdge } from './components/CustomEdge'

it('registers every persisted node kind and the default edge with stable renderer identities', () => {
  expect(nodeTypes.recipeNode.type).toBe(RecipeNode)
  expect(nodeTypes.sourceNode.type).toBe(SourceNode)
  expect(nodeTypes.targetNode.type).toBe(TargetNode)
  expect(nodeTypes.splitterNode.type).toBe(SplitterNode)
  expect(edgeTypes.default.type).toBe(CustomEdge)
  expect(nodeTypes.recipeNode).toBe(nodeTypes.recipeNode)
  expect(edgeTypes.default).toBe(edgeTypes.default)
  expect(Object.isFrozen(nodeTypes)).toBe(true)
  expect(Object.isFrozen(edgeTypes)).toBe(true)
})
