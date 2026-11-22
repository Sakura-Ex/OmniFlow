# Docstring conventions

Use English for code documentation. Keep the contract beside the declaration so editors show it on hover and callers can find it before reading the implementation.

## Write Useful Contracts

Document named functions, methods and classes, including local helpers, named callbacks, fixture builders and test doubles. For Python, also describe the purpose of each module. For TypeScript, document the contracts carried by interfaces and type aliases. Put the comment on the declaration for a function bound through a wrapper such as `useCallback`.

Start a function summary with a concrete verb. A short summary can express the whole contract of a small helper. For a calculation, state which units the caller supplies and which units it gets back. For a mutation, identify the state it updates. For an asynchronous action, explain what happens if it is cancelled or superseded. For a test double, describe what the test controls or observes.

The coverage gate verifies the bytes of `scripts/validation/coverage-policy.mjs`. Maintain the four policy helper descriptions in the [coverage guide](testing/coverage.md) so documentation edits preserve that trust check.

## Python

Place the Google-style docstring first in the body. Describe arguments under `Args:`, the result under `Returns:` (or yielded items under `Yields:`), and caller-relevant exceptions under `Raises:`. Include the sections that apply. Put types in annotations and units or constraints in prose.

```python
def ticks_to_seconds(ticks: float, ticks_per_second: float) -> float:
    """Convert game ticks to seconds.

    Args:
        ticks: Duration measured in game ticks.
        ticks_per_second: Positive game-clock frequency.

    Returns:
        Duration in seconds.

    Raises:
        ValueError: If the frequency is not positive.
    """
    if ticks_per_second <= 0:
        raise ValueError("ticks_per_second must be positive")
    return ticks / ticks_per_second
```

## TypeScript

Express the same contract in JSDoc for TypeScript and JavaScript. Use `@param` for an argument, `@returns` for a meaningful result and `@throws` for an exception the caller needs to handle. Keep TypeScript types in the signature. A callback that changes state can describe that effect in its summary.

```typescript
/**
 * Convert game ticks to seconds.
 * @param ticks - Duration measured in game ticks.
 * @param ticksPerSecond - Positive game-clock frequency.
 * @returns Duration in seconds.
 * @throws RangeError when the frequency is not positive.
 */
function ticksToSeconds(ticks: number, ticksPerSecond: number): number {
  if (ticksPerSecond <= 0) throw new RangeError('ticksPerSecond must be positive')
  return ticks / ticksPerSecond
}
```

Project examples include the [network compiler](../src/features/calculation/networkCompiler.ts) for document inputs and provenance, and the [solver service](../backend/solver/service.py) for numerical behavior.

## Validation

- `npm run lint` includes the JSDoc rules in `eslint.config.js`.
- If installed, `pydocstyle backend/` uses `pyproject.toml`; install with `python -m pip install pydocstyle`.
- Check changed descriptions against the implementation and the tests that exercise the boundary. A lint pass checks syntax and configured tags; it cannot verify units, ownership or failure behavior.
