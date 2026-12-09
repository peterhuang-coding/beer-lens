# 当前菜单的 Untappd / 酒厂 / 原厂覆盖审计 · 2026-12-10

## 结论

**不是“所有数据都更新完了”。**

- **Untappd 款级身份：1/14 确认，13/14 未匹配。**
- **有款级评分：1/14**（Sunsmasher 2026，3.99/808，2026-11-15 快照）。
- **本地 SQLite 评分：0/14**。
- **原厂国家映射：14/14**（`On drop → AU` 已补）。
- **原厂 taproom 价：同厂实际档位代理 1/14（RaR），估算 13/14，精确 actual 0/14。**

证据：`coverage.json`（逐款）。

## “所有 Untappd 数据都有酒厂信息吗？”

分两层看：

1. **已 curated 的 16 条 El Nido 2026-11 档案**：每条都有 `brewery`、`brewery_aliases` 和 `sources`；这是另一张菜单的快照，当前 14 款只有 **Sunsmasher 2026** 与它重合。
2. **当前 14 款菜单**：只有 1 款有确认的 Untappd 款级记录；其余 13 款只有 OCR 酒厂文字 + 原厂国家映射，没有已验证的 Untappd 酒款页、酒厂 URL 或评分。不能把它们说成“Untappd 已确认”。

## 逐款清单

| # | 酒 | 酒厂 | Untappd | 评分 | 原厂国家 | 原厂档 |
|---:|---|---|---|---|---|---|
| 1 | 追随节拍 rhythm seekers | everywhere | 未匹配 | 无 | US | 估算 |
| 2 | 凌云 L'Aspiration | Brasserie Du Bas | 未匹配 | 无 | CA | 估算 |
| 3 | 热带狂想 Tropicalia | Wills | 未匹配 | 无 | CA | 估算 |
| 4 | 摸金校尉 Plunder Buddies | RaR | 未匹配 | 无 | US | 同厂实际档位代理 |
| 5 | 街区IPA IPA De Quartier | Wills | 未匹配 | 无 | CA | 估算 |
| 6 | 战雾 Haze War | Brasserie Du Bas | 未匹配 | 无 | CA | 估算 |
| 7 | 崩#0037 Demolition#0037 | Messorem | 未匹配 | 无 | CA | 估算 |
| 8 | 破碎混沌 Broken chaos | Re Ale Revival | 未匹配 | 无 | US | 估算 |
| 9 | 星蚀 A Dark | Radiant | 未匹配 | 无 | US | 估算 |
| 11 | 烈日下的粉碎机 Sunsmasher 2026 | Holy Goat Brewing | **确认** | 3.99/808 | UK | 估算 |
| 12 | 尤尔朗姆 Yule Aged in Rum Barrels | To Øl | 未匹配 | 无 | DK | 估算 |
| 13 | 红颜荔枝 Love Lychee | CORAE | 未匹配 | 无 | CN | 估算 |
| 14 | 幽灵草莓大爆炸 Ghost Berry Blast | Long Live | 未匹配 | 无 | US | 估算 |
| 15 | 带我飞 Beam me up | On drop | 未匹配 | 无 | AU | 估算 |

## Harness 现在会怎么说

原厂表头新增：

`覆盖：原厂档位 实际精确 0 / 同厂实际档位代理 1 / 估算 13 / 无映射 0；Untappd 款级 已确认 1 / 有评分 1 / 未匹配 13；汇率龄 1 天。`

逐行追加：

- `[同厂实际档位代理] · Untappd未匹配`（#4）
- `[估算] · Untappd已确认`（#11）
- `[估算] · Untappd未匹配`（其余）

这样不会把“有原厂估算表”误读成“每款都有 Untappd 数据”。

## 下一步数据更新优先级

1. **补 Untappd 款级页**：为 13 款用 Untappd 搜索/浏览器逐款确认 exact beer + brewery + URL + rating；注意版本/批次；Untappd 页面**没有 taproom 价格**，价格仍要另找带价 taproom 菜单。
2. **补 actual taproom 价**：有带价 Untappd for Business venue / 当前 BeerMenus PDF / Toast / Arryved 的，替换国家估算；没有就保留 `[估算]`。
3. **#7 Demolition#0037 仍是未决**，不要强行匹配；#15 `On drop` 只是酒厂/分发别名，Untappd 身份仍待确认。
4. 高 ABV/限量款（#8/#12）需要更细档位，不能只用国家统一档。
5. 继续用 `npm run origin:fx` 刷新汇率；Untappd 数据更新后重跑本审计。

## 证据

- `coverage.json`：逐款身份/评分/原厂映射。
- `docs/test-results/2026-12-09-origin-benchmark/`：原厂估算回复与覆盖行。
- `data/menus/elnido-2026-11.json`：16 条 curated 来源（不同菜单快照，不能当当前 14 款的覆盖）。
