import { instant, validPeriod } from '../../data/store.ts'
import { coverage } from '../coverage.ts'

// Audit of publication metadata only. A survey month, an embargo, a wire
// timestamp and the time we could verify the document are different facts.
type Sector = 'manufacturing' | 'services'
type Paper = [utcMinute: string, documentId: string]
type Survey = 'ea.pmi' | 'de.pmi' | 'fr.pmi' | 'in.pmi' | 'cn.ratingdog' | 'world.pmi'
type Report = {
  brand: string
  vintage: 'flash' | 'final' | 'monthly'
  fields: Record<string, string>
  documentId: string
  url: string
} & ({ source: 'ISM', wireAt: string, embargoAt: null } |
  { source: 'S&P Global', wireAt: null, embargoAt: string })

const spUrl = 'https://www.pmi.spglobal.com/Public/Home/PressRelease/'
const ismDirectory = 'https://www.prnewswire.com/news/institute-for-supply-management/'
const fields = { manufacturing: 'Manufacturing PMI', services: 'Services PMI Business Activity Index' }

function ism(sector: Sector, [time, documentId]: Paper, page: 1 | 2): Report {
  const id = 'us.ism.' + sector
  // Wire article slugs include the readings. Locate the issuer's original by
  // its unique wire ID and timestamp without retaining the numeric slug.
  return {
    source: 'ISM', brand: 'ISM', vintage: 'monthly', documentId,
    url: ismDirectory + (page === 2 ? '?page=2' : ''),
    wireAt: instant(time + ':00.000Z'), embargoAt: null,
    fields: {
      [id]: sector === 'services' ? 'Services PMI' : 'Manufacturing PMI',
      [id + '.orders']: 'New Orders', [id + '.jobs']: 'Employment', [id + '.prices']: 'Prices',
    },
  }
}

function sp(survey: Survey, brand: string, manufacturing: Paper, services: Paper, flash?: Paper): Report[] {
  const reports: Report[] = []
  function add([time, documentId]: Paper, vintage: Report['vintage'], metrics: Record<string, string>) {
    reports.push({
      source: 'S&P Global', brand, vintage, fields: metrics, documentId, url: spUrl + documentId,
      embargoAt: instant(time + ':00.000Z'), wireAt: null,
    })
  }
  const m = { [survey + '.manufacturing']: fields.manufacturing }
  const s = { [survey + '.services']: fields.services }
  if (flash) add(flash, 'flash', { ...m, ...s })
  add(manufacturing, flash ? 'final' : 'monthly', m)
  add(services, flash ? 'final' : 'monthly', s)
  return reports
}

