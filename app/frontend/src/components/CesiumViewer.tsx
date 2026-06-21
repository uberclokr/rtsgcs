"use client";
import { useEffect, useRef } from "react";

// Cesium's web workers/assets are served from /cesium/ (copied by scripts/copy-cesium.mjs).
// Must be set before Cesium initializes. This module is only loaded client-side (ssr: false).
if (typeof window !== "undefined") {
  (window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = "/cesium/";
}

import * as Cesium from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { computeAgl } from "@/lib/agl";
import type { Unit, UnitsState } from "@/lib/units";

const TOKEN = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN;

function aglLabel(scene: Cesium.Scene, unit: Unit): string {
  const carto = Cesium.Cartographic.fromDegrees(unit.lon, unit.lat);
  const terrain = scene.globe.getHeight(carto);
  const agl = terrain != null ? computeAgl(unit.msl_m, terrain) : null;
  return `UAV ${unit.sysid}\n${agl != null ? `${agl.toFixed(0)} m AGL` : "— AGL"}`;
}

export default function CesiumViewer({ units }: { units: UnitsState }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const entitiesRef = useRef<Map<number, Cesium.Entity>>(new Map());

  // Create the viewer once.
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;
    if (TOKEN) Cesium.Ion.defaultAccessToken = TOKEN;
    const entities = entitiesRef.current;

    const viewer = new Cesium.Viewer(containerRef.current, {
      terrain: Cesium.Terrain.fromWorldTerrain(),
      baseLayerPicker: false,
      timeline: false,
      animation: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
    });
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(-124.0535, 44.6368, 2500),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-45), roll: 0 },
    });
    viewerRef.current = viewer;
    // Expose the viewer + Cesium for tooling (visual-check / E2E camera control). Harmless in prod.
    (window as unknown as { __viewer?: Cesium.Viewer; Cesium?: typeof Cesium }).__viewer = viewer;
    (window as unknown as { Cesium?: typeof Cesium }).Cesium = Cesium;

    return () => {
      viewer.destroy();
      viewerRef.current = null;
      entities.clear();
    };
  }, []);

  // Upsert one entity per unit as telemetry arrives.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    for (const unit of Object.values(units)) {
      const position = Cesium.Cartesian3.fromDegrees(unit.lon, unit.lat, unit.msl_m);
      let entity = entitiesRef.current.get(unit.sysid);
      if (!entity) {
        entity = viewer.entities.add({
          id: `unit-${unit.sysid}`,
          position,
          point: {
            pixelSize: 12,
            color: Cesium.Color.fromCssColorString("#00ffcc"),
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY, // never occluded by terrain
          },
          label: {
            text: aglLabel(viewer.scene, unit),
            font: "12px monospace",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("rgba(0,0,0,0.6)"),
            pixelOffset: new Cesium.Cartesian2(0, -28),
            style: Cesium.LabelStyle.FILL,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        entitiesRef.current.set(unit.sysid, entity);
      } else {
        entity.position = position as unknown as Cesium.PositionProperty;
        if (entity.label) entity.label.text = new Cesium.ConstantProperty(aglLabel(viewer.scene, unit));
      }
    }
  }, [units]);

  return <div ref={containerRef} className="h-screen w-screen" />;
}
