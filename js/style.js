// Hand-written MapLibre style over OpenFreeMap's OpenStreetMap vector tiles (OpenMapTiles schema).
// The base map is deliberately quiet so the station signs are the loudest thing on it.

const LIGHT = {
  land: '#eceee8', residential: '#e4e6df', green: '#d6e2c8', wood: '#c6d8b8', sand: '#efe6cf', ice: '#f6fafa',
  water: '#a9cdd8', waterText: '#3f7485', building: '#dadcd4', building3d: '#d2d5cc',
  casing: '#c9ccc2', minor: '#ffffff', major: '#ffffff', trunk: '#fbe3a6', motorway: '#f3c25c', motorwayCase: '#c9963a',
  rail: '#b9bdb3', border: '#8b9189', text: '#27302c', text2: '#5d6862', halo: '#f6f7f3', aero: '#dadde0',
};
const DARK = {
  land: '#171d1f', residential: '#1b2224', green: '#1a2823', wood: '#192b23', sand: '#25251f', ice: '#262e31',
  water: '#0d2a36', waterText: '#6fa5b8', building: '#222a2c', building3d: '#2a3335',
  casing: '#12181a', minor: '#2c3538', major: '#394448', trunk: '#5d5333', motorway: '#8a6c2c', motorwayCase: '#12181a',
  rail: '#38423f', border: '#6d7873', text: '#e2e8e4', text2: '#97a39d', halo: '#12181a', aero: '#262d30',
};

// 3D navigation: pale ground, fresh greens and grey asphalt, matched to the colours in roadmesh.js.
const ROAD = { light: '#8b8f96', dark: '#4a5057' };
const SCENE_LIGHT = { land: '#f1eee8', residential: '#eeebe4', green: '#c0e59b', wood: '#b0dc88', sand: '#f3e6c4', water: '#9ad0ee', building3d: '#e6e3dd', casing: '#faf9f6', motorwayCase: '#faf9f6', text2: '#59616a', halo: '#ffffff',
  minor: ROAD.light, major: ROAD.light, trunk: ROAD.light, motorway: ROAD.light, tints: ['#e9e4dc', '#e3e5ea', '#ece2dd', '#dfe3e2', '#efe9dd'], sky: '#8ec9f5', horizon: '#e9f3fa' };
const SCENE_DARK = { land: '#23282c', residential: '#262b2f', green: '#2a4231', wood: '#28452f', water: '#17405a', building3d: '#3d454c', casing: '#3a4146', motorwayCase: '#3a4146', halo: '#1b2023',
  minor: ROAD.dark, major: ROAD.dark, trunk: ROAD.dark, motorway: ROAD.dark, tints: ['#434a51', '#3e4650', '#48484d', '#3c4648', '#4a4b4b'], sky: '#0c1826', horizon: '#2a3a49' };

import { catExpr } from './categories.js';

export const FUEL_ZOOM = 11;      // below this no petrol station is loaded or drawn (see README)
export const STOP_ZOOM = 13;

const zoom = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const cls = (...names) => ['match', ['get', 'class'], names, true, false];
const isLine = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];

