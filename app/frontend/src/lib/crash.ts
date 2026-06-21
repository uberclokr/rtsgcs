// Simulation-only terrain-crash detection (ADR-0005). SITL is flat-earth and has no terrain model,
// so the GCS — which holds the Cesium terrain — watches each sim unit's GCS-computed AGL: once a
// unit has climbed clear of the surface on takeoff, sinking back below it means it flew into terrain
// SITL can't see, and the GCS force-disarms it.
//
// Real units (is_sim=false) are NEVER tracked here. The guard is load-bearing safety, not an
// optimization (ADR-0005): a GCS-vs-onboard terrain-model discrepancy must never disarm a real
// airframe. This module is pure; CesiumViewer feeds it sampled AGLs and acts on the crash list.

export const TAKEOFF_CLEAR_M = 5; // must first climb this far above terrain to count as airborne
export const CRASH_MARGIN_M = 2; // ...then sink this far below it to count as having hit terrain

export interface CrashTrack {
  cleared: boolean; // has climbed past TAKEOFF_CLEAR_M since we started tracking it
  crashed: boolean; // a crash already fired — one-shot, so it won't disarm-spam
}

export type CrashState = Record<number, CrashTrack>;

export interface AglSample {
  sysid: number;
  agl: number; // GCS-computed AGL (msl − terrain), unclamped so negative = below surface
  isSim: boolean;
}

/**
 * Advance one unit's crash track from its latest AGL. Returns the next track and whether a crash
 * fires on THIS step (one-shot). A real / non-sim unit yields no track and never crashes.
 */
export function stepCrash(
  prev: CrashTrack | undefined,
  agl: number,
  isSim: boolean,
): { track: CrashTrack | undefined; crashed: boolean } {
  if (!isSim) return { track: undefined, crashed: false };
  const cleared = (prev?.cleared ?? false) || agl >= TAKEOFF_CLEAR_M;
  const alreadyCrashed = prev?.crashed ?? false;
  const crashed = cleared && !alreadyCrashed && agl < -CRASH_MARGIN_M;
  return { track: { cleared, crashed: alreadyCrashed || crashed }, crashed };
}

/**
 * Fold a batch of per-unit AGL samples into the crash state, returning the next state and the
 * sysids that crashed on this step (to be force-disarmed). Real units are dropped from state.
 */
export function detectCrashes(
  prev: CrashState,
  samples: AglSample[],
): { state: CrashState; crashed: number[] } {
  const state: CrashState = { ...prev };
  const crashed: number[] = [];
  for (const s of samples) {
    const r = stepCrash(prev[s.sysid], s.agl, s.isSim);
    if (r.track) state[s.sysid] = r.track;
    else delete state[s.sysid];
    if (r.crashed) crashed.push(s.sysid);
  }
  return { state, crashed };
}
