/**
 * Shared types + pure helpers for the Atlas page. No React, no side effects.
 * A2_TO_A3 is deliberately a mutable module-level object: the geoData load
 * effect in useAtlas augments it at runtime, and both the hook (visited-country
 * colouring) and the page's SidebarContent read it — they must share one
 * reference, so it lives here rather than inside either consumer.
 */

export interface AtlasCountry {
  code: string
  tripCount: number
  placeCount: number
  firstVisit?: string | null
  lastVisit?: string | null
}

export interface AtlasStats {
  totalTrips: number
  totalPlaces: number
  totalCountries: number
  totalDays: number
  totalCities?: number
}

export interface AtlasData {
  countries: AtlasCountry[]
  stats: AtlasStats
  mostVisited?: AtlasCountry | null
  continents?: Record<string, number>
  lastTrip?: { id: number; title: string; countryCode?: string } | null
  nextTrip?: { id: number; title: string; countryCode?: string } | null
  streak?: number
  firstYear?: number
  tripsThisYear?: number
}

export interface CountryDetail {
  places: import('../../types').AtlasPlace[]
  trips: { id: number; title: string }[]
  manually_marked?: boolean
}

export interface BucketItem {
  id: number
  name: string
  lat: number | null
  lng: number | null
  country_code: string | null
  notes: string | null
  target_date: string | null
}

// Normalize a region name for matching: strip diacritics (the geocoder and the
// bundled boundaries don't always agree on accenting, e.g. "Ile-de-France" vs
// "Île-de-France") and fold dash variants (en/em dash vs hyphen) to a plain
// hyphen, then lowercase. Used to compare a place's cached region_name against
// the admin-1 GeoJSON's name/name_en when the region code itself doesn't match.
export function normalizeRegionName(name: string): string {
  return name
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip combining diacritics
    .replace(/[‐-―]/g, '-') // fold hyphen/dash variants to "-"
    .replace(/\s*-\s*/g, '-') // collapse spaced dashes ("A – B" vs "A-B")
    .toLowerCase()
    .trim()
}

export const ATLAS_VISITED_COLORS = ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#332288', '#56B4E9', '#AA4499', '#44AA99', '#882255']

