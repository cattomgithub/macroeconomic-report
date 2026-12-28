import { useState } from 'react'
import type { Brief } from '../server/reader/briefs.ts'
import type { ReaderItem, ReaderView } from '../server/reader/reports.ts'
import { briefHref, changeScale, changeUnit, difference, latestPair, qualifier } from './briefCopy.ts'
import { Notice, PhraseTitle } from './reader.tsx'
import {
  Feedback,
  metricHref,
  names,
  reportHref,
  Select,
  Source,
  SourceText,
  Table,
  time,
  useRead,
  value,
  versionName,
} from './shared.tsx'
import './review.css'

export function Review() {
  const load = useRead<ReaderItem[]>('views')
  const reports = load.response?.result.filter((x) => x.allocations.length)
  return (
    <>
      <h1>观点复盘</h1>
      <Feedback load={load} what="配置观点" />
      {reports && (reports.length ? <Published reports={reports} /> : <ObservedChanges />)}
    </>
  )
}

function Published({ reports }: { reports: ReaderItem[] }) {
  const [asset, setAsset] = useState('')
  const [kind, setKind] = useState('')
  const [versions, setVersions] = useState('latest')
  // The archive is ordered by availability. Pick the visible edition before
  // filtering by asset, so an earlier opinion can't stand in for a missing one.
  const latest = new Set<string>()
  const visible = reports.filter((r) => {
    if (versions === 'all') return true
    if (versions === 'first') return r.version === 1
    if (latest.has(r.id)) return false
    latest.add(r.id)
    return true
  })
  const results = visible.filter(
    (r) => (!kind || kind === r.kind) && (!asset || r.allocations.some((a) => a.asset === asset)),
  )
  return (
    <>
      <search className="filters review-filters" aria-label="筛选配置观点">
        <Select
          label="资产类别"
          options={[...new Set(reports.flatMap((r) => r.allocations.map((a) => a.asset)))]}
          selected={asset}
          onChange={setAsset}
        />
        <Select
          label="报告类型"
          options={Object.fromEntries(reports.map((r) => [r.kind, names[r.kind]]))}
          selected={kind}
          onChange={setKind}
        />
        <Select
          label="版本范围"
          options={{ latest: '各期最新', first: '首发版', all: '全部版本' }}
          selected={versions}
          onChange={setVersions}
          empty={null}
        />
        <button
          type="button"
          className="link"
          onClick={() => {
            setKind('')
            setAsset('')
            setVersions('latest')
          }}
        >
          清除筛选
        </button>
      </search>
      <p className="meta" role="status">
        {results.length
          ? '共 ' +
            new Set(results.map((r) => r.id)).size +
            ' 期，' +
            results.length +
            ' 份记录。配置倾向反映当时的宏观环境。'
          : '暂无符合条件的配置观点。'}
      </p>
      {results.map((item) => {
        const next = reports.find((r) => r.previous?.id === item.id && r.previous.version === item.version)
        return <Edition key={item.id + ':' + item.version} item={item} next={next} asset={asset} />
      })}
    </>
  )
}

function Assessment({ view, item }: { view: ReaderView; item: ReaderItem }) {
  const fields = [
    ['判断变化', view.change],
    ['支持证据', view.support],
    ['反方证据', view.counter],
    ['失效条件', view.invalidation],
  ]
  return (
    <section className="assessment">
      <h3>
        {view.asset}　{view.stance ?? '见原文'}
      </h3>
      <a href={reportHref(item, '#part-' + view.position)}>
        查看{view.asset}原文与引用
        <span className="sr-only">
          　{item.period} {versionName(item.version)}
        </span>
      </a>
      <dl>
        {fields.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text || '见原文'}</dd>
          </div>
        ))}
      </dl>
      {fields.some(([, text]) => !text) && <p>{view.text}</p>}
      <dl className="outcomes">
        <div>
          <dt>后续宏观验证</dt>
          <dd>
            {view.outcome || '尚无验证记录'}
            {view.outcome && view.outcomeUrl && <Source url={view.outcomeUrl}>{view.asset}验证依据</Source>}
          </dd>
        </div>
        <div>
          <dt>资产实际表现</dt>
          <dd>
            {view.performance || '暂无可核验数据'}
            {view.performance && view.performanceUrl && (
              <Source url={view.performanceUrl}>{view.asset}行情来源</Source>
            )}
          </dd>
        </div>
      </dl>
      {view.verifiedAt && (
        <small>
          最近核验 <time dateTime={view.verifiedAt}>{time(view.verifiedAt)}</time>
        </small>
      )}
    </section>
  )
}

