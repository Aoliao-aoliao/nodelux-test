// 图表库入口。ECharts 6 改了默认配色、图例位置和留白，用自带的 v5 主题保持现有图表外观不变。
import * as echarts from 'echarts'
import 'echarts/theme/v5'

export const init = (
  dom: HTMLElement,
  theme?: string | object | null,
  opts?: Parameters<typeof echarts.init>[2],
) => echarts.init(dom, theme ?? 'v5', opts)
export const modifyAlpha = (color: string, alpha: number) => echarts.color.modifyAlpha(color, alpha)
