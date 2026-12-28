import { init, use } from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

use([BarChart, LineChart, GridComponent, SVGRenderer])

export type Point = { label: string; value: number | null }

export function draw(element: HTMLElement, points: Point[]) {
  const chart = init(element, undefined, { renderer: 'svg' })
  const colors = window.matchMedia('(prefers-color-scheme: dark)')
  function render() {
    const style = getComputedStyle(element)
    const fontSize = parseFloat(style.fontSize)
    const color = style.color
    const narrow = element.clientWidth < fontSize * 32
    const detailed = points.length <= (narrow ? 3 : 6) && points.every((p) => String(p.value).length < 9)
    const bars = points.length <= 8
    chart.resize()
    chart.setOption(
      {
        animation: false,
        grid: {
          top: fontSize * 2,
          right: fontSize * 1.3,
          bottom: fontSize * 2.5,
          left: fontSize,
          containLabel: true,
        },
        textStyle: { color, fontSize },
        xAxis: {
          type: 'category',
          axisTick: { show: false },
          data: points.map((p) => p.label),
          axisLabel: { color, fontSize, hideOverlap: true, margin: 12, interval: detailed ? 0 : 'auto' },
          axisLine: { lineStyle: { color: style.getPropertyValue('--rule-strong').trim() } },
        },
        yAxis: {
          type: 'value',
          scale: !bars,
          splitNumber: 4,
          axisLabel: { color, fontSize, hideOverlap: true },
          splitLine: { lineStyle: { color: style.getPropertyValue('--rule-strong').trim(), type: 'dashed' } },
        },
        series: [
          {
            type: bars ? 'bar' : 'line',
            silent: true,
            data: points.map((p) => p.value),
            symbol: 'circle',
            symbolSize: 7,
            showSymbol: points.length < 32,
            barMaxWidth: fontSize * 4,
            connectNulls: false,
            itemStyle: { color: style.getPropertyValue('--accent').trim() },
            lineStyle: { width: 3 },
            label: { show: detailed, position: 'top', color, fontSize, fontWeight: 600 },
          },
        ],
      },
      true,
    )
  }
  const observer = new ResizeObserver(render)
  observer.observe(element)
  colors.addEventListener('change', render)
  render()
  return () => {
    observer.disconnect()
    colors.removeEventListener('change', render)
    chart.dispose()
  }
}
