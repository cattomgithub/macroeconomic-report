import { afterEach, expect, it, vi } from 'vitest'
import { afreYtdSample, fetchAfreYtd, parseAfreYtd } from '../../server/collection/afreYtd.ts'

const [sample] = afreYtdSample
const report = (year: string, label: string, stamp: string, value: number) => {
  const title = year + '年' + (label === '全年' ? '' : label) + '金融统计数据报告'
  const result = label + '社会融资规模增量累计为' + value + '万亿元'
  return '<title>' + title + '</title><meta name="ArticleTitle" content="' + title + '">' +
    '<meta name="PubDate" content="' + stamp.slice(0, 10) + '"><h2>' + title + '</h2>' + stamp +
    '<div id="zoom"><p>一、社会融资规模存量同比增长</p><p>二、' + result + '</p>' +
    '<p>初步统计，' + year + '年' + result + '，比上年同期多1亿元。</p></div>'
}
const body = report('2026', '前三季度', '2026-10-14 17:00:04', 27.46)
const reply = (text: string) => new Response(text, { headers: { 'content-type': 'text/html' } })

afterEach(() => vi.useRealTimers())

it('逐季读取官方报告标题和初步统计，全年与季末累计的年月均对齐', async () => {
  vi.useFakeTimers().setSystemTime(sample.knownAt)
  const rows = await fetchAfreYtd('2026-Q3', async () => reply(body))
  expect(rows).toEqual(afreYtdSample)
  for (const [period, article, value] of [
    ['2025-Q4', report('2025', '全年', '2026-01-15 14:59:40', 35.6), 35.6],
    ['2026-Q1', report('2026', '一季度', '2026-04-13 17:00:00', 14.83), 14.83],
    ['2026-Q2', report('2026', '上半年', '2026-07-15 15:00:09', 20.84), 20.84],
  ] as const) {
    const result = await fetchAfreYtd(period, async () => reply(article))
    expect(result[0].observations).toEqual([{ indicatorId: 'cn.afre.ytd', period, value, previous: null, before: null }])
  }
})

it('累计增量与当季、当月、期末余额、部门增量严格分开，不以相近标题补缺', () => {
  const parse = (html: string, at = sample.knownAt) => parseAfreYtd(sample.period, sample.url, html, at)
  for (const bad of [
    body.replace('27.46', '27.45'), body.replaceAll('万亿元', '亿元'), body.replaceAll('增量累计', '存量'),
    body.replaceAll('前三季度社会', '三季度社会'),
    body.replace('2026年前三季度社会', '2026年9月社会'),
    body.replace('初步统计，2026年', '初步统计，2025年'), body.replace('17:00:04', '27:00:00'),
    body.replace('</div>', '<p>二、前三季度社会融资规模增量累计为2万亿元</p></div>'),
  ]) expect(() => parse(bad)).toThrow('check_manually')
  expect(() => parse(body, '2026-10-14T09:00:03.999Z')).toThrow('check_manually')
})

it('按新年份目录发现原稿，未发布、错误期次及限流不以旧数据代替', async () => {
  vi.useFakeTimers().setSystemTime('2027-01-31T00:00:00.000Z')
  const path = '/goutongjiaoliu/113456/113469/2027011511111111111/index.html'
  const page = report('2026', '全年', '2027-01-15 15:00:00', 33)
  const rows = await fetchAfreYtd('2026-Q4', async url => reply(String(url).endsWith(path) ? page :
    '<a href="' + path + '">2026年金融统计数据报告</a>'))
  expect(rows[0].observations[0].value).toBe(33)
  const empty = vi.fn(async () => reply(''))
  await expect(fetchAfreYtd('2026-12', empty)).rejects.toThrow('check_manually')
  await expect(fetchAfreYtd('2027-Q1', empty)).rejects.toThrow('not_due')
  expect(empty).not.toHaveBeenCalled()
  await expect(fetchAfreYtd('2026-Q4', empty)).resolves.toEqual([])
  await expect(fetchAfreYtd('2026-Q4', async () => new Response('', { status: 429 }))).rejects.toThrow('http_429')
})
