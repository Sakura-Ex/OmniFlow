import type { NetworkConfiguration } from '@/common/schemas/network.schema'
import type {
  RecipeLibraryEntry,
  RecipeLibraryHead,
  RecipeLibraryImport,
} from '@/common/types/recipeLibrary'
import type { UnitSnapshot } from '@/common/types/units'
import Dexie, { type Table } from 'dexie'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import type { Resource } from '@/common/types/resource'
import type { ValueOf } from '@/common/types/common'

/**
 *
 */
interface Project {
  id: string
  name: string
  description: string
  tags: string[]
  settings: {
    units?: UnitSnapshot
    tps: number
    default_system?: string
    default_archetype?: string
  }
  resourceRegistry: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

/**
 *
 */
interface Canvas {
  id: string
  projectId: string
  parentId: string | null
  name: string
  nodes: Node[]
  edges: Edge[]
  networkConfiguration?: NetworkConfiguration
  viewport: { x: number; y: number; zoom: number }
  createdAt: string
  updatedAt: string
}

const ProjectRecipeSource = {
  Import: 'import',
  Manual: 'manual',
} as const satisfies Record<string, string>

/**
 *
 */
type ProjectRecipeSource = ValueOf<typeof ProjectRecipeSource>

/**
 *
 */
interface ProjectRecipe {
  id: string
  projectId: string
  recipeId: string
  machineName: string
  system: string
  archetypeId: string
  durationSeconds: number
  inputs: Resource[]
  outputs: Resource[]
  sourceLibraryId: string | null
  metadata: Record<string, unknown>
  source: ProjectRecipeSource
  importRecordId?: string
  createdAt: string
  updatedAt: string
}

/**
 *
 */
interface Tag {
  id: string
  projectId: string
  name: string
  color: string
  createdAt: string
}

/**
 *
 */
interface ImportRecord {
  id: string
  projectId: string
  sourceFormat: string
  fileName: string
  fileHash: string
  recipeCount: number
  successCount: number
  errorCount: number
  errors: ImportError[]
  importedAt: string
}

/**
 *
 */
interface ImportError {
  row: number
  message: string
}

/** Named immutable document input; the file domain validates document contents on every read. */
export interface SavedScenarioRecord {
  id: string
  name: string
  createdAt: string
  document: unknown
}

/** Recovery storage remains untrusted until the file domain validates its document. */
export interface StoredDocumentRecoveryRecord {
  id: string
  createdAt: string
  updatedAt: string
  reason: 'automatic' | 'before_restore'
  revision: number
  document: unknown
}

/** Named local document; the file domain validates stored contents before use. */
export interface StoredLocalDocumentRecord {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  openedAt: string | null
  document: unknown
}

/**
 * Dexie database for the OmniFlow application.
 * Stores projects, canvases, project recipes, tags and import records.
 */
class OmniFlowDB extends Dexie {
  localDocuments!: Table<StoredLocalDocumentRecord, string>
  documentRecovery!: Table<StoredDocumentRecoveryRecord, string>
  savedScenarios!: Table<SavedScenarioRecord, string>
  recipeLibraryEntries!: Table<RecipeLibraryEntry, string>
  recipeLibraryHeads!: Table<RecipeLibraryHead, string>
  recipeLibraryImports!: Table<RecipeLibraryImport, string>
  projects!: Table<Project, string>
  canvases!: Table<Canvas, string>
  projectRecipes!: Table<ProjectRecipe, string>
  tags!: Table<Tag, string>
  importRecords!: Table<ImportRecord, string>

  /**
   *
   */
  constructor() {
    super('OmniFlow')

    this.version(1).stores({
      projects: '&id, name, *tags, updatedAt, createdAt',

      canvases: '&id, projectId, parentId, [projectId+parentId]',

      projectRecipes: [
        '&id, projectId, recipeId, machineName, system, *tags',
        'source, importRecordId',
        '[projectId+recipeId]',
      ].join(','),

      tags: '&id, projectId, [projectId+name]',
      importRecords: '&id, projectId, fileHash',
    })

    this.version(2).stores({
      recipeLibraryEntries: '&id, sourceId, recipeId, [sourceId+recipeId], createdAt',
      recipeLibraryHeads: '&key, entryId',
      recipeLibraryImports: '&id',
    })
    this.version(3).stores({ savedScenarios: '&id, name, createdAt' })
    this.version(4).stores({ documentRecovery: '&id, reason, updatedAt, createdAt' })
    this.version(5).stores({ localDocuments: '&id, name, updatedAt, openedAt' })
  }
}

/** Shared singleton instance of the OmniFlow IndexedDB database. */
export const db = new OmniFlowDB()