// Record the actual document IDs and UTC dates on each release. Brand labels
// belong to the documents, not to a perpetual sponsor or a vendor alias.
const audit = {
  checkedAt: '2026-12-28T08:42:38.310Z',
  months: new Map<string, Report[]>([
    ['2026-02', [
      ism('manufacturing', ['2026-03-02T15:00', '302699883'], 2),
      ism('services', ['2026-03-04T15:00', '302702978'], 2),
      ...sp('cn.ratingdog', 'RatingDog',
        ['2026-03-04T01:45', '3eb133c463354543a598a1c3cf37a091'],
        ['2026-03-04T01:45', 'c0a20468aae04c6398bbc6f436ed343d']),
      ...sp('ea.pmi', 'HCOB',
        ['2026-03-02T09:00', 'c4a5714a5217464b8f5bab98782645f0'],
        ['2026-03-04T09:00', '2fda0e818e2047f3b5f1bc7e982f7249'],
        ['2026-02-20T09:00', 'f17937773e05417f94f4a566932753f4']),
      ...sp('de.pmi', 'HCOB',
        ['2026-03-02T08:55', 'd894e3c05bb04ca2b9e19359abc32af1'],
        ['2026-03-04T08:55', '87bb5fda782d437083bedf4e7ce2825f'],
        ['2026-02-20T08:30', '08ad255a1a0b409b9e647933e86baf7f']),
      ...sp('fr.pmi', 'HCOB',
        ['2026-03-02T08:50', 'e580442476a7487ca6cef56daa106982'],
        ['2026-03-04T08:50', 'f1504ecff26b4490b3647ec3cbd77b13'],
        ['2026-02-20T08:15', '1d09236d4cb4464eb0a469167ba8e5ea']),
      ...sp('in.pmi', 'HSBC',
        ['2026-03-02T05:00', '0175a508562a4a85951223c4120becf1'],
        ['2026-03-04T05:00', '49fe7e55020249aaade76de41beae1e3'],
        ['2026-02-20T05:00', '08f81f78b62f40289c6d1c15691abf7a']),
      ...sp('world.pmi', 'J.P.Morgan',
        ['2026-03-04T16:00', 'a0d2b851a1c7426a9252c088cd7888e9'],
        ['2026-03-05T16:00', '432fc67d5912440eb8d677fa4f38762e']),
    ]],
    ['2026-03', [
      ism('manufacturing', ['2026-04-01T14:00', '302730721'], 2),
      ism('services', ['2026-04-06T14:00', '302734026'], 1),
      ...sp('cn.ratingdog', 'RatingDog',
        ['2026-04-01T01:45', '1992d4fdcca54d56be7bf90637ff6540'],
        ['2026-04-03T01:45', '160f0031d2214b8ebad5e538ac4f6bbd']),
      ...sp('ea.pmi', 'S&P Global',
        ['2026-04-01T08:00', 'fb07b69c22f443aa9b7ec52841c6ffc7'],
        ['2026-04-07T08:00', 'a319e0a783f040d0b760d719f6160326'],
        ['2026-03-24T09:00', '2387a013fa0642028096de75a92101d6']),
      ...sp('de.pmi', 'S&P Global',
        ['2026-04-01T07:55', '7bc61f70eb31435c9a90a3e5a5bc9698'],
        ['2026-04-07T07:55', '147fafe8c40c4d278ff93f040cb14177'],
        ['2026-03-24T08:30', '1c454b08170e4161acc986fc25d1cb9a']),
      ...sp('fr.pmi', 'S&P Global',
        ['2026-04-01T07:50', '1b839ea31abf424892ad14abee12a7f8'],
        ['2026-04-07T07:50', 'e29088a9d620420898ff931627970ebb'],
        ['2026-03-24T08:15', 'f2173f3cd5514519ab100fcf34534664']),
      ...sp('in.pmi', 'HSBC',
        ['2026-04-02T05:00', '6030251beded4e3ab5fa9f5b8f9678c1'],
        ['2026-04-06T05:00', 'a13b23129be2438ab62da3443e8c06be'],
        ['2026-03-24T05:00', '347e54bef3694c41ba7d5425d585d7ef']),
      ...sp('world.pmi', 'J.P.Morgan',
        ['2026-04-01T15:00', 'e3be2292cc1d492c9f24226baf83ba4c'],
        ['2026-04-07T15:00', 'f61dc7db28654fc3af4b417848b3a939']),
    ]],
  ]),
}

const targets = coverage.filter(({ id }) => /^(us\.ism|cn\.ratingdog|(ea|de|fr|in|world)\.pmi)\./.test(id))

export function commercialPmi(period: string, asOf: string) {
  if (!validPeriod(period) || period.length !== 7 || period[5] === 'Q') throw Error('invalid_pmi_month')
  const docs = instant(asOf) >= audit.checkedAt ? audit.months.get(period) ?? [] : []
  const rows = targets.map(({ id, name }) => {
    const releases = docs.flatMap(({ fields, ...report }) => fields[id] ? [{
      ...report, field: fields[id], checkedAt: audit.checkedAt,
      releaseDate: (report.source === 'ISM' ? report.wireAt : report.embargoAt).slice(0, 10),
    }] : [])
    return { id, name, status: releases.length ? 'checked_only' : 'not_checked', releases }
  })
  return {
    period, asOf, retention: 'checks_only', documents: docs.length,
    checkedTargets: rows.filter(row => row.releases.length).length, rows,
  }
}
