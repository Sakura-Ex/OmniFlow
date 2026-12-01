import type { Resource } from './resource'

/** A persisted wired branch with a required stable identity. */
type SplitterPort = Pick<
  Resource,
  'category' | 'id' | 'amount' | 'unit' | 'displayUnit' | '_uid'
> & { portId: string; routing_mode?: 'wired' }

/** Editable fixed-ratio allocation, validated by SplitterNodeDataSchema at external boundaries. */
export interface SplitterNodeData {
  input: SplitterPort
  outputs: (SplitterPort & { ratio: number })[]
  capacity: number | null
}
