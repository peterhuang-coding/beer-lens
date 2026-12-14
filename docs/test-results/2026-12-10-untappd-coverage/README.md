# 当前菜单的 Untappd / 酒厂 / 原厂覆盖审计 · 2026-12-10

## 结论

**原先不是“所有数据都更新完了”；本轮已把 Untappd 款级记录补到 11/14 确认。**

- **Untappd 款级身份：11/14 确认，2/14 版本或批次未决，1/14 未匹配。**
- **有款级评分：11/14**（评分与评分人数均记录；Sunsmasher 2026 刷新为 3.99/818）。
- **本地 SQLite 评分：0/14**（本轮补的是 curated 菜单档案，不是把评分写进 SQLite）。
- **原厂国家映射：14/14。**
- **原厂 taproom 档位：同厂实际档位代理 2/14（RaR 的 Plunder Buddies、Broken Chaos），估算 12/14，精确 actual 0/14。**
- **Untappd 页面没有 taproom 价格**；价格层仍是独立估算/来源台账，不拿 Untappd 评分页当价格证据。

证据：`coverage.json`（逐款）、`current-menu-candidates.json`（脱敏后的 14 款回放输入）。

## 数据来源与边界

- 通过浏览器会话访问 Untappd 站内搜索索引（Algolia `beer` / `brewery`），逐款核对 beer name、brewery、style、ABV、rating_score、rating_count、beer ID、brewery ID、beer slug；核对日期 **2026-12-10**。
- 记录的是 **Untappd 公开索引/页面快照**，不是现场核验，也不代表实时库存。
- `#12 Yule`：Untappd 有 `Yule Mælk Aged In Rum Barrels (2019)`（4.28/275）与无年份 `Yule Mælk Rum Barrel Aged`（4.20/453），菜单未标年份，按 `batch_unresolved` 处理，不套用任一评分。
- `#14 Ghost Berry Blast`：Untappd 同名款为 5.0% ABV、3.88/132；菜单转录为 6.0%，差异超出四舍五入，按 `version_unresolved` 处理，不套用评分。
- `#13 Love Lychee`：Untappd beer/brewery 搜索没有 CORAE 的匹配记录，保持 `unmatched`，不强行归属。
- `#15 Beam me up`：Untappd 为 One Drop Brewing Co 的 `BEAM ME UP*`（5.8%）；菜单 “On drop” 与 “One Drop” 仅差一个字母，按同一酒厂别名处理，并在档案中保留 OCR 差异说明。

## 逐款清单

| # | 酒 | 酒厂（Untappd canonical） | Untappd | 评分/人数 | 原厂国家 | 原厂档 |
|---:|---|---|---|---|---|---|
| 1 | 追随节拍 rhythm seekers | everywhere | 确认 | 4.06/404 | US | 估算 |
| 2 | 凌云 L'Aspiration | Brasserie du Bas-Canada | 确认 | 3.81/1472 | CA | 估算 |
| 3 | 热带狂想 Tropicalia | WILLS | 确认 | 3.98/645 | CA | 估算 |
| 4 | 摸金校尉 Plunder Buddies | RaR Brewing | 确认 | 3.91/716 | US | 同厂实际档位代理 |
| 5 | 街区IPA IPA De Quartier | WILLS | 确认 | 3.94/1047 | CA | 估算 |
| 6 | 战雾 Haze War | Brasserie du Bas-Canada | 确认 | 4.15/1229 | CA | 估算 |
| 7 | 崩#0037 Demoliri#0037 | Messorem | 确认 | 4.16/530 | CA | 估算 |
| 8 | 破碎混沌 Broken Chaos | RaR Brewing（菜单别名 Re Ale Revival） | 确认 | 4.46/393 | US | 同厂实际档位代理 |
| 9 | 星蚀 A Dark | Radiant Beer Co. | 确认 | 3.94/573 | US | 估算 |
| 11 | 烈日下的粉碎机 Sunsmasher 2026 | Holy Goat Brewing | 确认 | 3.99/818 | UK | 估算 |
| 12 | 尤尔朗姆 Yule Aged in Rum Barrels | To Øl | 批次未决 | 不套用 | DK | 估算 |
| 13 | 红颜荔枝 Love Lychee | CORAE | 未匹配 | 无 | CN | 估算 |
| 14 | 幽灵草莓大爆炸 Ghost Berry Blast | Long Live Beerworks | 版本未决 | 不套用 | US | 估算 |
| 15 | 带我飞 Beam me up | One Drop Brewing Co | 确认 | 4.24/196 | AU | 估算 |

## Harness 现在会怎么说

原厂表头新增：

