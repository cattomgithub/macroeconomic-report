// Manual evidence check. The Wind EDB panel is fetched on the development Mac, once per explicit run.
import { pathToFileURL } from 'node:url'
import { probe as calendar } from './calendar.mjs'
import { pmiPanel, windSeries } from './wind.mjs'
import { pmiExpectation } from './pmi-expectation.mjs'

const code = 'M0017126'

export async function audit(args, { query = calendar, panel = pmiPanel, now = Date.now } = {}) {
  const [mode, host, day] = args
  if (args.length !== 3 || mode !== '--personal-study' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host) ||
      !/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) return { result: 'usage' }
  const main = await query(['--mac', host, 'indicators', '中国', day])
  const base = { code, day, consensus: null, surveyCutoff: null, confirmsFirstRelease: false }
  if (main.primary !== 'wind' || main.result !== 'matched') return { ...base, result: 'calendar_unavailable' }
  const target = main.rows.filter(r => r.edbIndexCode === code)
  const [row] = target
  if (target.length !== 1 || row.country !== '中国' || row.source !== '国家统计局' ||
      row.frequency !== '月' || row.unit !== '%' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(row.dataDate) ||
      row.publishDate !== day || !Number.isFinite(Date.parse(row.publishDateTime))) return { ...base, result: 'unverified_event' }

  const stats = await panel(row.dataDate)
  const at = Date.parse(row.publishDateTime), checked = now()
  const before = t => Date.parse(t) < at && Date.parse(t) <= checked
  const snapshot = { ...base, period: row.dataDate, publishAt: row.publishDateTime, windSeries,
    wind: { source: main.source, receivedAt: main.receivedAt, forecast: row.forecast, panel: stats },
    crossCheck: main.crossCheck?.result ?? 'unavailable' }
  const cross = main.crossCheck?.rows?.find(r => r.edbIndexCode === code && r.publishDateTime === row.publishDateTime)
  const secondary = cross?.futunn
  if (secondary && !cross.gaps?.length && secondary.dataDate === row.dataDate &&
      secondary.evidence?.indicatorId === 534 && Date.parse(secondary.eventAt) === at) {
    const history = secondary.evidence.history
    const a = cross.fields.forecast.futunn
    const macro = history?.indicatorId === 1003000042 && history.dataDate === row.dataDate
      ? { indicatorId: history.indicatorId, forecast: history.forecast ?? null, receivedAt: history.observedAt,
          preRelease: before(history.observedAt) && history.present == null } : null
    const searchBefore = before(secondary.receivedAt) && cross.fields.present.futunn === null
    snapshot.futunn = {
      calendar: { indicatorId: 534, forecast: a, receivedAt: secondary.receivedAt, preRelease: searchBefore },
      macro,
      conflict: Number.isFinite(a) && Number.isFinite(macro?.forecast) ? a !== macro.forecast : null,
      preRelease: searchBefore && macro?.preRelease === true,
    }
  }
  if (stats.result !== 'panel_observed' || stats.period !== row.dataDate) return { ...snapshot, result: 'panel_unavailable' }
  if (!Number.isFinite(row.forecast)) return { ...snapshot, result: 'missing_forecast' }
  if (row.forecast !== stats.value) return { ...snapshot, result: 'wind_difference' }
  if (!before(main.receivedAt) || !before(stats.receivedAt) || row.present !== null) {
    return { ...snapshot, result: 'not_pre_release' }
  }
  const record = { ...snapshot, result: 'wind_panel_matched' }
  const expectation = pmiExpectation(record, { now: checked })
  if (!expectation) return { ...snapshot, result: 'unverified_event' }
  return { ...record, expectation }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const record = await audit(process.argv.slice(2))
  if (record.result === 'usage') {
    console.error('Usage: node pmi-forecast.mjs --personal-study SSH_ALIAS YYYY-MM-DD')
    process.exitCode = 2
  } else {
    console.log(JSON.stringify(record))
    if (record.result !== 'wind_panel_matched') process.exitCode = 1
  }
}
