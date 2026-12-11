# 图片首轮改为 switch topic + IPA 单位价比价 · 2026-12-08

## 交互变化

以前：发图后直接返回整单逐款解读 + 4 个 picks。
现在：**每张新图先切换话题**：

1. 明确“已切换到这张新酒单（N 款）”，并声明旧菜单不再作为当前上下文；
2. 不展开整单；
3. 问用户想喝什么风格、预算、容量、怕不怕苦；
4. 只给一个“初步建议”，供用户确认方向；
5. 用户接着说“我要喝 IPA，按每100ml比价”时，复用刚保存的整张菜单，筛 IPA 并按单位价重排。

实现位置：`lib/beer-agent/recommendation/reply-builder.ts` 的 `buildNewMenuIntro`、`lib/skills/recommend/execute.ts` 的 `handleImage`。

## 关键路由修复

首轮识图仍返回全部 scored candidates，controller 写入 17 款短期菜单；但 follow-up 路由不能把“我要喝 IPA，按毫升比价”当成新菜单。

- 修复前：`parseMenuInput`/`hasNamedMenuItems` 把这句话当成一条新菜单，STM 从 17 款变成 1 款。
- 修复：有活跃菜单时，带 `比价/性价比/单位价/预算/哪款/要喝/想喝/怕苦/不苦/酒花/经典/价格/序号` 或短风格词的句子优先走 `handleFollowUp`；只有多行、带 `|` 或“价格+容量”的报价行才视为新菜单文本。
- 回归：`tests/pick-selector.test.ts`（switch intro）、`tests/purchase-decision.test.mts`（IPA 每100ml 比价与排除非 IPA）。

## 实际 controller 流程（真实 DeepSeek 图片 + 本地 follow-up）

证据：`switch-topic-flow.json`，临时状态、真实 `public/test-assets/menu-el-nido.png`：

- 首轮图片：**13,616ms**，17 候选；回复为 switch-topic：
  - “已切换到这张新酒单（17 款；…）。旧菜单不再作为当前上下文。”
  - “先不逐款展开。你已经有方向；再告诉我预算、容量…和怕不怕苦，我会按每100ml重排。”
  - 初步建议 #7 故事流浪（双倍干投浑浊IPA，105元/300ml，35元/100ml）。
  - 没有“整单解读”。
- 首轮后 STM：**17 款菜单**。
- Follow-up“我要喝 IPA，按毫升比价，看看哪个性价比高”：**5ms**，菜单仍 17 款，intent `menu_recommend`。
  - 回复逐行列出 IPA 的总价/容量/单位价；
  - 首选 **#8 末日公路 双倍干投浑浊IPA：85元/425ml = 20.00元/100ml**；
  - 备选 #9 怒海求生 80元/300ml = 26.67元/100ml；
  - 明确“单位价低不代表品质更好；币种、消费形式需一致；不能称市场最低价”。
- checks 全部 true：switch intro、提问、整单入 STM、follow-up 保留菜单、per100ml、仅 IPA。

## 边界

- 首轮图是公开测试图 `menu-el-nido.png`，不是用户新拍照片；新照片的实际识别质量需真人发送后复验。
- 真实飞书 bot 需要重启以加载新代码；重启后用户自己发图/追问才是客户端可见验收。
- 原图若含 Wi‑Fi 密码等私人边角，发送前先裁掉/遮掉；bot 会把收到的原图外发给视觉模型。
- 图片首轮的候选全部写入 STM 是刻意设计；不因首轮回复变短而只存一个初步建议。

## 重启

- Web：harness 工作树 `npm run dev`（`.env.local` 已含 all-DeepSeek 配置）。
- Bot：`cd /Volumes/SanDisk2TB/beer-lens-feishu-harness && npm run feishu:bot`。
