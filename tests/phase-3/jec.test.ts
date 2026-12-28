import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { blsSample } from '../../server/collection/bls.ts'
import { jecSample, parseJecReport } from '../../server/collection/blsJec.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { evidenceAt, saveCrossCheck } from '../../server/collection/evidence.ts'
import { recordRelease } from '../../server/data/store.ts'

const stamp = '2026-12-28T06:00:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(stamp) })
afterEach(() => vi.useRealTimers())

// Reconstructed cells, no original document in the repository.
const note = 'Source: Bureau of Labor Statistics; JEC Republicans calculations. monthly figures are seasonally adjusted.'
const columns = 'Oct 2026 Sep 2026 M/M change'
const employment = `Employment Situation October 2026 | Released November 06, 2026
 Table 1. Labor Indicators ${columns}
 Payroll jobs Nonfarm 159.293M 159.128M 165K Private 135.961M 135.802M 159K Government 23.332M 23.326M 6K
 Unemployment Official rate (U-3) 4.1% 4.2% −0.1pp
 Labor force participation rate 16 years and over 61.9% 61.8% 0.1pp Prime age
 Table 2. Earnings Indicators ${columns}
 Hourly earnings $32.75 $32.63 All employees Hourly earnings $38.00 $37.86 Weekly earnings
 Table 3. Revisions 1st 2nd 3rd Net revision
 Nonfarm jobs added October 2026 165K September 2026 29K 60K 31K August 2026 162K 133K 186K 24K
 Table 4. ${note}`
const inflation = `November 2026 | Released December 10, 2026
 From October 2026 to November 2026: Headline CPI-U inflation was -0.08 percent. Core CPI-U inflation was 0.24 percent.
 From November 2025 to November 2026: Headline CPI-U inflation was 3.68 percent. Core CPI-U inflation was 2.89 percent.
 Note: Core CPI-U excludes food and energy.
 Table 1. Consumer Price Index inflation Nov 2026 Oct 2026 Nov 2025
 Month-over-month inflation Consumer Price Index -0.08% 0.35% -0.43pp 0.13% -0.21pp
 Core Consumer Price Index 0.24% 0.30% -0.06pp 0.09% 0.15pp Food Consumer Price Index 0.52% 0.47% 0.05pp
 Year-over-year inflation Consumer Price Index 3.68% 4.02% -0.34pp 2.74% 0.94pp
 Core Consumer Price Index 2.89% 2.81% 0.08pp 2.63% 0.26pp
 Table 2. Consumer Price Index 0.01% 0.02% 0.03pp ${note}`

it('就业 PDF 按月核对总量、修订净额和工资口径，拒绝年月错位或旧数据冒充当期', () => {
  const parse = (text: string) => parseJecReport('US-NFP', '2026-10', text)
  expect(parse(employment).observations).toEqual(jecSample[0].observations)
  expect(() => parseJecReport('US-NFP', '2026-11', employment)).toThrow('check_manually')
  for (const input of [employment.replace('Sep 2026', 'Jul 2026'), employment.replace('31K', '30K'),
    employment.replace('All employees', 'Other'), employment.replace('159K', '169K'), employment + employment]) {
    expect(() => parse(input)).toThrow('check_manually')
  }
})

it('CPI 只核较上月和较上年四格，拒绝错期、列差、正文矛盾和模型表代填', () => {
  const parse = (s: string) => parseJecReport('US-CPI', '2026-11', s)
  expect(parse(inflation).observations.map(o => o.value)).toEqual([-0.08, 0.24, 3.68, 2.89])
  for (const text of [inflation.replace('0.24 percent','0.22 percent'), inflation.replace('-0.43pp','0.43pp'),
    inflation.replace('3.68%','3.66%'), inflation.replace('Oct 2026','Oct 2025'), inflation.replace('December 10','December 11'),
    inflation.replace('Table 1.', 'Table 2.'), inflation.replace('Core Consumer', 'Food Consumer')]) {
    expect(() => parse(text)).toThrow('check_manually')
  }
  vi.setSystemTime('2026-12-10T13:29:59Z')
  expect(() => parse(inflation)).toThrow('check_manually')
})

it('事件 API 在发现后单列国会旁证原值与缺口，有 BLS 原稿后按公布精度核对', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-jec-'))
  const path = join(dir, 'test.sqlite')
  const db = openWriter(path, 'replay')
  initializeCatalog(db)
  const app = buildApi(path)
  onTestFinished(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }) })
  const family = 'US-CPI', period = '2026-11'
  const ref = parseJecReport(family, period, inflation, 'index')
  expect(saveCrossCheck(db, ref)).toBe(true)
  expect(saveCrossCheck(db, ref)).toBe(false)
  const base = '/api/events/US-CPI/2026-11'
  expect((await app.inject(base + '?asOf=2026-12-28T05:59:59Z')).statusCode).toBe(404)
  const data = (await app.inject(base)).json()
  expect(data.releases).toEqual([])
  expect(data.verification.state).toBe('no_original')
  expect(data.evidence[0].checks[0]).toMatchObject({
    result: 'no_original', value: -0.08, unit: '%', missingOriginalFields: ['value', 'previous'],
  })
  expect((await app.inject('/api/observations/us.cpi.mom?period=2026-11')).statusCode).toBe(404)
  recordRelease(db, blsSample[1])
  const evidence = () => evidenceAt(db, family, period, stamp)
  expect(evidence()).toMatchObject([{ confirmsRelease: false, checks: [
    { result: 'rounding_boundary' }, { result: 'rounded_match' },
    { result: 'rounded_match', missingOriginalFields: ['previous'] }, { result: 'rounded_match' },
  ] }])
  const changed = structuredClone(ref)
  changed.observations[1].value = 0.32
  changed.knownAt = '2026-12-28T06:01:00.000Z'
  expect(saveCrossCheck(db, changed)).toBe(true)
  expect(evidence()).toHaveLength(1)
  expect(evidenceAt(db, family, period, changed.knownAt)[1]).toMatchObject({
    checks: expect.arrayContaining([expect.objectContaining({ result: 'conflict' })]),
  })
})
