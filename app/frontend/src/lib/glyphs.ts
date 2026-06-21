// Procedural unit-glyph logic (ADR-0024). Pure, Cesium-free so it's unit-testable: it picks the
// glyph *shape* from the unit's vehicle class (X-frame copter vs dart fixed-wing) and derives the
// orientation as a heading/pitch/roll triple from the unit's attitude (CONTEXT.md "Attitude" —
// roll/pitch/yaw, distinct from heading-over-ground). CesiumViewer turns the shape into geometry
// and the triple into a quaternion (Transforms.headingPitchRollQuaternion).

export type GlyphShape = "x-frame" | "dart";

/** Just the orientation inputs a glyph needs: full attitude if known, else the compass heading. */
export interface GlyphAttitude {
  roll_rad?: number | null;
  pitch_rad?: number | null;
  yaw_rad?: number | null;
  heading_deg?: number | null;
}

export interface HeadingPitchRollDeg {
  heading: number;
  pitch: number;
  roll: number;
}

/** Fixed-wing (plane/quadplane) reads as a dart; everything else (copter/rover) as the X-frame. */
export function glyphShape(vehicleClass: string | undefined): GlyphShape {
  return vehicleClass === "plane" || vehicleClass === "quadplane" ? "dart" : "x-frame";
}

/**
 * Orient the glyph in the local East-North-Up frame. Prefer the true attitude (yaw drives the nose
 * heading, with the unit banking by roll and pitching by pitch); fall back to a level glyph facing
 * the compass heading before any ATTITUDE has arrived, and to facing north when nothing is known.
 */
export function glyphHeadingPitchRoll(att: GlyphAttitude): HeadingPitchRollDeg {
  if (att.yaw_rad != null || att.roll_rad != null || att.pitch_rad != null) {
    return {
      heading: att.yaw_rad ?? 0,
      pitch: att.pitch_rad ?? 0,
      roll: att.roll_rad ?? 0,
    };
  }
  if (att.heading_deg != null) {
    return { heading: (att.heading_deg * Math.PI) / 180, pitch: 0, roll: 0 };
  }
  return { heading: 0, pitch: 0, roll: 0 };
}
