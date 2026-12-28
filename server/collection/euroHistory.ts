import { instant, validPeriod } from '../data/store.ts'
import type { Release } from '../data/types.ts'

// Eurostat Euro indicators, Table 1 (flash) and the components table
// (monthly release). Transcribed annual rates only. See docs/phase-3/eurostat.md.
// The archived pages can incorporate corrections to the original article.
type Bulletin = [date: string, total: number, core: number, energy: number, services: number]
type Vintage = 'flash' | 'final'
type Feed = 'hicp' | 'eu-prices'
const indicators = ['ea.hicp.yoy','ea.core_hicp.yoy','ea.hicp.energy','ea.hicp.services'] as const
const codes = ['TOTAL','TOT_X_NRG_FOOD','NRG','SERV']
const checkedAt = '2026-12-28T09:24:03.000Z'
const archive = new Map<string, Record<Vintage, Bulletin>>([
  ['2026-01', { flash: ['2026-02-04', 1.7, 2.2, -4.1, 3.2], final: ['2026-02-25', 1.7, 2.2, -4, 3.2] }],
  ['2026-02', { flash: ['2026-03-03', 1.9, 2.4, -3.2, 3.4], final: ['2026-03-18', 1.9, 2.4, -3.1, 3.4] }],
  ['2026-03', { flash: ['2026-03-31', 2.5, 2.3, 4.9, 3.2], final: ['2026-04-16', 2.6, 2.3, 5.1, 3.2] }],
  ['2026-04', { flash: ['2026-04-30', 3, 2.2, 10.9, 3], final: ['2026-05-20', 3, 2.2, 10.8, 3] }],
  ['2026-05', { flash: ['2026-06-02', 3.2, 2.5, 10.9, 3.5], final: ['2026-06-17', 3.2, 2.6, 10.8, 3.5] }],
  ['2026-06', { flash: ['2026-07-01', 2.8, 2.4, 8.7, 3.2], final: ['2026-07-17', 2.8, 2.4, 8.5, 3.2] }],
  ['2026-07', { flash: ['2026-07-31', 2.9, 2.5, 10, 3.3], final: ['2026-08-19', 2.9, 2.5, 10.3, 3.3] }],
  ['2026-08', { flash: ['2026-09-01', 3.3, 2.4, 14.3, 3], final: ['2026-09-17', 3.2, 2.4, 14.3, 3] }],
  ['2026-09', { flash: ['2026-10-02', 3.8, 2.5, 18.8, 3.2], final: ['2026-10-16', 3.8, 2.5, 18.9, 3.2] }],
  ['2026-10', { flash: ['2026-11-04', 4, 2.5, 20.8, 3.3], final: ['2026-11-18', 4, 2.6, 21, 3.3] }],
  ['2026-11', { flash: ['2026-12-01', 3.7, 2.4, 18.1, 3.1], final: ['2026-12-17', 3.7, 2.4, 17.9, 3.1] }],
])

function article(date: string) {
  const [year, month, day] = date.split('-')
  return { date, url: 'https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/2-' + day + month + year + '-ap' }
}

// Independent comparison with the FLS / FIN fields of prc_hicp_fpd.
// Store only differences. They never replace a dated bulletin.
type IndicatorId = typeof indicators[number]
type Mismatch = [period: string, id: IndicatorId, vintage: Vintage, apiValue: number]
const disputed: Mismatch[] = [
  ['2026-02','ea.hicp.energy','flash',-3.1],
  ['2026-02','ea.hicp.services','final',3.3],
  ['2026-03','ea.core_hicp.yoy','flash',2.2],
  ['2026-04','ea.hicp.yoy','flash',3.1],
  ['2026-04','ea.hicp.yoy','final',3.1],
  ['2026-05','ea.hicp.energy','flash',11],
  ['2026-05','ea.hicp.energy','final',10.9],
  ['2026-05','ea.core_hicp.yoy','flash',2.6],
  ['2026-06','ea.hicp.energy','final',8.6],
  ['2026-06','ea.hicp.services','final',3.3],
  ['2026-07','ea.hicp.yoy','final',3],
  ['2026-08','ea.hicp.yoy','flash',3.2],
  ['2026-10','ea.core_hicp.yoy','flash',2.6],
]

// A subsequent monthly bulletin or revision notice can explain a
// difference between the first formal release and the current API.
type Difference = [period: string, id: IndicatorId, current: number, laterDate: string, revised: boolean]
const differences: Difference[] = [
  ['2026-02','ea.hicp.services',3.3,'2026-07-01',true],
  ['2026-05','ea.hicp.energy',10.9,'2026-10-16',false],
  ['2026-06','ea.hicp.energy',8.6,'2026-12-17',false],
  ['2026-06','ea.hicp.services',3.3,'2026-12-17',false],
  ['2026-07','ea.hicp.yoy',3,'2026-12-17',false],
  ['2026-09','ea.hicp.energy',19,'2026-11-18',true],
]
const currentAt = (id: string) => id === 'ea.hicp.yoy' ? '2026-12-28T09:17:14.119Z' : '2026-12-28T09:17:16.834Z'
const firstAt = (id: string) => id === 'ea.hicp.yoy' ? '2026-12-28T09:19:58.434Z' : '2026-12-28T09:21:17.983Z'
// EA and EA21 were read side by side, including all 44 annual rates and
// 88 FLS / FIN cells per geography. See Eurostat HICP Manual table 11.4.28.
const comparedAt = '2026-12-28T10:45:51.887Z'
const comparisonUrl = (dataset: string) =>
  'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/' + dataset +
  '?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-11&geo=EA&geo=EA21&unit=RCH_A' +
  '&coicop18=TOTAL&coicop18=TOT_X_NRG_FOOD&coicop18=NRG&coicop18=SERV'
