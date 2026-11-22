import { availableParallelism } from 'node:os'

/** Derive the test process budget from available logical parallelism. */
export function testExecutionBudget(logicalParallelism = availableParallelism()) {
  if (!Number.isSafeInteger(logicalParallelism) || logicalParallelism < 1)
    throw new Error('Invalid available CPU parallelism')
  // Source/jsdom startup and nested compiler/Git/Python tools need separate caps.
  return {
    availableParallelism: logicalParallelism,
    sourceMaxWorkers: Math.min(4, logicalParallelism),
    infrastructureMaxWorkers: Math.min(2, logicalParallelism),
  }
}
