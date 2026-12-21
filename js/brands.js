// Brand registry. Shared by the browser app and tools/update-stations.mjs, so no DOM code in here.
// [slug, label, colour, aliases, exact-only aliases]
// "aliases" also match as a prefix ("Rompetrol Partener"); "exact" ones must match in full.
const LIST = [
  ['petrom', 'Petrom', '#ffd500', ['petrom']],
  ['omv', 'OMV', '#0a3a7a', ['omv']],
  ['rompetrol', 'Rompetrol', '#e4202c', ['rompetrol', 'partener rompetrol']],
  ['lukoil', 'Lukoil', '#e2203a', ['lukoil', 'лукойл']],
  ['mol', 'MOL', '#e23b2e', [], ['mol', 'mol romania']],
  ['socar', 'SOCAR', '#d9303a', ['socar']],
  ['gazprom', 'Gazprom', '#0079c2', ['gazprom', 'газпром']],
  ['oscar', 'Oscar', '#d8232a', ['oscar', 'ro oscar', 'oscar downstream']],
  ['eko', 'EKO', '#0b7f43', [], ['eko']],
  ['nis', 'NIS Petrol', '#1f4e9e', ['nis petrol', 'нис петрол', 'nis']],
  ['knez', 'Knez Petrol', '#c8102e', ['knez petrol', 'кнез петрол']],
  ['petrolbg', 'Petrol', '#d5202c', [], ['петрол']],
  ['petrol', 'Petrol', '#e30613', [], ['petrol']],
  ['tirex', 'Tirex Petrol', '#e87511', ['tirex']],
  ['upg', 'UPG', '#7ab51d', ['upg']],
  ['orlen', 'Orlen', '#e30613', ['orlen']],
  ['ukrnafta', 'Ukrnafta', '#f2a900', ['ukrnafta', 'укрнафта']],
  ['okko', 'OKKO', '#e4002b', ['okko', 'окко']],
  ['wog', 'WOG', '#00843d', ['wog']],
  ['amic', 'Amic', '#c98a00', ['amic']],
  ['artpetrol', 'Art Petrol', '#b3282d', ['art petrol']],
  ['vento', 'Vento', '#1b75bc', ['vento']],
  ['bemol', 'Bemol', '#5a2d82', ['bemol']],
  ['shell', 'Shell', '#dd1d21', ['shell']],
  ['bp', 'BP', '#007f3e', [], ['bp']],
  ['total', 'TotalEnergies', '#ed0000', ['total', 'totalenergies', 'total access']],
  ['esso', 'Esso', '#0b4ea2', ['esso']],
  ['exxon', 'Exxon', '#e4002b', ['exxon']],
  ['mobil', 'Mobil', '#e4002b', [], ['mobil']],
  ['chevron', 'Chevron', '#0054a4', ['chevron']],
  ['texaco', 'Texaco', '#e4002b', ['texaco']],
  ['caltex', 'Caltex', '#00747a', ['caltex']],
  ['eneos', 'ENEOS', '#e8541e', ['eneos', 'エネオス']],
  ['circlek', 'Circle K', '#ee2e24', ['circle k']],
  ['repsol', 'Repsol', '#ff8200', ['repsol']],
  ['moeve', 'Moeve', '#0a86a8', ['moeve', 'cepsa']],
  ['galp', 'Galp', '#ff6900', ['galp']],
  ['eni', 'Eni', '#d9a400', ['eni', 'agip', 'enilive']],
  ['ip', 'IP', '#0066a6', [], ['ip', 'gruppo api', 'api-ip']],
  ['tamoil', 'Tamoil', '#0065a4', ['tamoil']],
  ['q8', 'Q8', '#0b3c8c', ['q8', 'q8 easy']],
  ['avia', 'Avia', '#e2001a', [], ['avia']],
  ['aral', 'Aral', '#0060ae', ['aral']],
  ['jet', 'JET', '#0b3d91', [], ['jet']],
  ['bft', 'bft', '#e8640c', ['bft']],
  ['as24', 'AS 24', '#e2001a', ['as 24', 'as24']],
  ['intermarche', 'Intermarché', '#e2001a', ['intermarche', 'station intermarche']],
  ['leclerc', 'E.Leclerc', '#0066b3', ['e.leclerc', 'leclerc']],
  ['auchan', 'Auchan', '#e2001a', ['auchan']],
  ['neste', 'Neste', '#0a4ea2', ['neste']],
  ['st1', 'St1', '#d4121a', ['st1']],
  ['opet', 'Opet', '#0067b1', ['opet']],
  ['rosneft', 'Rosneft', '#c79a00', ['rosneft', 'роснефть']],
  ['belorusneft', 'Belorusneft', '#00843d', ['белоруснефть', 'belorusneft']],
  ['petrocanada', 'Petro-Canada', '#e4002b', ['petro-canada', 'petro canada']],
  ['seveneleven', '7-Eleven', '#008061', ['7-eleven']],
  ['marathon', 'Marathon', '#0055a5', ['marathon']],
  ['speedway', 'Speedway', '#e4003a', ['speedway']],
  ['valero', 'Valero', '#00677f', ['valero']],
  ['citgo', 'Citgo', '#e4002b', ['citgo']],
  ['arco', 'ARCO', '#0b2f8a', ['arco']],
  ['conoco', 'Conoco', '#e4002b', ['conoco']],
  ['phillips66', 'Phillips 66', '#e4002b', ['phillips 66']],
  ['s76', '76', '#f47920', [], ['76']],
  ['costco', 'Costco', '#e31837', ['costco']],
  ['kroger', 'Kroger', '#0c4da2', ['kroger']],
  ['quiktrip', 'QuikTrip', '#d7182a', ['quiktrip']],
  ['sheetz', 'Sheetz', '#c8102e', ['sheetz']],
  ['loves', "Love's", '#e4002b', ["love's", 'love’s']],
  ['pemex', 'Pemex', '#006847', ['pemex']],
  ['br', 'Petrobras', '#00843d', ['petrobras', 'posto br'], ['br']],
  ['ipiranga', 'Ipiranga', '#0055a5', ['ipiranga', 'posto ipiranga']],
  ['ypf', 'YPF', '#0065bd', ['ypf']],
  ['puma', 'Puma', '#00843d', ['puma']],
  ['indianoil', 'Indian Oil', '#f37022', ['indian oil', 'indianoil']],
  ['hp', 'Hindustan Petroleum', '#0b3c8c', ['hindustan petroleum'], ['hp']],
  ['pertamina', 'Pertamina', '#0067b1', ['pertamina']],
  ['petronas', 'Petronas', '#00a19c', ['petronas']],
  ['ptt', 'PTT', '#0b5fae', ['ptt', 'ป.ต.ท']],
  ['cpc', 'CPC', '#0b5fae', ['台灣中油', 'cpc']],
];