const vintages = ['flash','final'] as const
const ratesUrl = (dataset: 'prc_hicp_fpd' | 'prc_hicp_minr', id: string) =>
  'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/' + dataset
    + '?lang=en&sinceTimePeriod=2026-01&untilTimePeriod=2026-12&'
    + (id === 'ea.hicp.yoy' ? 'geo=EA21&unit=RCH_A&coicop18=TOTAL'
      : 'coicop18=TOT_X_NRG_FOOD&coicop18=NRG&coicop18=SERV&geo=EA21&unit=RCH_A')

// The three-argument form reports historical conflicts. For a calculation
// or active warning, require the disputed reading and a current-table
// edition. Fetching the same unresolved number again is not a correction.
export function hicpConflict(indicatorId: string, period: string, asOf: string,
  actual?: {value: number, knownAt: string, vintage: string}): boolean {
  if (instant(asOf) < checkedAt || (!actual && asOf >= comparedAt)) return false
  return differences.some(([target,id,value,,revised]) => !revised && target === period && id === indicatorId &&
    (!actual || (actual.knownAt >= currentAt(id) && actual.knownAt <= asOf &&
      /^current(\.v\d+)?$/.test(actual.vintage) && actual.value === value)))
}

export function hicpEvidence(period: string, asOf: string) {
  if (!validPeriod(period) || period.length !== 7 || period.includes('Q')) throw new Error('invalid_month')
  const reviewed = archive.get(period)
  if (instant(asOf) < checkedAt || !reviewed) return null
  const original = {
    period, checkedAt, area: 'EA21', unit: 'RCH_A', classification: 'coicop18',
    documents: vintages.map(vintage => ({ vintage, ...article(reviewed[vintage][0]) })),
    firstTable: {
      dataset: 'prc_hicp_fpd',
      conflicts: disputed.filter(([p]) => p === period).map(([,id,vintage,apiValue]) => ({
        id, vintage, apiValue, receivedAt: firstAt(id), url: ratesUrl('prc_hicp_fpd',id),
        bulletinValue: reviewed[vintage][indicators.indexOf(id)+1],
      })),
    },
    currentTable: {
      dataset: 'prc_hicp_minr',
      differences: differences.filter(([p]) => p === period).map(([,id,current,laterDate,revised]) => ({
        id, current, receivedAt: currentAt(id), url: ratesUrl('prc_hicp_minr',id), final: reviewed.final[indicators.indexOf(id)+1],
        status: revised ? 'documented_revision' : 'unresolved_conflict', laterDocument: article(laterDate),
      })),
    },
  }
  if (asOf < comparedAt) return original
  return {
    ...original, area:'EA', checkedAt:comparedAt,
    firstTable: {
      dataset:original.firstTable.dataset, conflicts:[], matched:8,
      receivedAt:'2026-12-28T10:42:20.812Z', url:comparisonUrl('prc_hicp_fpd'),
    },
    currentTable: {
      dataset:original.currentTable.dataset,
      differences:original.currentTable.differences.filter(d=>d.status==='documented_revision').map(d=>({
        ...d, receivedAt:'2026-12-28T10:42:17.233Z', url:comparisonUrl('prc_hicp_minr'),
      })),
    },
    fixedComposition: {
      area:original.area, status:'different_composition',
      method:'https://ec.europa.eu/eurostat/documents/3859598/18594110/KS-GQ-24-003-EN-N.pdf#page=336',
      firstTableDifferences:original.firstTable.conflicts,
      currentTableDifferences:original.currentTable.differences.filter(d=>d.status==='unresolved_conflict')
        .map(d=>({...d,status:'different_composition'})),
    },
  }
}

export function reviewedHicp(feed: Feed, period: string, asOf: string): Release[] {
  if (feed !== 'hicp' && feed !== 'eu-prices') throw new Error('invalid_feed')
  const evidence = hicpEvidence(period,asOf)
  if (!evidence) return []
  const indexes = feed === 'hicp' ? [0] : [1,2,3]
  return evidence.documents.map(({vintage,date,url}) => {
    const [, ...values] = archive.get(period)![vintage]
    const edition = vintage === 'flash' ? '快报' : '首次正式月报'
    return {
      family: feed === 'hicp' ? 'EA-HICP' : 'EA-PRICES', period, sourceId: 'eurostat', vintage,
      url, locator: 'Euro indicators，' + date + ' ' + edition + '，EA21，' + period +
        '，同比 %，ECOICOP 2，' + indexes.map(i => codes[i]).join('、'),
      zone: 'Europe/Luxembourg', timeBasis: 'retrieval', plannedAt:null, releasedAt:null,
      firstSeenAt: checkedAt, knownAt: checkedAt,
      observations: indexes.map(i => ({indicatorId:indicators[i], value:values[i], period, previous:null, before:null})),
    }
  })
}
