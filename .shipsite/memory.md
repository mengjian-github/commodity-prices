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
_(none yet)_

## Open issues
- 2026-12-26 · chg_ux_36a8b1ce242d1324 的 Clarity 队列修复已随 ver_fd4fd3dd-2ea 上线（2026-12-25 15:32 UTC），但加载后JS报错的控制台核验因云浏览器 held 未完成，待浏览器恢复后回放首页与 /contact/ 确认。 — why: 巡检报首页与 /contact/ 加载约1秒触发 JS 报错；修复代码已核对（AnalyticsTags.tsx 无 clarity("init") 入队、各标签独立 try/catch），只差浏览器实测。 (from dijiang:turn_025c3b3241b54f3ba806)
- 2026-12-21 · 本阶段 render_draft 不可用：平台返回 owner_browser_unavailable（站长本月 Cloudflare 浏览器额度已用尽），首页首屏草稿已写好但无法渲染成图。 — why: 错误信息明确要求继续 check_design 与 look_at_reference；后续阶段若额度恢复可直接用本阶段保留的草稿渲染，无需重写设计。 (from run_feb007a9-e5b-design)

## Lessons
_(none yet)_