function Edition({ item, next, asset }: { item: ReaderItem; next?: ReaderItem; asset: string }) {
  const views = item.allocations.filter((a) => !asset || a.asset === asset)
  const edition = item.period + ' ' + names[item.kind] + ' ' + versionName(item.version)
  return (
    <section className="review-edition">
      <header>
        <div className="byline">
          <strong>
            {item.period} {names[item.kind]}
          </strong>
          {item.version != null && <span>{versionName(item.version)}</span>}
          <span>
            数据截止 <time dateTime={item.cutoff}>{time(item.cutoff)}</time>
          </span>
          <span>
            {item.version === null ? '可读' : item.version === 1 ? '首发' : '更新'}{' '}
            <time dateTime={item.availableAt}>{time(item.availableAt)}</time>
          </span>
        </div>
        <h2>
          <a href={reportHref(item)}>
            <PhraseTitle title={item.title} />
            <span className="sr-only">　{edition}</span>
          </a>
        </h2>
        <Notice item={item} />
        <p>{item.changes}</p>
        {next && (
          <a href={reportHref(next)}>
            查看后续复盘　{next.period} {versionName(next.version)}
          </a>
        )}
      </header>
      <div className="views">
        <Table title={edition + '配置观点'} headers={['资产', '上期倾向', '本期倾向', '判断期限']}>
          {views.map((v) => {
            const old = item.previous?.allocations.find((a) => a.asset === v.asset)
            return (
              <tr key={v.position}>
                <th scope="row">{v.asset}</th>
                <td>
                  {old && item.previous ? (
                    <a href={reportHref(item.previous, '#part-' + old.position)}>
                      <span className="sr-only">
                        上期{v.asset}证据 {item.previous.period} {versionName(item.previous.version)}{' '}
                      </span>
                      {old.stance ?? '见原文'}
                    </a>
                  ) : (
                    <span className="meta">暂无</span>
                  )}
                </td>
                <td>
                  <a href={reportHref(item, '#part-' + v.position)}>
                    <span className="sr-only">
                      查看{v.asset}本期证据 {edition}{' '}
                    </span>
                    {v.stance ?? '见原文'}
                  </a>
                </td>
                <td>{v.horizon || '见原文'}</td>
              </tr>
            )
          })}
        </Table>
        <details className="view-prose" key={asset} open={!!asset}>
          <summary>
            {asset || '配置'}依据与后续核验
            <span className="sr-only">　{edition}</span>
          </summary>
          {views.map((v) => (
            <Assessment key={v.position} view={v} item={item} />
          ))}
        </details>
        {item.previous && (
          <small>
            上期为 {item.previous.period} {names[item.kind]} {versionName(item.previous.version)}
          </small>
        )}
      </div>
    </section>
  )
}

// These are changes in published measurements. No allocation, model attribution
// or assessment outcome is inferred when an edition is unavailable.
const columns = ['指标', '口径', '前期', '本期', '变动']
function ObservedChanges() {
  const load = useRead<Brief[]>('briefs')
  const [span, setSpan] = useState(1)
  const items = load.response?.result
  return (
    <section className="review-actual">
      <p className="meta">暂无已发表的配置观点。</p>
      <Feedback load={load} what="历史读数" />
      {items &&
        (items.length ? (
          <>
            <div className="between">
              <h2>指标变化</h2>
              <div className="view-options" role="group" aria-label="比较期数">
                {[1, 3, 6].map((n) => (
                  <button
                    type="button"
                    className="link"
                    key={n}
                    aria-pressed={n === span}
                    onClick={() => setSpan(n)}
                  >
                    {n === 1 ? '上期' : n + ' 期前'}
                  </button>
                ))}
              </div>
            </div>
            <p className="meta" role="status">
              与{span === 1 ? '上期' : span + ' 期前'}比较。国债按交易日，其他指标按月，均用最新修订值。
            </p>
            <div className="review-colheads" aria-hidden="true">
              <span>经济体与报告期</span>
              <div>
                {columns.map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
            </div>
            <ul className="review-groups" role="list">
              {items.map((item) => (
                <Compare key={item.id} item={item} span={span} />
              ))}
            </ul>
          </>
        ) : (
          <p>
            暂无同一口径的历史读数。<a href="/data">查看宏观数据</a>
          </p>
        ))}
    </section>
  )
}

function Compare({ item, span }: { item: Brief; span: number }) {
  const last = latestPair(item)
  const prev = item.rows.at(-1 - span)
  const range = prev ? prev.period + ' 至 ' + last.period : last.period
  const topic = item.topic.startsWith(item.economy) ? item.topic : item.economy + ' ' + item.topic
  return (
    <li>
      <div className="review-topic">
        <h3>
          <a href={briefHref(item)}>{topic}</a>
        </h3>
        <small>
          {range} {qualifier(item)}
        </small>
        <details>
          <summary>
            来源与口径<span className="sr-only">　{topic}</span>
          </summary>
          {item.url ? <Source url={item.url}>{item.source}</Source> : <p>{item.source}</p>}
          {item.names.map((name, i) => (
            <p key={name}>
              {name}　{item.basis[i]}
            </p>
          ))}
          <small>
            <SourceText text={item.usage} />
          </small>
        </details>
      </div>
      <Table title={topic + '，' + range} headers={columns}>
        {(['a', 'b'] as const).map((key, i) => {
          const diff = difference(last[key], prev?.[key] ?? null, changeScale(item))
          return (
            <tr key={key}>
              <th scope="row">
                <a href={metricHref(item.ids[i])}>
                  <span className="sr-only">{topic} </span>
                  {item.names[i]}
                </a>
              </th>
              <td className="review-basis">{item.basis[i]}</td>
              <td className="num">{value(prev?.[key], item.unit)}</td>
              <td className="num">
                <strong>{value(last[key], item.unit)}</strong>
              </td>
              <td className="num">
                <span className={diff === null || diff === 0 ? 'neutral' : diff > 0 ? 'up' : 'down'}>
                  {diff === null ? '缺少前值' : value(diff, changeUnit(item), true)}
                </span>
              </td>
            </tr>
          )
        })}
      </Table>
    </li>
  )
}
