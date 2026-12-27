# Local verification · 27 December 2026

**Release blocked.** A successful live refresh and current search results through the final browser flow are still unverified. No public deployment or push was performed.

[Desktop feed](desktop.png) · [Mobile feed](mobile.png) · [Saved search](saved-search.png) · [Synphagen lookup](synphagen.png)

## Live checks

Initial Google Patents queries returned real tailocin and cell-free records. The tailocin query returned 78 results upstream, including [WO2026249565A1](https://patents.google.com/patent/WO2026249565A1/en) dated 3 December 2026. A separate [Google Patents gateway](https://datatoll.app/google-patents) request returned four enriched records for “tailocin”. These were source checks outside the browser.

The live [WO2015116531A1 record](https://patents.google.com/patent/WO2015116531A1/en) parsed to **Synphagen LLC**, published **6 Aug 2015**, family **53757657**. The app stores this historical document for lookup outside the recent feed. Its screenshot shows the cached result with the upstream disabled.

Direct requests subsequently returned HTTP 503 after an extended pause. The gateway also returned HTTP 503 on live refresh and “phage” search. The opt-in Playwright test stopped on the failed freshness assertion. No assumption is made about when the service will recover.

While the real cooldown was active, Chrome showed a saved-data notice with 10 phage matches and two tailocin matches. The latter were WO2026249565A1 and WO2025253013A1. Refresh preserved all 29 saved publications and the previous timestamp. The entire returned publication array was compared before and after the failed check.

## Local checks

| Check | Result |
| --- | --- |
| TypeScript and production Vite build | Passed on Node 25.6.0 |
| Unit and integration tests | 23 passed. Includes 503 during a batch, restart during cooldown, transaction rollback, coalescing, metadata parsing, ranking and family grouping |
| Chrome UI suite | 6 passed. Network actions simulated separately from the live test |
| Ranking | Tailocin WO2026249565A1 scored 95, phage US20260355267A1 scored 94 and cell-free WO2026179968A1 scored 94. All first eight families matched a direct topic |
| Digest on 27 Dec | 14 days had zero saved matches. 30 days had two families and 90 days had six |
| Clipboard | Exact text read back for 30 and 90 days, 883 and 1,993 characters. The fixed-date run covered the 14-day digest, legacy copy and manual selection fallback |
| Controls | All pages in both directions, filters, sorting, Invitris filings, reset, keyboard search, expansion, credentials dialog and CSV downloads verified. Outbound link URLs checked without visiting every publication |
| Layout | Desktop at 1,440 and 1,024 pixels, mobile at 390 and 320 pixels. No page errors or horizontal overflow in tested flows |

Before sharing, rerun the [live test](../README.md#tests) when service resumes. Check that results include relevant new publications and that refresh checks real data. Repeat verification on the public URL after deployment approval. The Docker and Fly.io deployment has not been run.
