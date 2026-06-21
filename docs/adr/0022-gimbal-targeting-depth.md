# Gimbal/camera: targeting relationship and MAVLink seam, no live video

Gimbal-lock is modelled as a **GCS-level targeting relationship** (unit ↔ target): it renders a
sightline, yaws/points the unit toward the target in sim, and is wired to emit MAVLink gimbal
commands (`GIMBAL_MANAGER`) for real hardware through the safety seam (ADR-0009). Focus/POI is a
separate operator-camera action — it frames a ground point and drops a persistent marker, involving
no aircraft.

**Live video (FPV streams) is explicitly out of Phase 2.** It is a large standalone integration
(ingest, codecs, latency, per-unit feeds) that would eclipse the rest of the phase, and it gets its
own epic later.
