import { archive } from '../../scripts/phase-1/bls.mjs'
import { localDate } from '../collection/csv.ts'
import { isHicp } from '../collection/releaseBasis.ts'
import type { releases } from '../data/tables.ts'

type Edition = typeof releases.$inferSelect

// A calendar, index excerpt, reprint, historical comparison in a later
// bulletin, or provider snapshot cannot establish an original. Admit only
// document families produced by the corresponding official adapters.
const publications: Record<string, [string, RegExp]> = {
  bls: ['www.bls.gov', /^\/news\.release\/archives\/(?:cpi|empsit)_\d{8}\.htm$/],
  nbs: ['www.stats.gov.cn', /^\/sj\/zxfb(?:hjd)?\/\d{6}\/t\d{8}_\d+\.html$/],
  pbc: ['www.pbc.gov.cn', /^\/(?:goutongjiaoliu|zhengcehuobisi|diaochatongjisi)\/.+\/(?:index\.html|\d+\.htm)$/],
  esri: ['www.esri.cao.go.jp', /^\/en\/sna\/data\/sokuhou\/files\/\d{4}\/qe\d{3}(?:_2)?\/(?:gdemenuear?\.html|pdf\/gaiyou\d+_e\.pdf)$/],
  eurostat: ['ec.europa.eu', /^\/eurostat\/(?:en\/web\/products-euro-indicators\/w\/2-\d{8}-ap|api\/dissemination\/statistics\/1\.0\/data\/[\w_]+)$/],
  bea: ['www.bea.gov', /^\/news\/\d{4}\/[\w-]+$/],
  dol: ['oui.doleta.gov', /^\/press\/\d{4}\/\d{6}\.pdf$/],
  fomc: ['www.federalreserve.gov', /^\/newsevents\/pressreleases\/monetary\d{8}a\.htm$/],
  'ecb-policy': ['www.ecb.europa.eu', /^\/press\/pr\/date\/\d{4}\/html\/ecb\.mp\d{6}~\w+\.en\.html$/],
  'boj-policy': ['www.boj.or.jp', /^\/en\/mopo\/mpmdeci\/mpr_\d{4}\/k\d{6}a\.pdf$/],
  'stat-jp': ['www.e-stat.go.jp', /^\/stat-search\/files$/],
  'stat-jp-household': ['www.e-stat.go.jp', /^\/stat-search\/file-download$/],
  mhlw: ['www.mhlw.go.jp', /^\/toukei\/itiran\/roudou\/monthly\/.+\.html$/],
  mofcom: ['data.mofcom.gov.cn', /^\/hwmy\/imexmonth\.shtml$/],
  'customs-jp': ['www.customs.go.jp', /^\/toukei\/shinbun\/trade-st(?:_e\/\d{4}\/\d+e\.xml|\/gaiyo\d{4}_\d{2}\.pdf)$/],
  'us-mts': ['api.fiscaldata.treasury.gov', /^\/services\/api\/fiscal_service\/v1\/accounting\/mts\/mts_table_1$/],
  'ecb-inw': ['data-api.ecb.europa.eu', /^\/service\/data\/INW\//],
  ust: ['home.treasury.gov', /^\/resource-center\/data-chart-center\/interest-rates\/daily-treasury-rates\.csv\//],
  fed: ['www.federalreserve.gov', /^\/releases\/h41\/\d{8}\/$/],
  nyfed: ['markets.newyorkfed.org', /^\/api\/rp\/results\/search\.json$/],
  ecb: ['data-api.ecb.europa.eu', /^\/service\/data\/EXR\//],
  riksbank: ['api.riksbank.se', /^\/swea\/v1\/Observations\/ByGroup\/100\//],
  'banca-italia': ['a2a.bancaditalia.it', /^\/infostat\/dataservices\/export\/EN\/CSV\/ALL\/CUBE\/BANKITALIA\/DIFF\/BMK0200$/],
  'mof-jp': ['www.mof.go.jp', /^\/english\/policy\/jgbs\/reference\/interest_rate\/.+\.csv$/],
}

// Restrict links echoed in a flash to the public data query parameters.
const parameters = new Set([
  'lang', 'time', 'geo', 'unit', 'coicop18', 's_adj', 'na_item', 'indic', 'partner', 'stk_flow',
  'age', 'sex', 'indic_bt', 'nace_r2', 'page', 'layout', 'lid', 'fileKind', 'statInfId', 'filter',
  'page[size]', 'startPeriod', 'endPeriod', 'format', 'type', '_format', 'field_tdr_date_value_month',
  'startDate', 'endDate',
])

export function officialDocument(r: Edition) {
  if (!/^(initial|release|flash|first|second(?:\.revised)?|third|updated|full|final|fixed|current(?:\.ea)?|daily|weekly|revision|correction)(?:\.(?:v|add)\d+)?$/.test(r.vintage)) return false
  if (!['page', 'embargo', 'retrieval', 'schedule'].includes(r.timeBasis)) return false
  // Scheduled timestamps and retrieval clocks cannot stand in for a
  // confirmed publication timestamp (not even when the times coincide).
  if (['page', 'embargo'].includes(r.timeBasis) !== (r.releasedAt !== null)) return false
  const url = URL.parse(r.url)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      r.url !== url.href || !r.locator.trim() ||
      [...url.searchParams.keys()].some(key => !parameters.has(key))) return false
  const { hostname, pathname } = url
  if (r.sourceId === 'census') {
    return r.url === 'https://www.census.gov/retail/marts/www/marts_current.xlsx'
      || r.url === 'https://www2.census.gov/retail/releases/historical/marts/rs' + r.period.slice(2).replace('-', '') + '.xlsx'
  }
  if (!Object.hasOwn(publications, r.sourceId)) return false
  const [host, pattern] = publications[r.sourceId]
  if (hostname !== host || !pattern.test(pathname)) return false
  if (url.search && !['ecb', 'ecb-inw', 'ust', 'stat-jp', 'stat-jp-household', 'nyfed', 'us-mts', 'eurostat'].includes(r.sourceId)) return false
  if (r.sourceId === 'bls') {
    if (!r.releasedAt || r.zone !== 'America/New_York' || !r.releasedAt.startsWith('20')
        || !['US-CPI', 'US-NFP'].includes(r.family) || r.locator.includes('FRASER')) return false
    const day = localDate(r.zone, r.releasedAt)
    return r.period < day.slice(0, 7) && r.url === archive(r.family, day)
  }
  if (r.sourceId === 'esri') {
    const quarter = r.period.slice(2, 4) + r.period[6]
    const suffix = r.vintage.startsWith('first') ? '/' : '_2/'
    return pathname.includes('/' + r.period.slice(0, 4) + '/qe' + quarter + suffix)
  }
  if (r.sourceId === 'eurostat') {
    if (pathname.includes('/api/')) {
      return r.vintage.startsWith('current') && url.searchParams.get('time') === r.period &&
        url.searchParams.getAll('time').length === 1 && (!isHicp(r.family) || pathname.endsWith('/prc_hicp_minr'))
    }
    return !url.search && isHicp(r.family) && !r.vintage.startsWith('current')
  }
  if (r.sourceId === 'stat-jp') return /^\?page=1&layout=datalist&lid=\d{12}$/.test(url.search)
  if (r.sourceId === 'stat-jp-household') return url.search === '?fileKind=1&statInfId=000040270648'
  // PBC annual stock tables are independent of the dated monthly release.
  if (r.family === 'CN-AFRE' && r.vintage.startsWith('current')) return false
  return true
}
