# Two-tier sim substrate: rich mock default, SITL optional high-fidelity

Phase 2 runs on two simulation substrates. A richer `mock_drone` — per-class flight dynamics
(accel/cruise/climb from the performance profile, ADR-0017) and `PARAM_VALUE` emission including
`Q_ENABLE` — is the **default**, because it keeps the pytest/Playwright loop (ADR-0013) fast and
deterministic. ArduPilot **SITL** is an **optional** tier, selected from the debug menu: heavier
(multi-GB image, slow build, occasional instability) but the only substrate that exercises real
firmware behaviour such as genuine VTOL transitions (ADR-0019). Both are addressed identically by
the order executor, so a unit's substrate never leaks into command logic.