export function atlasVisitedColorMap(features: { properties?: Record<string, unknown>; geometry?: { coordinates?: unknown }; id?: string }[], visitedCodes: Set<string>): Record<string, string> {
  const neighbors = new Map<string, Set<string>>()
  const edges = new Map<string, string>()
  const codeOf = (feature: typeof features[number]) => String(feature.properties?.ADM0_A3 || feature.properties?.ISO_A3 || feature.properties?.['ISO3166-1-Alpha-3'] || feature.id || '')
  for (const feature of features) {
    const code = codeOf(feature)
    const visit = (node: unknown): void => {
      if (!Array.isArray(node)) return
      if (node.length && Array.isArray(node[0]) && typeof node[0][0] === 'number') {
        for (let i = 1; i < node.length; i++) {
          const point = (p: number[]) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`
          const a = point(node[i - 1] as number[]), b = point(node[i] as number[])
          const edge = a < b ? `${a}|${b}` : `${b}|${a}`
          const other = edges.get(edge)
          if (other && other !== code) {
            ;(neighbors.get(code) || neighbors.set(code, new Set()).get(code)!).add(other)
            ;(neighbors.get(other) || neighbors.set(other, new Set()).get(other)!).add(code)
          } else edges.set(edge, code)
        }
        return
      }
      node.forEach(visit)
    }
    visit(feature.geometry?.coordinates)
  }

  const lab = (hex: string): number[] => {
    const rgb = hex.match(/[\da-f]{2}/gi)!.map(v => parseInt(v, 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const [x, y, z] = [(rgb[0] * .4124 + rgb[1] * .3576 + rgb[2] * .1805) / .95047, rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722, (rgb[0] * .0193 + rgb[1] * .1192 + rgb[2] * .9505) / 1.08883].map(v => v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
  }
  const palette = ATLAS_VISITED_COLORS.map(color => ({ color, lab: lab(color) }))
  const colorMap: Record<string, string> = {}
  const order = [...visitedCodes].sort((a, b) => (neighbors.get(b)?.size || 0) - (neighbors.get(a)?.size || 0) || a.localeCompare(b))
  for (const code of order) {
    const used = [...(neighbors.get(code) || [])].map(neighbor => colorMap[neighbor]).filter(Boolean).map(color => palette.find(entry => entry.color === color)!.lab)
    const best = palette.reduce((choice, candidate) => {
      const distance = used.length ? Math.min(...used.map(other => Math.hypot(candidate.lab[0] - other[0], candidate.lab[1] - other[1], candidate.lab[2] - other[2]))) : Infinity
      return distance > choice.distance ? { color: candidate.color, distance } : choice
    }, { color: palette[0].color, distance: -1 })
    colorMap[code] = best.color
  }
  return colorMap
}

// Convert country code to flag emoji
export function countryCodeToFlag(code: string): string {
  if (!code || code.length !== 2) return ''
  return String.fromCodePoint(...[...code.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65))
}

// ISO-3166-1 alpha-2 → alpha-3 mapping. Two sources feed this table:
//   1. Hardcoded entries below — REQUIRED for any country whose GeoJSON record has no
//      usable ISO_A2: '-99' in Natural Earth data (e.g. France=FRA, Norway=NOR) or null
//      in the geoBoundaries bundle (Kosovo=XKX, a user-assigned ISO code, #1609). The
//      runtime augmentation loop (see geoData useEffect below) skips such features, so
//      those countries MUST be listed here or the A3 fallbacks will silently fail.
//   2. Runtime augmentation — the geoData load effect adds entries for every feature
//      that has a valid ISO_A2, covering territories not present below.
export const A2_TO_A3: Record<string, string> = {"AF":"AFG","AL":"ALB","DZ":"DZA","AD":"AND","AO":"AGO","AG":"ATG","AR":"ARG","AM":"ARM","AU":"AUS","AT":"AUT","AZ":"AZE","BS":"BHS","BH":"BHR","BD":"BGD","BB":"BRB","BY":"BLR","BE":"BEL","BZ":"BLZ","BJ":"BEN","BT":"BTN","BO":"BOL","BA":"BIH","BW":"BWA","BR":"BRA","BN":"BRN","BG":"BGR","BF":"BFA","BI":"BDI","CV":"CPV","KH":"KHM","CM":"CMR","CA":"CAN","CF":"CAF","TD":"TCD","CL":"CHL","CN":"CHN","CO":"COL","KM":"COM","CG":"COG","CD":"COD","CR":"CRI","CI":"CIV","HR":"HRV","CU":"CUB","CY":"CYP","CZ":"CZE","DK":"DNK","DJ":"DJI","DM":"DMA","DO":"DOM","EC":"ECU","EG":"EGY","SV":"SLV","GQ":"GNQ","ER":"ERI","EE":"EST","SZ":"SWZ","ET":"ETH","FJ":"FJI","FI":"FIN","FR":"FRA","GA":"GAB","GM":"GMB","GE":"GEO","DE":"DEU","GH":"GHA","GR":"GRC","GD":"GRD","GT":"GTM","GN":"GIN","GW":"GNB","GY":"GUY","HT":"HTI","HN":"HND","HU":"HUN","IS":"ISL","IN":"IND","ID":"IDN","IR":"IRN","IQ":"IRQ","IE":"IRL","IL":"ISR","IT":"ITA","JM":"JAM","JP":"JPN","JO":"JOR","KZ":"KAZ","KE":"KEN","KI":"KIR","XK":"XKX","KP":"PRK","KR":"KOR","KW":"KWT","KG":"KGZ","LA":"LAO","LV":"LVA","LB":"LBN","LS":"LSO","LR":"LBR","LY":"LBY","LI":"LIE","LT":"LTU","LU":"LUX","MG":"MDG","MW":"MWI","MY":"MYS","MV":"MDV","ML":"MLI","MT":"MLT","MR":"MRT","MU":"MUS","MX":"MEX","MD":"MDA","MN":"MNG","ME":"MNE","MA":"MAR","MZ":"MOZ","MM":"MMR","NA":"NAM","NP":"NPL","NL":"NLD","NZ":"NZL","NI":"NIC","NE":"NER","NG":"NGA","MK":"MKD","NO":"NOR","OM":"OMN","PK":"PAK","PA":"PAN","PG":"PNG","PY":"PRY","PE":"PER","PH":"PHL","PL":"POL","PT":"PRT","QA":"QAT","RO":"ROU","RU":"RUS","RW":"RWA","SA":"SAU","SN":"SEN","RS":"SRB","SL":"SLE","SG":"SGP","SK":"SVK","SI":"SVN","SB":"SLB","SO":"SOM","ZA":"ZAF","SS":"SSD","ES":"ESP","LK":"LKA","SD":"SDN","SR":"SUR","SE":"SWE","CH":"CHE","SY":"SYR","TW":"TWN","TJ":"TJK","TZ":"TZA","TH":"THA","TL":"TLS","TG":"TGO","TT":"TTO","TN":"TUN","TR":"TUR","TM":"TKM","UG":"UGA","UA":"UKR","AE":"ARE","GB":"GBR","US":"USA","UY":"URY","UZ":"UZB","VU":"VUT","VE":"VEN","VN":"VNM","YE":"YEM","ZM":"ZMB","ZW":"ZWE"}