`覆盖：原厂档位 实际精确 0 / 同厂实际档位代理 2 / 估算 12 / 无映射 0；Untappd 款级 已确认 11 / 版本或批次未决 2 / 未匹配 1 / 有评分 11；汇率龄 6 天。`

`款级知识：感官 6 / 酒花 5 / 配料 1 / 工艺 6（共 14 款，未列出的款不猜配方）。`

逐行追加：

- `[同厂实际档位代理] · Untappd已确认 3.91（716）`（#4）
- `[估算] · Untappd已确认 4.06（404）`（其余已确认款）
- `[估算] · Untappd版本未决`（#12/#14）
- `[估算] · Untappd未匹配`（#13）

这样不会把“有原厂估算表”误读成“每款都有 Untappd 数据”，也不会把未决/未匹配款说成已确认。

## 款级知识（本轮新增）

从 11 款已确认 Untappd 酒款页提取酒厂描述，并把原文摘录、中文意译和来源 URL 写入档案。覆盖：

- **感官 6/14**：Tropicalia、Plunder Buddies、Broken Chaos、A Dark、Beam Me Up、Sunsmasher 2026。
- **酒花 5/14**：Plunder（Citra / Citra Lupocore / Simcoe / Strata / Krush）、Haze War（Krush）、Demoliri（Paradisi / Superdelic / Citra / Motueka）、Broken Chaos（Citra / Freestyle Nelson / Motueka Hyperboost / Freestyle Motueka / Freestyle Nectaron）、A Dark（Strata / Nelson / Citra / Simcoe）。
- **配料 1/14**：Sunsmasher 2026（英国杏）。
- **工艺 6/14**：Rhythm Seekers（与 Schilling 合酿）、Plunder、IPA De Quartier、Demoliri、Broken Chaos、Beam Me Up。
- **奖誉 1/14**：A Dark 为 2024 GABF Bronze Medal Winner。

边界：
- 这些是 Untappd 酒款页描述，不代表现场酒单或实时配方；未写酒花的款不补猜。
- A Dark 的 2024 酒厂描述写 6.8% ABV，当前 Untappd 索引与菜单均为 7.1%；保留 7.1 为当前值，并把这一历史描述差异记入 issues。
- 评分/酒花/感官只在 `dossier` 中作为款级 claim；没有来源的款仍然只给风格通性。

## 仍未完成

1. **actual taproom 精确价仍为 0**：Untappd venue 菜单可给杯型但无价格；RaR 的 BeerMenus PDF 只覆盖同厂档位，且未列 Plunder/Broken Chaos 本款。
2. **#13 Love Lychee 无 Untappd 记录**：需要酒厂/进口商页面或现场菜单补充，不能猜。
3. **#12/#14 未决**：需要年份/批次或 ABV 的第二个独立来源。
4. **高 ABV/桶陈款**（#8 9.1%、#12 15%）仍用国家统一档位，可能低估原厂价。
5. tips 统一 10%，El Nido 85 折是否仅外卖、杯子 15% 是否每杯仍缺 venue profile。

## 实际 Web 验证（2026-12-15）

- 同一张已审查菜单图，`/api/chat` 首轮：**14 款，12.197s**；返回 11 款 `confirmed`、1 `batch_unresolved`、1 `version_unresolved`、1 `unmatched`；候选顶层 `rating` 已从 dossier 传播（如 #4 3.91/716）。
- 同一 cookie 会话追问“按酒厂来说，哪个最划算？这个酒吧有85折，杯子再15%”：**12ms**，返回原厂覆盖行 + 款级知识覆盖行 + 逐款 Untappd 评分。
- 同一会话追问“哪款酒花最香？具体用了什么酒花？”：路由到 **beer_knowledge**，**3.593s**；只列有来源的 #4/#6/#7/#8 酒花，并明确说“香气强度是主观感受、没有横向实测”，不替无酒花来源的款补猜。
- 证据：`web-live-origin-reply.json`、`web-live-knowledge-reply.json`；SSE 原文留在本地 job 临时目录，不入库。
- Feishu bot 已用新代码重启并建立长连接；本轮**没有**再次在飞书私聊发图实测，飞书侧沿用此前图片通道证据。

## 证据

- `coverage.json`：逐款身份/评分/原厂映射（由离线回放生成）。
- `current-menu-candidates.json`：脱敏 14 款候选，无图片字节。
- `web-live-origin-reply.json`：真实 Web 原厂追问回复。
- `web-live-knowledge-reply.json`：真实 Web 酒花知识追问回复。
- `docs/test-results/2026-12-09-origin-benchmark/web-origin-reply.json`：新覆盖行/评分标记的离线回复证据。
- `data/menus/elnido-2026-12.json`：本轮新增的 12 条 curated 档案（#10 复用 2026-11 档案，#13 未匹配故不入档）。