export function buildStyle({ theme, lang, mode, threeD, detail, sources, poiFilter }) {
  const c = { ...(theme === 'dark' ? DARK : LIGHT), ...(detail ? theme === 'dark' ? SCENE_DARK : SCENE_LIGHT : {}) };
  const omt = (id, type, layer, rest) => ({ id, type, source: 'omt', 'source-layer': layer, ...rest });
  const name = ['coalesce', ['get', `name:${lang}`], ['get', 'name:latin'], ['get', 'name']];

  const near = (a, b) => detail ? b : ['interpolate', ['linear'], ['zoom'], 15.3, a, 15.9, b];      // from the map's colour to the close-up one
  const standing = ['-', 1, ['coalesce', ['feature-state', 'low'], 0]];                             // buildings that hide the road sink (scene.js)
  const road = (id, filter, color, width, minzoom, casing = c.casing, extra = 1.6) => {
    width = width.map((v, i) => i % 2 && width[i - 1] >= (detail ? 14 : 17) ? v * 0.7 : v);      // the detailed roads lie on top at their true width
    const flat = ['interpolate', ['linear'], ['zoom'], 15.4, 1, 15.9, ['case', ['==', ['get', 'brunnel'], 'bridge'], 0, 1]];      // there bridges are raised
    const layout = { 'line-cap': 'round', 'line-join': 'round' };
    const f = ['all', isLine, filter, ['!=', ['get', 'brunnel'], 'tunnel']];
    return [
      omt(`${id}-case`, 'line', 'transportation', { minzoom: Math.max(minzoom, 9), filter: f, layout,
        paint: { 'line-color': near(casing, (theme === 'dark' ? SCENE_DARK : SCENE_LIGHT).casing), 'line-opacity': flat, 'line-gap-width': zoom(...width), 'line-width': zoom(9, 0.4, 16, extra) } }),
      omt(id, 'line', 'transportation', { minzoom, filter: f, layout, paint: { 'line-color': near(color, ROAD[theme]), 'line-opacity': flat, 'line-width': zoom(...width) } }),
    ];
  };
  const roads = [
    road('r-minor', cls('minor', 'service'), c.minor, [12, 0.4, 14, 2, 17, 11, 20, 34], 12.5),
    road('r-tertiary', cls('tertiary'), c.major, [10, 0.4, 14, 4, 17, 15, 20, 42], 10.5),
    road('r-secondary', cls('secondary'), c.major, [8, 0.4, 14, 5, 17, 17, 20, 46], 9),
    road('r-primary', cls('primary'), c.major, [6, 0.5, 10, 1.7, 14, 6.5, 17, 20, 20, 50], 7),
    road('r-trunk', cls('trunk'), c.trunk, [5, 0.6, 10, 2.2, 14, 7, 17, 21, 20, 52], 5.5),
    road('r-motorway', cls('motorway'), c.motorway, [4, 0.6, 10, 2.8, 14, 7.5, 17, 22, 20, 54], 4.5, c.motorwayCase),
  ];

  const label = (id, layer, filter, size, extra = {}) => omt(id, 'symbol', layer, {
    ...(extra.minzoom ? { minzoom: extra.minzoom } : {}), ...(extra.maxzoom ? { maxzoom: extra.maxzoom } : {}), filter,
    layout: { 'text-field': name, 'text-font': [extra.bold ? 'Noto Sans Bold' : 'Noto Sans Regular'], 'text-size': zoom(...size), 'text-max-width': 8, ...extra.layout },
    paint: { 'text-color': extra.color || c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.4, ...extra.paint },
  });

  // Close up, roads take the colour of the detailed asphalt drawn over them (scene.js).
  const sky = detail ? { 'sky-color': c.sky, 'horizon-color': c.horizon, 'fog-color': c.horizon, 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.7, 'atmosphere-blend': 0 } : undefined;
  // Beside a route the names go under its line; in the 3D scene they are painted on the asphalt, behind buildings.
  const street = label('l-street', 'transportation_name', cls('primary', 'secondary', 'tertiary', 'minor', 'trunk'), detail ? [13, 10, 17, 14, 19, 22] : [13, 10, 18, 14],
        { minzoom: 13, color: near(c.text2, '#ffffff'), paint: { 'text-halo-color': near(c.halo, ROAD[theme]), 'text-halo-width': zoom(15.4, detail ? 3 : 1.4, 16, 3.5) }, layout: { 'symbol-placement': 'line', 'text-rotation-alignment': 'map' } });
  return {
    version: 8, ...(sky ? { sky, light: { anchor: 'map', position: [1.3, 215, 38], intensity: theme === 'dark' ? 0.14 : 0.17, color: '#ffffff' } } : {}),
    projection: { type: 'globe' },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      ...Object.fromEntries(Object.entries(sources).map(([id, data]) => [id, { type: 'geojson', data }])),
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.land } },
      omt('residential', 'fill', 'landuse', { filter: cls('residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail'),
        paint: { 'fill-color': c.residential, 'fill-opacity': zoom(6, 0.4, 11, 1) } }),
      omt('cover', 'fill', 'landcover', { filter: cls('grass', 'wood', 'sand', 'ice', 'wetland'),
        paint: { 'fill-color': ['match', ['get', 'class'], 'wood', c.wood, 'sand', c.sand, 'ice', c.ice, c.green], 'fill-opacity': theme === 'dark' ? 0.9 : 0.75 } }),
      omt('park', 'fill', 'park', { filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.green, 'fill-opacity': 0.45 } }),
      omt('water', 'fill', 'water', { filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': c.water } }),
      omt('waterway', 'line', 'waterway', { minzoom: 8, filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'line-color': c.water, 'line-width': zoom(8, 0.5, 14, 2, 18, 8) } }),
      omt('aeroway', 'line', 'aeroway', { minzoom: 11, filter: isLine, paint: { 'line-color': c.aero, 'line-width': zoom(11, 1.5, 16, 24) } }),
      omt('building', 'fill', 'building', { minzoom: 13.5, layout: { visibility: threeD ? 'none' : 'visible' },
        paint: { 'fill-color': c.building, 'fill-opacity': zoom(13.5, 0, 14.5, 1) } }),
      omt('tunnel', 'line', 'transportation', { minzoom: 11, filter: ['all', isLine, ['==', ['get', 'brunnel'], 'tunnel'], cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary')],
        paint: { 'line-color': c.casing, 'line-width': zoom(11, 1.5, 14, 5, 18, 22), 'line-dasharray': [1.5, 1], 'line-opacity': zoom(15.4, 1, 15.9, 0) } }),
      omt('path', 'line', 'transportation', { minzoom: 14.5, filter: ['all', isLine, cls('path', 'track')],
        paint: { 'line-color': c.casing, 'line-width': 1.2, 'line-dasharray': [2, 1.5] } }),
      omt('rail', 'line', 'transportation', { minzoom: 9, filter: ['all', isLine, cls('rail', 'transit')],
        paint: { 'line-color': c.rail, 'line-width': zoom(9, 0.5, 14, 1.2, 18, 3), 'line-dasharray': [5, 2], 'line-opacity': zoom(15.4, 1, 15.9, 0) } }),
      ...roads.map(r => r[0]), ...roads.map(r => r[1]),
      ...(detail ? [street] : []),
      omt('building-3d', 'fill-extrusion', 'building', { minzoom: 14, filter: ['!', ['has', 'hide_3d']], layout: { visibility: threeD ? 'visible' : 'none' },
        paint: { 'fill-extrusion-color': detail ? ['match', ['%', ['floor', ['/', ['to-number', ['id'], 0], 10]], 5], 0, c.tints[0], 1, c.tints[1], 2, c.tints[2], 3, c.tints[3], c.tints[4]] : c.building3d, 'fill-extrusion-height': ['*', ['get', 'render_height'], standing], 'fill-extrusion-base': ['*', ['get', 'render_min_height'], standing], 'fill-extrusion-opacity': detail ? 1 : 0.85 } }),
      omt('county', 'line', 'boundary', { minzoom: 6, filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-opacity': 0.45, 'line-width': 0.8, 'line-dasharray': [3, 2] } }),
      omt('country', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-width': zoom(3, 0.7, 8, 1.8, 14, 3) } }),

      // Public transport
      { id: 'tr-case', type: 'line', source: 'lines', filter: ['==', ['get', 'k'], 'metro'], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-offset': ['interpolate', ['exponential', 1.5], ['zoom'], 9, ['*', ['get', 'o'], 0.9], 13, ['*', ['get', 'o'], 2.6], 17, ['*', ['get', 'o'], 5]], 'line-color': c.halo, 'line-width': zoom(9, 3.5, 13, 9, 17, 15) } },
      { id: 'tr-line', type: 'line', source: 'lines', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-offset': ['interpolate', ['exponential', 1.5], ['zoom'], 9, ['*', ['get', 'o'], 0.9], 13, ['*', ['get', 'o'], 2.6], 17, ['*', ['get', 'o'], 5]], 'line-color': ['get', 'c'], 'line-opacity': ['match', ['get', 'w'], 3, 1, 2, 0.85, 1, 0.55, 0.3],
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 9, ['match', ['get', 'w'], 3, 2, 2, 1, 1, 0.5, 0.3], 13, ['match', ['get', 'w'], 3, 5.5, 2, 2.8, 1, 1.8, 1.2], 17, ['match', ['get', 'w'], 3, 10, 2, 6, 1, 4, 3]] } },
      { id: 'tr-open-case', type: 'line', source: 'openline', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.halo, 'line-width': zoom(9, 5, 14, 11) } },
      { id: 'tr-open', type: 'line', source: 'openline', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': zoom(9, 3, 14, 6.5) } },

      // Street names go under the route, so they never break up its line.
      ...(detail ? [] : [street]),
      { id: 'route-case', type: 'line', source: 'route', layout: { visibility: detail ? 'none' : 'visible', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': theme === 'dark' ? '#0c1113' : '#ffffff', 'line-width': zoom(5, 6, 14, 12, 18, 24) } },
      { id: 'alt', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#5c7387' : '#93a9bd', 'line-width': zoom(5, 3, 14, 6.5) } },
      { id: 'route', type: 'line', source: 'route', layout: { visibility: detail ? 'none' : 'visible', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': theme === 'dark' ? '#6fb7ff' : '#1f6fd1', 'line-width': zoom(5, 3.2, 14, 7, 18, 16) } },
      { id: 'trip-walk', type: 'line', source: 'trip', filter: ['has', 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#6fb7ff' : '#1f6fd1', 'line-width': zoom(9, 3, 15, 5.5), 'line-dasharray': [0.1, 1.8] } },
      { id: 'trip-case', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['has', 'walk']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.halo, 'line-width': zoom(9, 7, 14, 13) } },
      { id: 'trip-line', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['has', 'walk']]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': zoom(9, 4, 14, 8) } },

      label('l-water', 'water_name', ['==', ['geometry-type'], 'Point'], [4, 11, 12, 14], { color: c.waterText }),
      omt('shield', 'symbol', 'transportation_name', { minzoom: 7, filter: ['all', ['has', 'ref'], cls('motorway', 'trunk', 'primary')],
        layout: { visibility: detail ? 'none' : 'visible', 'symbol-placement': ['step', ['zoom'], 'point', 10, 'line'], 'symbol-spacing': 420, 'icon-image': ['concat', 'shield|', ['get', 'ref']],
          'icon-rotation-alignment': 'viewport', 'icon-padding': 12 } }),
      label('l-suburb', 'place', cls('suburb', 'neighbourhood', 'quarter', 'hamlet'), [11, 10, 15, 13], { minzoom: 11.5, color: c.text2 }),
      label('l-village', 'place', cls('village'), [9, 10, 14, 14], { minzoom: 9.5, color: c.text2 }),
      label('l-town', 'place', cls('town'), [7, 10.5, 14, 18], { minzoom: 7 }),
      label('l-city', 'place', cls('city'), [4, 11, 8, 14, 13, 24], { minzoom: 4, bold: true, ...(detail ? { layout: { visibility: 'none' } } : {}) }),
      label('l-country', 'place', cls('country'), [2, 10, 6, 17], { maxzoom: 7, bold: true, color: c.text2, layout: { 'text-letter-spacing': 0.12, 'text-transform': 'uppercase' } }),

      // Invisible: makes the tile worker keep fuel POIs so stations.js can read them outside the snapshot area.
      omt('poi-fuel', 'circle', 'poi', { minzoom: 12, filter: ['==', ['get', 'subclass'], 'fuel'], paint: { 'circle-radius': 1, 'circle-opacity': 0 } }),

      omt('poi', 'symbol', 'poi', { minzoom: 14, filter: poiFilter || ['!=', catExpr, ''], layout: {
        visibility: mode === 'places' ? 'visible' : 'none', 'icon-image': ['concat', 'poi|', catExpr], 'icon-size': zoom(14, 0.8, 17, 1), 'symbol-sort-key': ['get', 'rank'],
        'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'left', 'text-offset': [1.15, 0], 'text-max-width': 9, 'text-justify': 'left', 'text-optional': true, 'icon-padding': 3 },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.3 } }),

      { id: 'tr-stop', type: 'circle', source: 'stops', minzoom: STOP_ZOOM, filter: ['all', ['!', ['get', 'metro']], ['==', ['step', ['zoom'], false, 14, true], ['has', 'platform']]], paint: {
        'circle-radius': zoom(13, 2.6, 16, 6), 'circle-color': theme === 'dark' ? '#e2e8e4' : '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': zoom(13, 1.4, 16, 2.6) } },
      { id: 'tr-stop-name', type: 'symbol', source: 'stops', minzoom: 14.5, filter: ['has', 'platform'], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-max-width': 10 },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } },
      { id: 'tr-open-stop', type: 'circle', source: 'openline', minzoom: 11, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': zoom(11, 2.5, 15, 5.5), 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': zoom(11, 1.5, 15, 3) } },
      { id: 'tr-metro', type: 'symbol', source: 'stops', minzoom: 10, filter: ['get', 'metro'], layout: { 'icon-image': 'metro|', 'icon-size': zoom(10, 0.6, 14, 1), 'icon-allow-overlap': ['step', ['zoom'], false, 12, true],
        'text-field': ['step', ['zoom'], '', 11, ['get', 'name']], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-anchor': 'left', 'text-offset': [1.05, 0], 'text-optional': true, 'text-max-width': 9 },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } },
      { id: 'trip-stop', type: 'circle', source: 'trip', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': zoom(10, 4, 15, 7), 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 3 } },
      { id: 'trip-name', type: 'symbol', source: 'trip', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12.5, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9, 'text-max-width': 9 },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.8 } },
      // Far out a vehicle is a dot; up close a plate with its kind and line number. Dashed plates are timetable estimates.
      { id: 'veh-dot', type: 'circle', source: 'vehicles', maxzoom: 14.5, paint: { 'circle-radius': zoom(9, 2.6, 13, 5), 'circle-color': ['get', 'c'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } },
      { id: 'veh', type: 'symbol', source: 'vehicles', minzoom: 11, layout: { 'symbol-sort-key': ['case', ['get', 'mine'], 0, 1], 'icon-image': ['get', 'icon'], 'icon-allow-overlap': ['step', ['zoom'], false, 14.5, true], 'icon-size': zoom(11, ['case', ['get', 'mine'], 1.15, 0.85], 15, ['case', ['get', 'mine'], 1.5, 1.1]), 'icon-padding': 0 } },

      // Every station is always drawn as a dot in its brand colour. Logo signs are placed on top where they
      // fit, cheapest first, so no station disappears when signs would overlap.
      { id: 'st-dot', type: 'circle', source: 'stations', paint: {
        'circle-color': ['get', 'color'], 'circle-radius': zoom(6, 2.4, 11, 4, 15, 5),
        'circle-stroke-color': theme === 'dark' ? '#0f1517' : '#ffffff', 'circle-stroke-width': 1.2 } },
      { id: 'st-sign', type: 'symbol', source: 'stations', layout: {
        'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-offset': [0, -3], 'icon-padding': 1,
        'icon-allow-overlap': ['step', ['zoom'], false, 16.5, true], 'icon-size': zoom(7, 0.8, 11, 0.92, 14, 1),
        'symbol-sort-key': ['get', 'sort'] } },
      { id: 'me-halo', type: 'circle', source: 'me', paint: { 'circle-radius': 17, 'circle-color': '#1f6fd1', 'circle-opacity': 0.18 } },
      { id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': '#1f6fd1', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
      { id: 'st-selected', type: 'symbol', source: 'selected', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-offset': [0, -1], 'icon-size': 1.3, 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
    ],
  };
}
