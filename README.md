# Invitris patent monitor

v1 runs on Google Patents. For production, move to a credentialed source such as [EPO OPS](https://www.epo.org/en/searching-for-patents/data/web-services/ops).

[Register with the EPO developer portal](https://developers.epo.org/user/register). After approval, sign in, open **My Apps**, select **Add a new App** and name the application for OPS. Copy the consumer key and secret into server environment variables `EPO_OPS_KEY` and `EPO_OPS_SECRET`. The EPO currently offers 4 GB/week at no charge. The credentials are reserved for a future adapter. Setting them alone does not enable OPS.

## Run locally

Use Node.js 24 or newer with npm. From the repository root run `npm run local`. It installs locked dependencies, builds the browser bundle and starts the server at http://127.0.0.1:3000. No API key is required. After installing, `npm run dev` starts Vite with the same API. To serve an existing build run `npm start`.

## Deploy

Use one always-on Fly.io machine in Frankfurt with a persistent 1 GB volume. It keeps both SQLite and upstream scheduling in one place. Hosting and volume charges can apply. No GitHub push is needed.

1. Install [flyctl](https://fly.io/docs/flyctl/install/) and run `fly auth login`, or supply a suitable `FLY_API_TOKEN` through the deployment environment. Choose an organisation with billing and a globally unique app name.
2. With the owner's approval, run `FLY_APP_NAME=your-unique-name FLY_ORG=your-org npm run deploy`. This creates the app on first use and runs [Fly's remote Docker build](https://fly.io/docs/flyctl/deploy/). The [volume mount](https://docs.fly.io/reference/configuration/#the-mounts-section) is declared in fly.toml. Reuse those names to update the same deployment.
3. Open `https://your-unique-name.fly.dev` in a private window. Verify /api/health, real searches, refresh and clipboard over HTTPS before sharing. A successful health check only confirms that the web server responds.

Do not scale to multiple replicas without shared cache and rate-limit coordination. One machine can have brief downtime on deploy or restart. The site has no login. Anyone with the URL can use it and consume the shared search budget. Never enter confidential search terms.

## Data and limits

- **Live data.** The default adapter uses the [DataToll Google Patents endpoint](https://datatoll.app/google-patents), an independent, keyless gateway. One query asks for up to six enriched records. The API returns far fewer than the whole corpus. It can throttle or fail. Its documentation advertises 20 free calls per IP per 24 hours, but the first response in local testing reported just nine remaining. Treat it as a small shared quota. Search terms go to the gateway. Never put secrets in search terms.
- **Freshness.** The server checks one group on start when due and rotates through the monitored groups every 12 hours. A manual refresh checks the next group. Refresh inside Invitris filings requests the company specifically. Refresh reuses the last successful check for five minutes across all users. The timestamp is for the most recent group, not a full scan. Topic queries use an approximately two-year priority window. Text searches are unrestricted by date and combine returned records with matching saved publications. Google can match text outside the abstract. Identical searches are cached for 20 minutes. Ranking and digest windows use publication dates.
- **Resilience.** The UI reads the local database first and polls that database once per minute while visible. The server coalesces duplicate work, serializes upstream calls with a six-second minimum interval, bounds the queue, honors Retry-After and applies exponential backoff. HTTP 503 opens the circuit for at least two minutes. HTTP 429 pauses gateway requests for at least one hour. No retries occur within a request. The cooldown deadline persists in SQLite. An interrupted or invalid batch cannot replace good data. The feed retains up to 3,000 displayed publications and 250 separate recent query caches. A failed search can show previously saved matches. If none exist, the prior view stays in place. The interface labels these cases.
- **Coverage.** A rolling sample can miss filings, jurisdictions, names, translations, amendments and family members. The [WIPO publication timetable](https://www.wipo.int/en/web/pct-system/faqs/faqs) normally puts PCT publication around 18 months after priority. Indexing introduces further delays. Assignee data may reflect original applicants. Always verify ownership, claims and legal status with the relevant office. No legal analysis is provided.
- **Families.** Use source family IDs where available. Google groups results, but the gateway usually omits family IDs. For cross-query duplicates the app approximates a family by priority date plus normalised title. Starter records without family data fall back to title matching. This can split renamed equivalents or merge unrelated documents. CSV leaves unavailable family IDs blank.
- **Scoring.** Title and abstract rules use the strongest match. Direct cell-free, phage and tailocin hits lead. A watch adds two points up to 95. After one year three points are deducted. Explanations reflect the matched terms, not claim interpretation. Each view filters before choosing one representative per family. The CSV and email cover all matching pages.
- **Startup data.** The selected public Google Patents documents in `data/seed.json` were cross-checked against [EMBL-EBI SureChEMBL](https://www.surechembl.org/api/docs), which supplied bibliographic records and abstracts during an outage. Capitalisation and whitespace are normalised. The cache is labelled Saved until the first successful check. Historical records remain visible when newer batches arrive. The wordmark comes from the [Invitris website](https://www.invitris.com/). This project is independent.

## Configuration

Export variables in the server environment. No client-side secrets or local env files are needed.

| Variable | Default | Purpose |
| --- | --- | --- |
| HOST, PORT | 127.0.0.1, 3000 | Production server listener. The container uses 0.0.0.0 and 8080. |
| DB_PATH | .cache/monitor.sqlite | Use a writable persistent file. Fly uses /data/patents.sqlite. |
| AUTO_REFRESH | on | Set to off to disable scheduled checks during tests. |
| GOOGLE_ACCESS | gateway | Set to direct for local Google search and publication parser diagnostics only. The direct endpoints are undocumented and subject to HTTP 503. There is no automatic failover. |
| FLY_APP_NAME, FLY_ORG | unset | Deployment target and billing organisation. |
| FLY_API_TOKEN | unset | Optional alternative to a signed-in Fly CLI. |
| EPO_OPS_KEY, EPO_OPS_SECRET | unset | Future OPS integration only. |

`PatentSource` in `src/server/source.ts` defines search, publication lookup and rate-limit status. Return an inline document when available to avoid extra lookups. Implement the interface with OPS, PatentsView or Lens and wire it in `src/server/api.ts`. Adjust the source disclosure and search syntax when switching. No UI, scoring or persistence rewrite is required.

## Tests

`npm test` exercises ranking, parser behaviour, deduplication, rollback, persistence, backoff and cache safety without network access. `npm run build` includes strict TypeScript checks.

Run `AUTO_REFRESH=off PORT=3430 DB_PATH=:memory: npm start` after building. In a second terminal run `npm run test:e2e -- tests/ui.spec.ts`. The suite uses local Chrome and intercepts upstream actions, reads actual clipboard contents, tests both copy fallbacks, inspects downloaded files, checks current and fixed dates and exercises narrow touch screens. Override BROWSER_CHANNEL or BASE_URL if needed.

Use `LIVE=1 npm run test:e2e -- tests/live.spec.ts` on a fresh instance with scheduling off for the separate real-source test. This consumes quota and intentionally fails on stale data or an upstream outage. Wait out any active cooldown before retrying. Do not treat a cached or offline pass as a release check.

[Local verification results and screenshots](docs/verification.md)
