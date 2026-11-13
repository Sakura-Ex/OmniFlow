# Document fixtures

`grouped-long-names.json` is a synthetic two-stage production line with long Chinese equipment, resource, and group names. Two groups span the supply and processing nodes, an empty maintenance group is retained, and the delivery node is ungrouped.

The document starts in `standard`. `documentCorpus.test.ts` also opens, saves, and reopens the same inputs with `compact` and `detailed` as the persisted display mode. The checks pin group order and membership, restored names, and the LP evidence shared by all three modes.
