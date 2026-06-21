# GIS Infrastructure Data Sources for Drone Collision Avoidance — Cesium Ion Integration

**Purpose:** Catalog of APIs and data sources for streaming GIS-mapped infrastructure into a Cesium Ion 3D application for drone collision avoidance.

**Coverage:** Electrical grid, communications towers, police stations, hospitals, fire stations, airports, bridges, and tall points of interest.

---

## 1. OpenStreetMap Overpass API — The Backbone

OSM has comprehensive global tagging for every infrastructure category. The Overpass API returns GeoJSON directly, which Cesium Ion can ingest as a Dataset (3D Tiles).

### Endpoints (public, free, no API key)

| Endpoint | Region |
|---|---|
| `https://overpass-api.de/api/interpreter` | Europe (primary) |
| `https://overpass.kumi.systems/api/interpreter` | US mirror |
| `https://overpass.openstreetmap.fr/api/interpreter` | EU mirror |

### Category Tag Reference

| Category | OSM Tags | Query Pattern |
|---|---|---|
| Electrical grid — lines | `power=line` | `way["power"="line"]` |
| Electrical grid — substations | `power=substation`, `power=plant` | `node/way["power"="substation"]` |
| Electrical grid — towers | `power=tower` | `node["power"="tower"]` |
| Communications towers | `tower:type=communication`, `man_made=tower`, `communication=*` | `node["tower:type"="communication"]` |
| Police stations | `amenity=police` | `node/way["amenity"="police"]` |
| Hospitals | `amenity=hospital` | `node/way["amenity"="hospital"]` |
| Fire stations | `amenity=fire_station` | `node/way["amenity"="fire_station"]` |
| Airports — runways/taxiways | `aeroway=runway`, `aeroway=taxiway`, etc. | `way["aeroway"]` |
| Airports — terminals/helipads | `aeroway=terminal`, `aeroway=helipad`, etc. | `node["aeroway"]` |
| Bridges | `bridge=yes` (+ `bridge:height=*`, `maxheight=*`) | `way["bridge"="yes"]` |
| Towers (general) | `man_made=tower` | `node/way["man_made"="tower"]` |
| Chimneys (smokestacks) | `man_made=chimney` | `node/way["man_made"="chimney"]` |
| Construction cranes | `man_made=crane` | `node/way["man_made"="crane"]` |
| Wind turbines | `man_made=wind_turbine`, `generator:type=wind_turbine` | `node["generator:type"="wind_turbine"]` |
| Water towers | `man_made=water_tower` | `node/way["man_made"="water_tower"]` |
| Antenna structures | `man_made=antenna` | `node/way["man_made"="antenna"]` |
| Lighthouses | `man_made=lighthouse` | `node/way["man_made"="lighthouse"]` |
| Monuments/Obelisks | `man_made=monument`, `man_made=obelisk` | `node["man_made"="monument"]` |
| Stadiums | `leisure=stadium` | `way["leisure"="stadium"]` |
| Height-tagged features | `height=*`, `building:height=*`, `building:levels=*` | Apply to any relevant features |

### Combined Master Query

Fetches every category in a single request. Returns GeoJSON-compatible JSON.

```
[out:json][bbox:{{bbox}}];
(
  way["power"="line"];
  node["power"="tower"];
  node["tower:type"="communication"];
  node["amenity"~"police|hospital|fire_station"];
  way["amenity"~"police|hospital|fire_station"];
  way["aeroway"];
  node["aeroway"];
  way["bridge"="yes"];
  node["man_made"~"tower|chimney|crane|wind_turbine|water_tower|antenna|lighthouse|monument|obelisk"];
  way["man_made"~"tower|chimney|crane|wind_turbine|water_tower|antenna|lighthouse|monument|obelisk"];
  node["generator:type"="wind_turbine"];
  way["leisure"="stadium"];
);
out geom;
```

### Rate Limits
- ~1–2 requests per minute for large bounding boxes
- For a real-time drone app: cache results server-side and serve from a local tile server; do not hit Overpass on every flight

---

## 2. Airport Data — OurAirports + FAA

### OurAirports (Global)
- **URL:** `https://ourairports.com/data/airports.csv`
- **Coverage:** 70k+ airports, heliports, seaplane bases worldwide
- **Fields:** lat/lon, elevation, type (`large_airport`, `small_airport`, `heliport`, `seaplane_base`), ICAO/IATA codes, municipality
- **No API key required** — CSV updated regularly
- **Cesium ingestion:** Convert CSV to GeoJSON → upload as Ion Dataset

### FAA Airport Data (US-specific)
- **Source:** `www.faa.gov/airports/airport_safety/airport_data_507/`
- **More authoritative** for US airspace than OurAirports
- Includes runway details, lighting, procedures

---

