# gloss — TODO / backlog

Living list of things to build next. Crystallized version docs (`docs/versions/`)
freeze what shipped; this file is the running backlog. Move an item into a version
doc's changelog when it lands.

## Features

### PIE chart — root reflexes across branches
When a word traces back to a Proto-Indo-European (or other proto) root, show the
root and a **chart of its reflexes across the daughter branches**, making the
regular sound correspondences legible at a glance. The motivating case: Irish
`cad`, Welsh `pa`, Old English `hwæt`, Latin `quod`, Hittite `kuit` all descend
from PIE \*kʷ- — the initials look unrelated until you see the branch-by-branch
law (Germanic \*kʷ→hw, Brythonic→p, Goidelic→c, Italic→qu). A reader should be
able to see "same root, different branch, this is why the first letter changed."

Sketch:
- Pick the deepest proto ancestor on the current word's chain (walk `inh`/`der`/`root`
  edges up to a `*-pro` node).
- Pull that root's descendants grouped by branch/family (we already have the edges;
  `base_lang`/`lang_family` know the groupings).
- Render a compact table or radial "pie" wedge-per-branch view — the name begs for a
  literal pie-chart treatment (pun fully intended), each wedge a branch, each slice
  the reflex + its gloss.
- Correspondence annotation (the \*kʷ→hw/p/c/qu row) is the payoff; may need a small
  hand-curated table of notable sound laws, or derive informally from the attested forms.

Open questions: where it lives in the UI (new panel vs. click-through from an ancestor
node), how to handle roots with no entry row (see v0.1 known limitations — only ~1,800
PIE entries in the dump), and how far down the tree to fan.
