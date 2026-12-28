# 日本财务省日债利率

[日本财务省利率页](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/)提供[历史日表](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv)及[当月日表](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv)。按[财务省说明](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/qa.htm)，这里的 10 年与 30 年利率取自日本固定利率国债的固定期限收益率曲线，半年复利，按东京时间 15:00 的市场价格计算，次一营业日 09:30 公布。与美债比较时仅按各自的当地交易日期配对，两地收盘时刻不同。

## 采集和回填

[日债适配器](../../server/collection/jgb.ts)按东京日历月从两个固定地址中选一个。历史表覆盖多月，只提取目标月。月初若历史文件尚未补齐上月，缺少的日期保持无值。当前文件的月份标题必须匹配请求。当月文件可能含 Shift_JIS 脚注，先严格解码 UTF-8，失败时尝试 Shift_JIS。仅接受英文表头、百分比单位和约定的期限列。

按列名选择 `10Y` 与 `30Y`。单格为空或 `-` 时保留另一期限，负利率和零利率原样读取。周末、日期无效、同日重复或早于下一个营业日 09:30 的数据均转人工核查。[日历核验](history-calendar.md)覆盖 2022 至 2027 年。已核范围内排除日本法定假日、替代休假日和年末年初银行假期，跨出范围仍只按周末规则检查最早可能时刻。实际报价日以财务省文件为准。首次发现和可知时间均取本机采集时刻。

## 实测样本

2026-12-27 18:36:19.417 UTC 从历史表取得 2026 年 4 月的 21 个报价日。下表由本项目选取三天原值，单位为 %。当月表的脚注在引号内有前导空格，修正识别逻辑后于 18:36:56.262 UTC 再次取数，成功解析 12 月 1 至 24 日的 18 天、36 项。两个文件均为 HTTP 200，未登录，未使用付费服务。

| 交易日 | 10 年 | 30 年 |
| --- | ---: | ---: |
| 2026-04-09 | 2.397 | 3.619 |
| 2026-04-10 | 2.439 | 3.638 |
| 2026-04-13 | 2.467 | 3.698 |

来源为日本财务省，本项目摘编。按[财务省网站声明](https://www.mof.go.jp/english/about_mof/notice/index.html)和[日本数字厅 PDL 1.0](https://www.digital.go.jp/en/resources/open_data/public_data_license_v1.0)保留来源、访问时间及整理说明。本项目使用财务省公开的曲线数值，未取得或另行分发日本证券业协会的底层报价。

离线运行 `npm exec -- vitest run tests/phase-3/jgb.test.ts`。测试覆盖历史筛选、期限重排、编码、月份切换、日期及公布时点、零值和缺失、非 CSV 响应与限流。未对历年每个交易日或全部节假日逐一验证。
