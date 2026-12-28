// Monthly files may contain daily rows. Official bulletins may contain several
// vintages or revisions of earlier periods. The schedule always requests a month or quarter.
export const feedFamilies = {
  'fed-rates': ['US-FFR'], 'ecb-rates': ['EA-RATES'], 'boj-rates': ['JP-RATE'],
  'eu-bonds': ['EU-BONDS'], 'it-bonds': ['IT-BONDS'], 'jp-gdp': ['JP-GDP'], 'cn-afre-ytd': ['CN-AFRE'],
  treasury: ['US-UST', 'US-TIPS'], ecb: ['ECB-FX'], jgb: ['JP-JGB'],
  fed: ['US-FED', 'US-TGA'], rrp: ['US-RRP'],
  hicp: ['EA-HICP'], gdp: ['EU-GDP'], 'ea-wages': ['EA-WAGES'],
  'eu-prices': ['EA-PRICES'], 'eu-unemployment': ['EA-LABOR'], 'eu-retail': ['EA-RETAIL'],
  'eu-confidence': ['EA-CONFIDENCE'], 'eu-trade': ['EA-TRADE'], 'de-output': ['DE-OUTPUT'],
  cpi: ['US-CPI'], nfp: ['US-NFP'], 'us-gdp': ['US-GDP'], 'us-budget': ['US-BUDGET'], pce: ['US-PCE'], 'us-trade': ['US-TRADE'],
  claims: ['US-CLAIMS'], 'us-retail': ['US-RETAIL'], gdpnow: ['US-GDPNOW'],
  china: ['CN-CPI', 'CN-PPI', 'CN-MONEY'], // Small historical replay only.
  pmi: ['CN-PMI'], 'cn-gdp': ['CN-GDP'], 'cn-cpi': ['CN-CPI'], 'cn-ppi': ['CN-PPI'],
  'cn-activity': ['CN-ACTIVITY'], 'cn-infra': ['CN-INFRA'], 'cn-trade': ['CN-TRADE'],
  pbc: ['CN-MONEY', 'CN-AFRE', 'CN-AFRE-FLOW', 'CN-LOAN-STOCK'], 'cn-loans': ['CN-LOANS'],
  'cn-housing': ['CN-HOUSING'], lpr: ['CN-LPR'], 'repo-7d': ['CN-REPO'],
  overnight: ['CN-OVERNIGHT'], rrr: ['CN-RRR'],
  'jp-cpi': ['JP-CPI'], 'jp-tokyo': ['JP-TOKYO'], 'jp-wages': ['JP-WAGES'], 'jp-trade': ['JP-TRADE'],
  'jp-spending': ['JP-SPENDING'],
}
export type Feed = keyof typeof feedFamilies
export const quarterly = (feed: string) => ['gdp','us-gdp','cn-gdp','gdpnow','ea-wages','jp-gdp','cn-afre-ytd'].includes(feed)
export const providerOf = (feed: string) => {
  if (feed === 'boj-rates') return 'boj'
  if (feed === 'it-bonds') return 'banca-italia'
  if (feed === 'eu-bonds') return 'riksbank'
  if (feed === 'fed-rates') return 'fed'
  if (feed === 'ea-wages' || feed === 'ecb-rates') return 'ecb'
  if (feed === 'hicp' || feed === 'gdp' || feed.startsWith('eu-') || feed === 'de-output') return 'eurostat'
  if (['us-gdp', 'pce', 'us-trade'].includes(feed)) return 'bea'
  if (['cpi', 'nfp'].includes(feed)) return 'bls'
  if (['cn-loans', 'cn-afre-ytd', 'pbc', 'lpr', 'repo-7d', 'overnight', 'rrr'].includes(feed)) return 'pbc'
  if (['pmi', 'cn-gdp', 'cn-cpi', 'cn-ppi', 'cn-activity', 'cn-infra', 'cn-housing'].includes(feed)) return 'nbs'
  if (['jp-cpi', 'jp-tokyo', 'jp-spending'].includes(feed)) return 'stat-jp'
  return feed
}
