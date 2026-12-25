# Origin taproom benchmark 接入 harness · 2026-12-09

## 这轮改了什么

用户明确核心价值是“按酒厂比较：本地价 vs 原厂 taproom 价，而不是菜单内每100ml”。本轮把它做成 harness 的底层数据 + 可复现回复：

1. **数据文件**：`data/prices/origin-taproom-estimates.json`
   - 汇率快照（2026-12-08，Frankfurter/ECB）
   - 10% tips
   - 国家/酒厂 draft 档位（16oz/400ml/300ml）
   - 酒厂→国家映射（含 `On drop` 等 OCR 别名）
   - 本地默认：会员 85折、杯子 15%
2. **决策模块**：`lib/beer-agent/recommendation/origin-price.ts`
   - 原厂估算每100ml = 国家档位 × (1+10%) × 汇率 / 容量 × 100
   - 本地每100ml = 菜单价 × 会员/杯子折扣
   - 输出本地 vs 原厂估算、倍数、绝对最低、最不亏、按酒厂排序、IPA 结论
3. **接入 recommend**：`decision.ts`
   - 识别 `原厂/原产/taproom/杯子/85折/会员/折扣/按酒厂/哪个酒厂/溢价` 等问题，优先走 origin benchmark，不再退回菜单内比价。
4. **路由**：
   - `lib/agent/skill-routing.ts` 新增 `originBenchmarkIntent`，controller 在 knowledge 之前路由到 `recommend`。
   - `lib/harness/router-rules.ts` 给 Web harness 加 `follow_up_filter` 规则。
   - `lib/skills/recommend/execute.ts` 的 follow-up 判断包含原厂/杯子/折扣/按酒厂。
5. **Web `/chat` 短期记忆**：`app/api/chat/route.ts` 在 `menu_recommend` 成功后把整张菜单写入该 web 用户+conversation 的 STM；图片后追问才能复用菜单。

## 估算口径

- 原厂 taproom：国家/酒厂 draft 档位 + 10% tips；汇率 2026-12-08。
- 本地：菜单价 × 会员 85折 × 杯子 15%（0.7225）。
- **只有 RaR 的 $8/$10 16oz 档是当前实际 taproom 菜单**；其余是美国/加拿大/英国/丹麦/澳大利亚/中国的档位估算，不是实际报价。
- #11 Holy Goat 菜单写“美国”，但 Untappd venue 在苏格兰 Dundee；数据按 UK/GBP 估，标为估算。
- #15 live OCR 读成 `On drop`；已把它映射到 AU，不再漏成“无原厂估算”。

## Web `/chat` 端到端证据

- 同一浏览器身份 + `conversationId=web-origin-test`：
  1. 发当前 14 款菜单图（白色遮罩 Wi‑Fi 卡）→ switch-topic 短回复，14 candidates，STM 写入。
  2. 追问“按酒厂来说，哪个最划算？这个酒吧有85折，我有杯子再15%” → `follow_up_filter`，返回完整 origin 表：
     - 本地 `0.7225` 折扣；#4 15.65 / 原厂 12.42 = 1.26x；#13 15.65 / 16.50 = 0.95x。
     - 绝对最低 #13/#4；最不亏 #13；IPA 里最划算 #4；按酒厂 CORAE 0.95x、RAR 1.26x、Radiant/Long Live 1.36x，Wills/Brasserie Du Mesorem 2.35x。
- 命令/输出在任务临时目录；关键回复可由 `/chat` 重放。

## 数据覆盖审计（2026-12-09）

当前 2026-12-08 菜单 14 款：

- **实际精确 taproom 报价：0 款**（没有一款有“同款同版本同形式”的公开 taproom 价）。
- **同厂实际档位代理：1 款**（RaR：当前 BeerMenus PDF 的 8oz/16oz house/guest 档；该 PDF 没有 Plunder Buddies）。
- **国家/酒厂档位估算：13 款**。
- **无酒厂国家映射：0 款**（`On drop → AU` 已补）。

来源核查：

- Untappd Long Live（verified）菜单有 12oz/16oz 杯型，但**没有价格**；Ghost Berry Blast 也不在当前 tap list。
- Untappd Holy Goat venue 未验证（last updated 05/05/25），没有菜单/价格。
- BeerMenus：RaR 当前 PDF 可用，但无 Plunder；Brasserie Du Bas 页面 updated 2019，已过期，不当作当前价。
- Long Live / Radiant 等官网不公开 taproom 杯价；Square/Toast 是零售/预定，形式不同。
- 因此 13 款仍是估算，回复逐行标 `[估算]`，RaR 标 `[同厂实际档位代理]`。

Harness 更新：

- 回复头增加 `覆盖：实际精确 X / 同厂实际档位代理 Y / 估算 Z / 无映射 N；汇率龄 D 天`；超过 14 天提示刷新。
- 新增 `scripts/update-origin-fx.mts` 与 `npm run origin:fx`，只更新 FX 快照，不动 taproom 档位。
- 新增 `data/prices/README.md` 记录来源、缺口和更新规则。

## 回归

- 新增 `tests/origin-price.test.mts` 4 个反例：85折+杯子15% 数值、IPA-only 排序、折扣 token、recommend 路径接入；并断言覆盖计数与 `[同厂实际档位代理]` 标记。
- 全量 `npm run check`：**1132/1132 Node、38/38 Python、typecheck、build** 通过（以最终日志为准）。

## 边界

- 原厂价仍是估算层，不是实际 taproom 报价；用户已明确允许估算，回复必须保留 `【原厂 taproom 估算】不是实际报价`。
- 本地 85折来自用户说明；菜单卡写的是“外卖85折”，若只限外卖，堂饮要按原价重算。
- 10% tips 统一加到原厂价；中国/丹麦实际小费习惯可能不同，仍是估算。
- 没有同款 taproom 实际价时，不能拿别款/别国常数替代。
