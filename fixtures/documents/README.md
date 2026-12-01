# Document fixtures

`grouped-long-names.json` is a synthetic two-stage production line with long Chinese equipment, resource, and group names. Two groups span the supply and processing nodes, an empty maintenance group is retained, and the delivery node is ungrouped.

The document starts in `standard`. `documentCorpus.test.ts` also opens, saves, and reopens the same inputs with `compact` and `detailed` as the persisted display mode. The checks pin group order and membership, restored names, and the LP evidence shared by all three modes.

`library-recipe-modifier.json` uses the library importer and document encoder to save two `crush-ore` instances wired between an ore source and a dust delivery. Both instances refer to one compact recipe definition. The canvas stores the imported recipe ID, name, system, and scoped port identities. Package source and entry IDs belong to the library records. [Basic library package](../recipes/basic-library.json)

The slow crusher has a `time_multiplier` of 2, which doubles its cycle from 2 to 4 seconds and halves both port rates after reopening.

`scenario-applied.json` starts from `canvas/baseline.json`. The document was captured after applying a saved scenario through the normal document transaction. It has three installed machines, one existing machine and an operating limit of two. Two recipe input ports share a 7 L cooling pool. The installed machines reserve 6 L, leaving 1 L for the running load of 1 L per operating equivalent.

The reservoir source and the wired recipe input each declare a fixed state of 2 L within the 1–3 L range. The compiler qualifies each port against its own saved value. State ports contribute no LP rows. The compiler accepts capacity policies on recipe ports. Source and target nodes support flow boundaries and fixed state ports.

`main-v2-chest-line-converted.json` is the standalone converter's output for [the v2 chest line](../compat/main-v2-chest-line.json). The v2 input adapts the starter's Crafting Table recipe to a two-second cycle and wires it to an explicit plank supply limited to 24 items/s and a maximize target with a reference rate of 2 chests/s. Regenerate it by running `node scripts/compat/main-v2.mjs fixtures/compat/main-v2-chest-line.json OUTPUT.json` with a new output path. The corpus pins the LP fingerprint and size, and the compatibility suite regenerates the fixture and compares the LP requests before and after reopening.

The compatibility suite also converts [the original v2 starter export](../compat/main-v2-starter.json), pins the standalone output's SHA-256, checks its save/reopen stability and expects the current compiler's insufficient-power diagnostic for the Electric Blast Furnace. Its four migration warnings include a review of implicit supply and disposal.
