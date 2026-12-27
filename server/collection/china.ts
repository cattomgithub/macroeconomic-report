import type { Release } from '../data/types.ts'

// Selected official historical facts only. Page timestamps simulate availability for replay.
function sample(family: string, sourceId: string, url: string, locator: string, at: string,
  values: Record<string, number>): Release {
  const period = '2026-03'
  return {
    family, period, sourceId, url, locator, vintage: 'release', zone: 'Asia/Shanghai', timeBasis: 'page',
    firstSeenAt: null, plannedAt: null, releasedAt: at, knownAt: at,
    observations: Object.entries(values).map(([indicatorId, value]) => ({
      indicatorId, period, value, previous: null, before: null,
    })),
  }
}

const stats = 'https://www.stats.gov.cn/sj/zxfb/202604/t20260410_'
const priceTime = '2026-04-10T01:30:00.000Z'
export const chinaSample = [
  sample('CN-CPI', 'nbs', stats + '1963264.html', '首段，当月全国居民消费价格同比', priceTime, { 'cn.cpi.yoy': 1 }),
  sample('CN-PPI', 'nbs', stats + '1963263.html', '首段，当月全国工业生产者出厂价格同比', priceTime, { 'cn.ppi.yoy': 0.5 }),
  sample('CN-MONEY', 'pbc', 'https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html',
    '一季度金融统计数据报告，第三节及注 5，初步数', '2026-04-13T09:00:00.000Z',
    { 'cn.m1.yoy': 5.1, 'cn.m2.yoy': 8.5 }),
]
