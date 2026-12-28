# 美联储突发融资与流动性措施

[美联储理事会 RSS 使用说明](https://www.federalreserve.gov/feeds/feeds.htm)介绍了订阅器自动更新的方式。本项目只订阅其[货币政策新闻稿](https://www.federalreserve.gov/feeds/press_monetary.xml)。[网站声明](https://www.federalreserve.gov/disclaimer.htm)要求署名，使用范围需留意有独立权利声明的第三方材料。这里保留机构名称、公开原文链接、时间和项目自行整理的事实摘要。未抓取历史目录，未保存网页全文或标识，也未向生成模型发送材料。

## 什么情况下会出快讯

[核验程序](../../server/monitor/bulletins.ts)先按美东日期、RSS 标题和时间筛选候选，再从原发布地址核对网页身份、日期、标题、解禁时间、首段的行动声明和后文的适用范围。只有两个环节都通过才出快讯。普通 FOMC 决议、会议纪要、预告、传闻和一般性的调整不进入此通道。

| 可确认的行动 | 正文需要支持的事实 | 官方原稿示例 |
| --- | --- | --- |
| 央行协调加强美元流动性供应 | 互换安排及提高操作频率或下调定价 | [2023 年 3 月 19 日协调行动](https://www.federalreserve.gov/newsevents/pressreleases/monetary20230319a.htm) |
| 建立临时美元互换安排 | 临时互换对象及美元流动性支持 | [2020 年 3 月 19 日临时安排](https://www.federalreserve.gov/newsevents/pressreleases/monetary20200319b.htm) |
| 向符合条件的存款机构提供额外融资 | 新融资计划及抵押贷款 | [2023 年 3 月 12 日融资计划](https://www.federalreserve.gov/newsevents/pressreleases/monetary20230312a.htm) |
| 建立商业票据融资便利 | 设立依据、财政部长批准和对票据发行人的流动性支持 | [2020 年 3 月 17 日 CPFF](https://www.federalreserve.gov/newsevents/pressreleases/monetary20200317a.htm) |
| 建立一级交易商信贷便利 | 设立依据、财政部长批准和隔夜及定期融资 | [2020 年 3 月 17 日 PDCF](https://www.federalreserve.gov/newsevents/pressreleases/monetary20200317b.htm) |

同一天同一类行动共用事件，其他原稿作为补充来源。不同融资工具即使同日公布也会分别建档。程序按明确措辞判定，标题或正文换一种写法可能漏报。只说明公告明确涉及的融资对象，不推断市场反应、实际动用规模或救助结果。

## 时间、失败与恢复

- **官方时点**取原稿解禁时刻，与 RSS 的 GMT 时间及纽约夏令时交叉核对。若原文只标明立即发布，保留美东日期，精确时点留空。首次发现取收到 RSS 的时间，首次核验和快讯发布另记。
- **读取范围**由[订阅调度](../../server/monitor/incidents.ts)控制。公开采集配置下，美联储订阅的常规间隔为 15 分钟，成功窗口回看 1 小时，首次启动前的历史稿不追发。中断时最多回看 72 小时，实际可恢复范围还受 RSS 保留条数影响。每批仅查一份订阅和最多 4 个未核验的定日原稿，已核验链接跳过。
- **原文未通过核验**时，符合来源、链接和日期约束的候选作为线索保存，下一轮继续核对，不发布该条。批次内其他通过核验的原稿可先入库。若 RSS 结构异常、日期错误、域名或路径不合规，整份订阅拒收。失败或超出批量上限时不推进成功时间。订阅仍须能找到待核链接，超过回看窗口或已移出 RSS 的线索无法保证补齐。
- **访问失败**时，适配器只请求一次。HTTP 403 或 429 中止本轮后续请求，调度退避 24 小时。只读官方 HTTPS 地址，不跟随重定向，不使用登录凭据。单次请求超时 15 秒，RSS 上限 128 KiB、原稿 HTML 上限 512 KiB，下载时复核解压后的实际字节数。

## 核验记录

2026 年 12 月 28 日在开发机以 curl 各读取一次官方 RSS 和 2023 年 3 月 19 日原稿，均返回 HTTP 200。RSS 当时有 15 项，最近一项是 12 月 9 日的例行信息。把该订阅交给适配器后没有触发突发快讯。对照实验使用真实历史 HTML、模拟 RSS 条目和模拟时钟，复原美东 17:00 EDT 即 21:00 UTC 的解禁时刻，识别为协调互换行动。这个实验没有验证真实突发事件发生时的发现时延。官网 robots.txt 在本次访问返回找不到页面的 HTML，自动订阅依据为上文的官方 RSS 使用说明。

离线测试覆盖五类行动、非目标信息、同日多稿、历史与未来时间、夏冬令时、链接与身份校验、缺失或矛盾原稿、失败保留线索、拒绝重定向、大小限制、限流后停止和跨批续查。测试只使用构造的简短字段。以下命令在仓库根目录执行。

```sh
TZ=Asia/Shanghai node_modules/.bin/vitest run tests/phase-4/editions.test.ts tests/phase-4/bulletins.test.ts
TZ=America/New_York "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" node_modules/vitest/vitest.mjs run tests/phase-4/editions.test.ts tests/phase-4/bulletins.test.ts
```

Node.js 26.15.1 和 24.22.3 分别通过 14 项美联储适配器测试及 8 项出刊队列测试。本模块未改动 HTML、CSS 或客户端交互，没有运行浏览器或辅助技术验收。
