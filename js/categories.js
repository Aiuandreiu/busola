// Place categories: which map-tile classes belong to each, its colour, and a 24 x 24 line glyph.
export const CATS = {
  food: { color: '#d9622b', of: ['restaurant', 'fast_food', 'food_court'], glyph: 'M7 3v7a2 2 0 0 0 4 0V3M9 3v18M17 3c-2 1-3 4-3 7h3zM17 3v18' },
  cafe: { color: '#9a6234', of: ['cafe', 'ice_cream', 'bakery'], glyph: 'M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3' },
  bar: { color: '#a8457f', of: ['bar', 'beer', 'pub', 'nightclub'], glyph: 'M5 4h14l-7 8zM12 12v8M8 20h8' },
  grocery: { color: '#2c8a57', of: ['grocery', 'supermarket', 'convenience', 'alcohol_shop'], glyph: 'M3 4h2.500l2 10.500h10L20 7H6.500M9 19.500h.010M16 19.500h.01' },
  shop: { color: '#4b74b8', of: ['shop', 'clothing_store', 'mall', 'music', 'car', 'laundry', 'hairdresser'], glyph: 'M5 8h14l-1 12H6zM9 8V6.500a3 3 0 0 1 6 0V8' },
  health: { color: '#cf3f4c', of: ['pharmacy', 'hospital', 'clinic', 'doctors', 'dentist', 'veterinary'], glyph: 'M9.5 4h5v5.500H20v5h-5.500V20h-5v-5.500H4v-5h5.500z' },
  bank: { color: '#5d6b75', of: ['bank', 'atm', 'bureau_de_change'], glyph: 'M4 9l8-5 8 5zM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16' },
  hotel: { color: '#6b5bb5', of: ['lodging', 'campsite', 'hotel', 'hostel'], glyph: 'M4 6v13M4 15h16v4M20 15v-2a3 3 0 0 0-3-3h-6v5M7.5 11h.01' },
  sight: { color: '#8a5a9e', of: ['attraction', 'museum', 'castle', 'art_gallery', 'theatre', 'cinema', 'monument', 'viewpoint', 'town_hall'], glyph: 'M12 3.500l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.900L3.5 9.700l5.9-.800z' },
  park: { color: '#3c8d40', of: ['park', 'stadium', 'swimming', 'playground', 'golf', 'pitch', 'sports_centre', 'zoo', 'garden'], glyph: 'M12 3l5 7h-3l4 6H6l4-6H7zM12 16v5' },
  school: { color: '#a9812c', of: ['school', 'college', 'library', 'kindergarten', 'university'], glyph: 'M2.5 9L12 4.5 21.5 9 12 13.500zM6.5 11v5c3 2.5 8 2.5 11 0v-5' },
  parking: { color: '#2f6fc4', of: ['parking'], glyph: 'M8 20V4h5a4.5 4.5 0 0 1 0 9H8' },
};
const index = new Map(Object.entries(CATS).flatMap(([k, c]) => c.of.map(x => [x, k])));
export const catOf = p => index.get(p.subclass) || index.get(p.class) || '';
/** Style expression giving the category key of a tile POI ('' when it is not one we show). */
export const catExpr = ['match', ['get', 'subclass'], ...Object.entries(CATS).flatMap(([k, c]) => [c.of, k]),
  ['match', ['get', 'class'], ...Object.entries(CATS).flatMap(([k, c]) => [c.of, k]), '']];
