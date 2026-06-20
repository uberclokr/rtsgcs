# Group Move expands to one-shot grid formations

A group Move expands into per-unit deconflicted goals — an auto-oriented grid (centered on the
target, rows perpendicular to the travel bearing) with each unit on a distinct altitude layer — and
sends each unit a single goto; units then hold independently. There is **no mutual collision
avoidance and no persistent station-keeping** in the MVP.

## Considered Options

- *One-shot placement (chosen)*: delivers the visible RTS fan-out using the single-goto primitive;
  bounded, pure-function, easy to test.
- *Persistent station-keeping (deferred)*: continuous leader/follower formation flight is a real
  control-systems project, well beyond interaction depth — its own later milestone.
- *Same exact point (rejected)*: converges units into one another — a real mid-air collision risk
  that contradicts the safety stance.
