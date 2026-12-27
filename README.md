# macroeconomic-report
Macroeconomic Report

## 第一阶段

经济日历以 **Wind 宏观专用 MCP 为主，富途只做交叉验证**。下列命令从开发机访问已经配置好的 Mac mini。日期按北京时间，运行时会使用两家数据服务的现有授权，不调用生成模型。

```sh
node scripts/phase-1/calendar.mjs --mac cts4 indicators 中国 2026-12-31
node scripts/phase-1/calendar.mjs --mac cts4 indicators 美国 2027-01-13
node scripts/phase-1/calendar.mjs --mac cts4 events 美国 2027-01-28
```

主日历在 `rows`，核对结果在 `crossCheck`。富途失败时保留 Wind。详见[支持范围和状态](docs/phase-1/wind-calendar.md)与[BLS 原稿排障记录](docs/phase-1/bls-access.md)。

中国官方制造业 PMI 使用[发布前快照](docs/phase-1/pmi-2026-12-observation.json)中的 Wind 一致预测作主基准，附机构家数和最高、最低值。富途日历与宏观历史分别对照。[预期差规则](docs/phase-1/pmi-forecast.md)按公布值减各来源预测计算，单位为指数点。以下第一条离线模拟，第二条到计划发布时刻后才查国家统计局，均不重新请求预测或调用模型。

```sh
node scripts/phase-1/pmi-report.mjs --scenario docs/phase-1/pmi-2026-12-observation.json 49.4
node scripts/phase-1/pmi-report.mjs --official docs/phase-1/pmi-2026-12-observation.json
```

[第一阶段核验记录](docs/phase-1/README.md)覆盖六类发布及修订。[四项缺口复测](docs/phase-1/follow-up.md)汇总 [Wind 两种日历](docs/phase-1/wind-calendar.md)、[发布前预测观察](docs/phase-1/previews.md)和 Mac mini 实测。[六篇新样稿](docs/phase-1/reviewed-samples.md)与此前的 [3 月 CPI 样稿](docs/phase-1/cpi-replay.md)均已独立审阅，未正式发布。另见[数据使用权限](docs/phase-1/sources.md)和[双模型与锁屏基线](docs/phase-1/runtime.md)。

在仓库根目录用 Node.js 运行离线测试，无需安装依赖或登录数据服务。

```sh
node --test scripts/phase-1/*.test.mjs
node scripts/phase-1/benchmark.mjs facts
```
