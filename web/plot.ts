import { init, use, graphic } from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

use([BarChart, LineChart, GridComponent, SVGRenderer])

export type Point = { label: string; value: number | null; earlier?: number | null; second?: number | null }

export function draw(
  element: HTMLElement,
  points: Point[],
  unit = '',
  axis?: (from: number, to: number) => void,
) {
  const chart = init(element, undefined, { renderer: 'svg' })
  const colors = window.matchMedia('(prefers-color-scheme: dark)')
  function render() {
    const style = getComputedStyle(element)
    const fontSize = parseFloat(style.fontSize)
    const color = style.color
    const narrow = element.clientWidth < fontSize * 32
    const mini = element.classList.contains('mini')
    const paired = 'second' in points[0]
    const detailed =
      !mini && !paired && points.length <= (narrow ? 3 : 6) && points.every((p) => String(p.value).length < 9)
    const market =
      element.closest('.market-chart, .data-series') !== null && !paired && !mini && points.length > 8
    const bars = !mini && !paired && points.length <= 8
    const rule = style.getPropertyValue('--rule').trim()
    const prior = style.getPropertyValue('--prior').trim()
    const up = (points.at(-1)?.value ?? 0) >= (points[0]?.value ?? 0)
    const fill =
      market &&
      points[0].value !== null &&
      points.at(-1)?.value != null &&
      points[0].value !== points.at(-1)?.value
    const accent = mini
      ? color
      : style.getPropertyValue(fill ? (up ? '--rise' : '--fall') : '--accent').trim()
    chart.resize()
    if (points[0]?.earlier != null) {
      // Keep both dates on one common scale starting at zero. A stable
      // top/bottom order and direct labels also work without color.
      chart.setOption(
        {
          animation: false,
          grid: { left: 0, right: fontSize * 4.4, top: 0, bottom: 0, containLabel: true },
          xAxis: { type: 'value', show: false, min: 0 },
          yAxis: {
            type: 'category',
            inverse: true,
            data: points.map((p) => p.label),
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { fontSize, color, margin: fontSize * 0.9 },
          },
          series: (['earlier', 'value'] as const).map((key, i) => ({
            type: 'bar',
            silent: true,
            data: points.map((p) => p[key]),
            barMaxWidth: fontSize * 0.85,
            barGap: '50%',
            itemStyle: {
              color: i ? accent : prior,
              borderRadius: [0, 2, 2, 0],
            },
            label: { show: true, position: 'right', color, fontSize, distance: 8, fontWeight: i ? 650 : 400 },
          })),
        },
        true,
      )
      return
    }
    const daily = points.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.label))
    const shortDates = daily && points[0].label.slice(0, 4) === points.at(-1)!.label.slice(0, 4)
    const percent = unit === '%'
    const priceTag =
      market && percent && points.at(-1)!.value !== null && String(points.at(-1)!.value).length <= 6
    const text = style.getPropertyValue('--paper').trim()
    // Tick only the first available trading day of a month. Using every Nth
    // observation can print the same month twice across short holiday weeks.
    const months = new Map<string, number>()
    if (daily && points.length > 96)
      for (const { label } of points) {
        const key = label.slice(0, 7)
        if (!months.has(key)) months.set(key, months.size)
      }
    const offset = points.length > 96 && points[0].label.slice(0, 7) !== points[10]?.label.slice(0, 7) ? 1 : 0
    const every = Math.max(
      1,
      Math.ceil(
        (months.size - offset) / Math.max(2, (element.clientWidth - fontSize * 5) / (fontSize * 5.8)),
      ),
    )
    const ticks = (index: number, label: string) => {
      const key = label.slice(0, 7)
      return (
        (months.get(key) ?? 0) >= offset &&
        ((months.get(key) ?? 0) - offset) % every === 0 &&
        points[index - 1]?.label.slice(0, 7) !== key
      )
    }
    // All series share a scale. A dashed second stroke distinguishes the
    // two lines in high contrast, as well as on black-and-white printouts.
    chart.setOption(
      {
        animation: false,
        grid: mini
          ? { top: 2, bottom: 2, left: 1, right: 1 }
          : {
              top: fontSize * (bars ? 2.5 : 1.4),
              right: fontSize * (priceTag ? 2.2 : bars || market ? 0.5 : 1.8),
              bottom: fontSize * 0.8,
              left: fontSize * (market ? 1.55 : 0.25),
              containLabel: true,
            },
        textStyle: { color, fontSize },
        xAxis: {
          show: !mini,
          type: 'category',
          boundaryGap: bars,
          data: points.map((p) => p.label),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color,
            fontSize,
            hideOverlap: true,
            margin: 12,
            interval: detailed ? 0 : 'auto',
            formatter: (label: string) =>
              months.size ? label.slice(0, 7) : shortDates ? label.slice(5) : label,
            ...(months.size ? { interval: ticks } : {}),
          },
        },
        yAxis: {
          show: !mini,
          type: 'value',
          scale: !bars,
          splitNumber: 4,
          position: market ? 'right' : 'left',
          ...(detailed && bars
            ? {
                min: ({ min, max }: { min: number; max: number }) =>
                  min < 0 ? min - (Math.max(0, max) - min) * 0.24 : 0,
              }
            : {}),
          axisLabel: { color, fontSize, hideOverlap: true, formatter: percent ? '{value}%' : '{value}' },
          splitLine: { show: !market, lineStyle: { color: rule } },
        },
        series: (paired ? (['value', 'second'] as const) : (['value'] as const)).map((key, i) => ({
          type: bars ? 'bar' : 'line',
          silent: true,
          data: points.map((p) => {
            const v = p[key]
            return v != null && v < 0 && detailed ? { value: v, label: { position: 'bottom' } } : v
          }),
          symbol: 'circle',
          symbolSize: 6,
          showSymbol: !mini && points.length < 18,
          barMaxWidth: fontSize * 2.25,
          connectNulls: false,
          itemStyle: { color: i ? prior : accent },
          ...(priceTag
            ? {
                endLabel: {
                  show: true,
                  formatter: '{c}%',
                  fontSize,
                  color: text,
                  backgroundColor: accent,
                  padding: [3, 4],
                  distance: 5,
                },
              }
            : {}),
          ...(market && fill
            ? {
                areaStyle: {
                  origin: 'start',
                  color: new graphic.LinearGradient(0, 0, 0, 1, [
                    { offset: 0, color: accent + '58' },
                    { offset: 1, color: accent + '02' },
                  ]),
                },
              }
            : {}),
          lineStyle: { width: mini ? 1.6 : i ? 2 : 2.4, type: i ? 'dashed' : 'solid' },
          label: { show: detailed, position: 'top', color, fontSize, fontWeight: 600 },
        })),
      },
      true,
    )
    if (priceTag) {
      // Reserve the right axis for the latest reading at its actual Y
      // coordinate. Omit tick labels that would run through that reading.
      const scale = Math.abs(
        Number(chart.convertToPixel({ yAxisIndex: 0 }, 1)) -
          Number(chart.convertToPixel({ yAxisIndex: 0 }, 0)),
      )
      const current = points.at(-1)!.value!
      chart.setOption({
        yAxis: {
          axisLabel: {
            formatter: (v: number) => (Math.abs(v - current) * scale < fontSize * 1.55 ? '' : v + '%'),
          },
        },
      })
    }
    if (axis && !bars && !mini && !paired) {
      axis(
        Number(chart.convertToPixel({ xAxisIndex: 0 }, 0)),
        Number(chart.convertToPixel({ xAxisIndex: 0 }, points.length - 1)),
      )
    }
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
