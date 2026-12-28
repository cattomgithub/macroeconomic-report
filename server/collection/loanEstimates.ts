import { pbcLoanEvidence } from './pbcLoans.ts'

type Evidence = NonNullable<ReturnType<typeof pbcLoanEvidence>>
type Loan = keyof Evidence['amounts']

function input(document: Evidence, id: Loan) {
  const {amounts, ...source} = document
  const amount = amounts[id]
  const factor = amount.unit === '万亿元' ? 10_000 : 1
  // Keep the printed scale, including an integer reported in trillions.
  // This is a display increment, not a confidence interval.
  const stepYi = factor / (10 ** amount.decimals)
  const valueYi = Math.round(amount.value * (10 ** amount.decimals)) * stepYi
  return {...source, ...amount, stepYi, valueYi}
}

// Evidence only. Never emit a Release or use a change in loan balances.
// January itself equals year-to-date and can be the input for February.
export function loanEstimate(id: string, month: string, asOf: string) {
  const end = pbcLoanEvidence(month, asOf)
  if (!end || end.coverage !== 'cumulative_only' || !Object.hasOwn(end.amounts,id)) return null
  const previous = month.slice(0,5) + String(Number(month.slice(5))-1).padStart(2,'0')
  const start = pbcLoanEvidence(previous, asOf)
  if (!start) return null
  const prior = input(start,id as Loan), current = input(end,id as Loan)
  return {
    period:month, indicatorId:id, kind:'cumulative_difference' as const, official:false,
    knownAt: prior.knownAt > current.knownAt ? prior.knownAt : current.knownAt,
    value:current.valueYi - prior.valueYi, unit:'亿元', prior, current,
    note:'当月累计减上月累计。原文末位单位见 stepYi（亿元），舍入和历史修订均可能影响差额。仅供参考，不计作正式单月值。',
  }
}
