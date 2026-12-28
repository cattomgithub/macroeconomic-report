import { useState } from 'react'
import type { Brief } from '../server/reader/briefs.ts'
import type { ReaderItem } from '../server/reader/reports.ts'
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
  const load = useRead<ReaderItem[]>('reports')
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
  const results = reports.filter(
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
        <button
          type="button"
          className="link"
          onClick={() => {
            setKind('')
            setAsset('')
          }}
        >
          清除筛选
        </button>
      </search>
      <p className="meta" role="status">
        {results.length
          ? '共 ' + results.length + ' 期。配置观点只反映当时的宏观环境，未计入资产回报。'
          : '暂无符合条件的配置观点。'}
      </p>
      {results.map((item) => {
        const next = reports.find((r) => r.previous?.id === item.id && r.previous.version === item.version)
        return <Edition key={item.id} item={item} next={next} asset={asset} />
      })}
    </>
  )
}

function Edition({ item, next, asset }: { item: ReaderItem; next?: ReaderItem; asset: string }) {
  const views = item.allocations.filter((a) => !asset || a.asset === asset)
  return (
    <section className="review-edition">
      <header>
        <div className="byline">
          <strong>
            {item.period} {names[item.kind]}
          </strong>
          {item.version != null && <span>{versionName(item.version)}</span>}
          <span>
            截至 <time dateTime={item.cutoff}>{time(item.cutoff)}</time>
          </span>
        </div>
        <h2>
          <a href={reportHref(item)}>
            <PhraseTitle title={item.title} />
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
        <Table
          title={item.period + ' ' + names[item.kind] + '配置观点'}
          headers={['资产', '上期证据', '本期证据', '期限']}
        >
          {views.map((v) => {
            const old = item.previous?.allocations.find((a) => a.asset === v.asset)
            return (
              <tr key={v.position}>
                <th scope="row">{v.asset}</th>
                <td>
                  {old && item.previous ? (
                    <a href={reportHref(item.previous, '#part-' + old.position)}>
                      <span className="sr-only">
                        上期{v.asset}证据 {item.previous.period}{' '}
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
                      查看{v.asset}本期证据 {item.period}{' '}
                    </span>
                    {v.stance ?? '见原文'}
                  </a>
                </td>
                <td>{v.horizon || '见原文'}</td>
              </tr>
            )
          })}
        </Table>
        <details className="view-prose">
          <summary>
            {asset || '配置'}观点原文
            <span className="sr-only">
              　{item.period} {names[item.kind]}
            </span>
          </summary>
          {views.map((v) => (
            <div key={v.position}>
              <h3>{v.asset}</h3>
              <p>{v.text}</p>
              {v.outcome && <small>后续结果　{v.outcome}</small>}
            </div>
          ))}
          {views.some((v) => !v.outcome) && (
            <small>{views.every((v) => !v.outcome) ? '尚无验证记录。' : '部分观点尚无验证记录。'}</small>
          )}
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