export const BRANDS = Object.fromEntries(LIST.map(([slug, label, color]) => [slug, { slug, label, color }]));

export const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ').trim();

const exact = new Map(), prefixes = [];
for (const [slug, , , pre = [], ex = []] of LIST) {
  for (const a of [...pre, ...ex]) exact.set(norm(a), slug);
  for (const a of pre) prefixes.push([norm(a) + ' ', slug]);
}
prefixes.sort((a, b) => b[0].length - a[0].length);

/** First candidate string that names a known brand wins. Returns a slug or ''. */
export function matchBrand(...candidates) {
  for (const c of candidates) {
    const n = norm(c);
    if (!n) continue;
    if (exact.has(n)) return exact.get(n);
    const hit = prefixes.find(([p]) => n.startsWith(p));
    if (hit) return hit[1];
  }
  return '';
}

/** Names that only say "petrol station" and carry no information. */
const GENERIC = new Set(['peco', 'benzinarie', 'statie peco', 'statie de carburanti', 'gpl', 'gpl auto',
  'statie gpl', 'benzinkut', 'азс', 'fuel', 'gas station', 'petrol station']);
export const isGeneric = s => GENERIC.has(norm(s));

/** Brands without a freely available logo file get a coloured name plate instead. */
const NO_LOGO = new Set(['oscar', 'eko', 'knez', 'petrolbg', 'tirex', 'ukrnafta', 'wog', 'artpetrol', 'vento', 'bemol', 'circlek', 'br']);
export const logoUrl = slug => BRANDS[slug] && !NO_LOGO.has(slug) ? `logos/${slug}.png` : null;

/** Networks that report pump prices to Monitorul Prețurilor. */
export const PRICED = new Set(['petrom', 'omv', 'rompetrol', 'lukoil', 'mol', 'socar', 'gazprom']);
