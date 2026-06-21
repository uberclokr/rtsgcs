// Cesium-side glyph builder (ADR-0024). The pure shape/orientation decisions live in glyphs.ts; this
// turns them into world-space polyline geometry oriented by the unit's full attitude. Kept in its own
// module so CesiumViewer's diff stays a thin mount point (eases merge with sibling glyph slices).
//
// A glyph is authored in a local body frame (metres): +X forward/nose, +Y left, +Z up. We build the
// world transform as the unit's East-North-Up frame at its position, composed with the heading/pitch/
// roll quaternion (Transforms.headingPitchRollQuaternion), then map each local point to world space.
// Polylines (not solid meshes) keep it a clean HUD primitive that reads at any range.

import * as Cesium from "cesium";
import { glyphShape, glyphHeadingPitchRoll, type GlyphAttitude } from "@/lib/glyphs";

const ARM = 18; // metres: copter arm half-length / dart half-length (visible at GCS zoom)

// Local-frame polylines for each shape. Each entry is a list of points [forward, left, up] in metres.
// Copter: an X of four arms + a forward chevron marking the nose. Dart: a slim arrow body + tail fins.
type LocalLine = [number, number, number][];

function xFrameLines(): LocalLine[] {
  const a = ARM;
  return [
    // two crossed arms (the X)
    [[a, a, 0], [-a, -a, 0]],
    [[a, -a, 0], [-a, a, 0]],
    // front chevron marking the nose (points forward, +X)
    [[a * 1.6, a * 0.5, 0], [a * 2.2, 0, 0], [a * 1.6, -a * 0.5, 0]],
  ];
}

function dartLines(): LocalLine[] {
  const a = ARM;
  return [
    // fuselage, nose forward
    [[a * 1.8, 0, 0], [-a, 0, 0]],
    // swept wings meeting at the nose
    [[-a * 0.4, a, 0], [a * 1.8, 0, 0], [-a * 0.4, -a, 0]],
    // vertical tail fin (in the body up direction, so roll is visible)
    [[-a, 0, 0], [-a, 0, a * 0.7]],
  ];
}

function localLines(shape: ReturnType<typeof glyphShape>): LocalLine[] {
  return shape === "dart" ? dartLines() : xFrameLines();
}

/**
 * World-space polylines for a unit's glyph: its shape (from vehicle class) placed at lon/lat/msl and
 * oriented by its attitude. Returns one Cartesian3[] per polyline for Cesium to draw.
 */
export function glyphWorldLines(args: {
  lon: number;
  lat: number;
  msl_m: number;
  vehicle_class?: string;
  attitude: GlyphAttitude;
}): Cesium.Cartesian3[][] {
  const origin = Cesium.Cartesian3.fromDegrees(args.lon, args.lat, args.msl_m);
  const hpr0 = glyphHeadingPitchRoll(args.attitude);
  // Cesium heading is clockwise-from-north about local up; our local +X is the nose, so a heading of
  // 0 already points the glyph north along +X. Pitch/roll follow the body axes.
  const hpr = new Cesium.HeadingPitchRoll(hpr0.heading, hpr0.pitch, hpr0.roll);
  const quat = Cesium.Transforms.headingPitchRollQuaternion(origin, hpr);
  const rot = Cesium.Matrix3.fromQuaternion(quat, new Cesium.Matrix3());

  const toWorld = (p: [number, number, number]): Cesium.Cartesian3 => {
    // Local body frame: +X nose, +Y left, +Z up. headingPitchRollQuaternion yields an ENU-based
    // rotation whose default axes are (east=+X, north=+Y, up=+Z); a 0-heading nose therefore lies
    // along east. Author points in that same frame so the chevron/nose lines up with the heading.
    const local = new Cesium.Cartesian3(p[0], p[1], p[2]);
    const rotated = Cesium.Matrix3.multiplyByVector(rot, local, new Cesium.Cartesian3());
    return Cesium.Cartesian3.add(origin, rotated, new Cesium.Cartesian3());
  };

  return localLines(glyphShape(args.vehicle_class)).map((line) => line.map(toWorld));
}