## 3. Cell Tower Data — OpenCellID

- **URL:** `https://opencellid.org`
- **Coverage:** Global cell tower positions with radio parameters (MCC/MNC, cell IDs)
- **Format:** Downloadable database + API with rate limits
- **Cesium ingestion:** Convert to GeoJSON → upload as Ion Dataset
- **OSM complement:** OSM covers visible communication towers; OpenCellID adds carrier-specific infrastructure that may not be mapped in OSM

---

## 4. US Obstruction Data — FAA Digital Obstruction (DA)

- **Coverage:** Any structure > 200 ft AGL within the US
- **Includes:** Towers, chimneys, cranes, wind turbines, bridges, buildings
- **Fields:** lat/lon, ground elevation, structure height, lighting type
- **Source:** `faa.gov/airports/engineering/obstructions/`
- **This is aviation-grade data** — the same dataset used for obstacle charts

---

## 5. US Emergency Services & Energy — HSIF (ArcGIS REST)

- **URL:** `hifld-geoplatform.opendata.arcgis.com`
- **Coverage:** Detailed police/fire station footprints, energy infrastructure (power lines, substations) for the US
- **Format:** ArcGIS REST services — queryable directly via REST API
- **Cesium ingestion:** Fetch GeoJSON from ArcGIS REST endpoint → upload as Ion Dataset

---

## 6. Building Heights — Additional Sources

Cesium Ion includes **OSM Buildings** (3D building shapes from OSM), but height data can be enriched from:

| Source | Coverage | Format |
|---|---|---|
| Microsoft US Building Footprints | US-wide building footprints with heights | GeoJSON |
| USGS 3DEP Lidar | US-wide lidar-derived elevation + building extraction | Point cloud / raster |
| ESRI Building Footprints | Various regions | GeoJSON / FGDB |
| OSM building:levels / height | Global but sparse | Inline in OSM tags |

---

## Cesium Ion Ingestion Pipeline

```
Layer 1 — Cesium Ion Defaults (already loaded)
├── Cesium World Terrain (3D terrain elevation)
└── Cesium OSM Buildings (3D building shapes)

Layer 2 — Overpass API → GeoJSON → Ion Dataset
├── Electrical grid (power=line, power=tower, power=substation)
├── Communications towers (tower:type=communication)
├── Emergency services (amenity=police|hospital|fire_station)
├── Airport infrastructure (aeroway=*)
├── Bridges (bridge=yes)
└── Tall POIs (man_made=tower|chimney|crane|wind_turbine|water_tower|...)

Layer 3 — Specialized Sources → GeoJSON → Ion Dataset
├── OurAirports CSV → GeoJSON (all airports and heliports)
├── OpenCellID DB → GeoJSON (cell tower positions with radio data)
└── FAA DA → GeoJSON (US obstruction data for structures > 200 ft)

Layer 4 — Height-Enriched Data (optional)
├── Microsoft / ESRI building footprints with heights
├── USGS Lidar-derived building footprints
└── Local government GIS portals
```

**Key point for drone collision avoidance:** Don't just stream point positions — extrude to 3D volumes based on height tags. Cesium Ion handles this when GeoJSON features include a `height` property or when using `cesium-ion-cli` with extrusion parameters.

---

## Important Caveats

1. **Construction cranes** — tagged in OSM (`man_made=crane`) but positions change weekly. For real-time crane data, use local permitting APIs or a BVLOS airspace awareness service.
2. **OSM data freshness** — varies by region. US/Europe are excellent; rural areas may lag.
3. **Height data sparsity** — many OSM features lack explicit height tags. Supplement with FAA obstruction data for US airspace.
4. **Rate limits** — Overpass API is not designed for real-time per-flight queries. Cache and serve from your own infrastructure.

---

## Quick Start — Single Overpass Query

Use this to fetch everything for a given bounding box and pipe directly into Cesium Ion:

```bash
curl -s -d 'data=[out:json][bbox:{{bbox}}];(
  way["power"="line"];
  node["power"="tower"];
  node["tower:type"="communication"];
  node["amenity"~"police|hospital|fire_station"];
  way["amenity"~"police|hospital|fire_station"];
  way["aeroway"];
  node["aeroway"];
  way["bridge"="yes"];
  node["man_made"~"tower|chimney|crane|wind_turbine|water_tower|antenna|lighthouse|monument|obelisk"];
  way["man_made"~"tower|chimney|crane|wind_turbine|water_tower|antenna|lighthouse|monument|obelisk"];
  node["generator:type"="wind_turbine"];
  way["leisure"="stadium"];
);out geom;' \
  'https://overpass-api.de/api/interpreter' \
  -o infrastructure.geojson
```

Upload `infrastructure.geojson` as a Cesium Ion Dataset → stream as 3D Tiles into your app.
