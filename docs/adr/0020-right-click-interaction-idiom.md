# Right-click idiom: tap to go-to, hold for a context-sensitive radial menu

Right-click is overloaded by gesture and by what is under the cursor. A **tap** issues a Go-to
(Move) at the selection's current cruise altitude. A **hold** raises a **radial action menu** whose
option is chosen on **release** (releasing over empty space cancels). The menu is
**context-sensitive**: over an infrastructure entity (ADR-0021) it offers Orbit / Patrol /
Gimbal-lock / Move-here; over empty terrain it offers Loiter-here / Focus-POI.

The radial menu is a **shared interaction primitive**, not infrastructure-specific — it is built
once and reused by every targeted action, so new order verbs plug into it rather than inventing new
gestures.
