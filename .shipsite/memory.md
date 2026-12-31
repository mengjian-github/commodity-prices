# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-28 · Inner pages (pricing, contact, updates, guides, legal) use .container.narrow centered at 46rem/736px on desktop — the x=352 offsets the layout check reports are the owner's deliberate design, not a defect. — why: Owner request orq_r1vsbti8ks (met in ver_ce5047a6-748): 窄版正文整体居中，统一左对齐各块，桌面可用宽约 46rem，保留手机原有边距；数据表保留多列+局部横滚，仅“名称+长解释”两列表在 ≤560px 换成上下排列。 (from run_403c230b-f1b)

## Open issues
- 2026-12-30 · Live Stripe cutover remains blocked (re-verified 2026-12-30 on release ver_591e3e97-b44 / CF bec18ef9): domain /api/* responses lack x-shipsite-worker-version and /api/health 404s, so a direct route intercepts API traffi — why: Owner-payments provisioning and removal of the direct API route are external prerequisites; task forbids creating prices/webhooks or changing routes, and keysBound=true forbids secret restore. (from run_e74b0122-d84)
- 2026-12-29 · 2026-12-29 re-verify on release ver_591e3e97-b44 (confirmed live, CF ver bec18ef9): production /api/pay/status keysBound=true mode=live but both live price ids (price_1Uq8YS…/price_1Uq8YT…) are resource_missing on acct_1 — why: Fresh turn-1 verification of this run; cutover still blocked on identical evidence as 2026-12-29 and 2026-12-27 entries. No writes made (keysBound=true, task forbids creating prices/webhooks/routes). (from run_3485c987-d8e)
- 2026-12-29 · 2026-12-29 re-check: production pay cutover still blocked — production /api/pay/status points at price ids price_1Uq8YS…/price_1Uq8YT… that DO NOT exist on Stripe acct_1T3Z7nGILeKe9Uoa; account has zero prices tagged shi — why: Turn-2 verification of commodityprices.org: direct GET /v1/prices/<id> → resource_missing; client-side scan of 212 active prices and 195 products → none tagged prj_8dfdf1f5-ca4; POST /probe/prj_8dfdf1f5-ca4?host=commodityprices.org → 404. (from run_1047c9ee-09f)
- 2026-12-27 · Live payments cutover still blocked on relay probe 404 AND a catalog mismatch: acct_1T3Z7nGILeKe9Uoa (the project's live SHIPSITE_SECRET_PAYMENT_SECRET_KEY account, shared by many sites) has NO prices tagged prj_8dfdf1f5 — why: 2026-12-27 fresh re-check: POST /probe/prj_8dfdf1f5-ca4?host=commodityprices.org → 404 (route map absent; provisioned prj_f85d35b0-9d2 answers 503); GET /v1/prices and /v1/products by metadata shipsite_project_id=prj_8dfdf1f5-ca4 → empty; GET /v1/prices/price_ (from run_65ac08e1-c0a)
- 2026-12-27 · Live payments cutover remains blocked: never write catalog, secrets or webhooks until owner-payments probe passes for prj_8dfdf1f5-ca4 and production's Stripe account matches the relay account. — why: Re-check: POST https://owner-payments-f85d35b0.xjtumj.workers.dev/probe/prj_8dfdf1f5-ca4?host=commodityprices.org still returns 404 (whereas provisioned prj_f85d35b0-9d2 returns 503, proving route-map absence). Relay webhook we_1Up8F6GILeKe9Uoaf1sMUocb is live (from run_33e1c543-3bc)
- 2026-12-26 · Live payments cutover is blocked on platform relay provisioning plus a Stripe account mismatch; never write catalog or secrets before the owner-payments probe passes. — why: 2026-12-26 re-check: POST /probe/prj_8dfdf1f5-ca4?host=commodityprices.org on owner-payments-f85d35b0.xjtumj.workers.dev still returns 404 (route map and group-1 lack the project). Also env SHIPSITE_SECRET_PAYMENT_SECRET_KEY is for Stripe acct_1T3Z7nGILeKe9Uoa (from run_03a72772-e83)
- 2026-12-26 · chg_ux_36a8b1ce242d1324 的 Clarity 队列修复已随 ver_fd4fd3dd-2ea 上线（2026-12-25 15:32 UTC），但加载后JS报错的控制台核验因云浏览器 held 未完成，待浏览器恢复后回放首页与 /contact/ 确认。 — why: 巡检报首页与 /contact/ 加载约1秒触发 JS 报错；修复代码已核对（AnalyticsTags.tsx 无 clarity("init") 入队、各标签独立 try/catch），只差浏览器实测。 (from dijiang:turn_025c3b3241b54f3ba806)
- 2026-12-21 · 本阶段 render_draft 不可用：平台返回 owner_browser_unavailable（站长本月 Cloudflare 浏览器额度已用尽），首页首屏草稿已写好但无法渲染成图。 — why: 错误信息明确要求继续 check_design 与 look_at_reference；后续阶段若额度恢复可直接用本阶段保留的草稿渲染，无需重写设计。 (from run_feb007a9-e5b-design)

## Lessons
_(none yet)_
