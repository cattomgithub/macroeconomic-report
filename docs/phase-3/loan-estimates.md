# 人民币贷款单月差分估算

这三列是按中国人民银行金融统计数据报告计算的参考值，单位为亿元。只从同年相邻两份报告的累计新增额相减。负数表示当期累计额低于上月。每年 1 月使用当月明示金额作为 2 月的起点。正式单月观测、覆盖率、趋势和分位均不使用估算。

数字后的括号列出两份原稿中较粗的末位单位，已换为亿元。它描述原文写法，不能视为误差上限。两份报告还可能采用不同的历史修订。点击统计月查看当月原稿，上一行提供上月原稿。每年 1 月只列链接。2025 年 1 月使用两份政府转载，未认定为央行首发。

核验截点为 `2026-12-28T10:46:00.000Z`。用 `node server/collect.ts history-series .local/observed.sqlite cn.loans.rmb 2025-02 2025-02` 可查两端原数、原始单位、小数位数和核验时间。另两个指标为 `cn.loans.households` 和 `cn.loans.enterprise`。

| 统计月及出处 | 各项人民币贷款 | 住户中长期 | 企事业单位中长期 |
| --- | ---: | ---: | ---: |
| [2024-01](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/a46e2ace126b4c4391b512bf4bde01f9/index.html) | 明示 | 明示 | 明示 |
| [2024-02](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/92d0ec2dadd140219750ffd27571ca1a/index.html) | 14,500（100） | -1,038（1） | 12,900（1,000） |
| [2024-03](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/5e836772302043d99354efa62c01029d/index.html) | 30,900（100） | 4,516（1） | 16,000（1,000） |
| [2024-04](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/755eb247554443c3aea852f0f11546a2/index.html) | 7,300（100） | -1,666（1） | 4,100（1,000） |
| [2024-05](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/b59c04b2e581418f9109dcdff76de699/index.html) | 9,500（100） | 514（1） | 5,000（100） |
| [2024-06](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/25bd40fd26ae4b1488369f7df33ffc94/index.html) | 21,300（100） | 3,202（100） | 9,700（100） |
| [2024-07](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/8980a8a6f1414f649d3443cc09352c2b/index.html) | 2,600（100） | 100（100） | 1,300（100） |
| [2024-08](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/41425ee3179143a29c4656e31b6df3d8/index.html) | 9,000（100） | 1,200（100） | 4,900（1,000） |
| [2024-09](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/02a6abaaea894de8b591846e295826e6/index.html) | 15,900（100） | 2,300（100） | 9,600（1,000） |
| [2024-10](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/6a9d1d8c3460445bb190bff0d58e4484/index.html) | 5,000（100） | 1,100（100） | 1,700（100） |
| [2024-11](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/6bfd794fa2a0407d9a1dbddb6fa3f77f/index.html) | 5,800（1,000） | 3,000（100） | 2,100（100） |
| [2024-12](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/5fb867cbec1b4772b8f6f98b5d0ede52/index.html) | 9,900（1,000） | 3,000（100） | 400（100） |
| [2025-01](https://jrj.sh.gov.cn/SCGK194/20250217/01ac96e8b04e4226b2bfbe1b28c0f4ab.html) [转载二](https://jrjgj.suzhou.gov.cn/szdfjr/jrsx/202502/7bb4052662cc4d76a7d9e10c7aaea8ad.shtml) | 明示 | 明示 | 明示 |
| [2025-02](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505068053/index.html) | 10,100（100） | -1,150（1） | 5,400（10,000） |
| [2025-03](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505039987/index.html) | 36,400（100） | 5,047（1） | 15,800（10,000） |
| [2025-04](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505010475/index.html) | 2,800（100） | -1,231（1） | 2,500（100） |
| [2025-05](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505081124/index.html) | 6,200（100） | 746（1） | 3,300（100） |
| [2025-06](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025080618505071886/index.html) | 22,400（100） | 3,353（100） | 10,100（100） |
| [2025-07](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2972dbe4d53540e5a9d0b5781c71480d/index.html) | -500（100） | -1,100（100） | -2,600（100） |
| [2025-08](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/e3120f58ec724fe1811d9dadf67232d2/index.html) | 5,900（100） | 200（100） | 4,700（100） |
| [2025-09](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/dded7449c74144a19171f582bec9ed36/index.html) | 12,900（100） | 2,500（100） | 9,100（100） |
| [2025-10](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/f294561578884c22878d115780ba7c08/index.html) | 2,200（100） | -700（100） | 300（100） |
| [2025-11](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2025121217132789688/index.html) | 3,900（100） | 100（100） | 1,700（100） |
| [2025-12](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026011515015720511/index.html) | 9,100（100） | 100（100） | 3,300（100） |
| [2026-01](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026021317031040775/index.html) | 明示 | 明示 | 明示 |
| [2026-02](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026031317020260950/index.html) | 9,000（100） | -1,815（1） | 8,900（100） |
| [2026-03](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026041317011944771/index.html) | 29,900（1,000） | 2,953（1） | 13,500（100） |
| [2026-04](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026051417030520490/index.html) | -100（1,000） | -3,408（1） | -4,100（100） |
| [2026-05](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026061217051611931/index.html) | 5,200（100） | -571（1） | -200（100） |
| [2026-06](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026071515025183948/index.html) | 16,100（100） | 1,584（1） | 5,600（100） |
| [2026-07](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026081416320925645/index.html) | -3,400（100） | -1,202（1） | -2,300（100） |
| [2026-08](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026091417020862747/index.html) | 600（100） | -822（1） | 3,200（100） |
| [2026-09](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026101417073743604/index.html) | 10,800（100） | 874（1） | 8,900（100） |
| [2026-10](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026111317040354319/index.html) | -1,000（100） | -1,563（1） | 1,600（100） |
| [2026-11](https://www.pbc.gov.cn/diaochatongjisi/116219/116225/2026121417022052141/index.html) | 2,200（100） | -1,157（1） | 4,600（100） |
