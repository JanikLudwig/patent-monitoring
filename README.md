# Invitris patent monitor

Data comes from [EPO Open Patent Services](https://developers.epo.org/apis/ops-v32) (OPS), the European Patent Office's official API. The app needs a free OPS key and secret. Google Patents is used only for "open the full document" links. Nothing is scraped.

## Get EPO OPS credentials

1. [Register with the EPO developer portal](https://developers.epo.org/user/register) and sign in.
2. Open **My Apps** and choose **Add a new App**. Name it and select the OPS API.
3. Copy the **Consumer Key** and **Consumer Secret**. Set them as `EPO_OPS_KEY` and `EPO_OPS_SECRET` in the server environment. Never put them in the repository.

The free tier allows about 4 GB of data a week. Normal use of this app needs a few MB a week (see [Quota](#quota)).

## Run locally

Requires Node.js 24 or newer.

```sh
npm ci && npm run build
node --env-file=/path/to/ops.env src/server/main.ts   # file holds EPO_OPS_KEY=… and EPO_OPS_SECRET=…
```

The app runs at http://127.0.0.1:3000. `npm start` works as well if the two variables are exported in your shell. Without credentials, the app serves the bundled data, and Refresh and the status line say that no EPO credentials are configured. `npm run dev` starts Vite with the same API.

## Deploy on Render

The repository includes a Dockerfile. In Render, create a **Web Service** from this repository with these settings:

- **Language:** Docker
- **Health check path:** `/api/health`
- **Environment:** `EPO_OPS_KEY` and `EPO_OPS_SECRET`. Nothing else is required, and Render sets `PORT` itself.

Each push to the deployed branch redeploys. On the free instance type the service sleeps after 15 minutes without traffic, and its disk is not kept. When it wakes, it starts from the bundled data (`data/seed.json`) and checks EPO for anything published since. That check takes about three requests and under 1 MB. The first visit after a sleep takes 30 to 60 seconds. A paid instance stays awake.

`fly.toml` and `npm run deploy` remain for a Fly.io deployment with a persistent volume. Set the same two secrets with `fly secrets set`.

## How data stays current

- **Background checks.** The server checks EPO about 3 seconds after starting and then every 6 hours. Refresh starts the same check, and the page shows its progress.
- **Only new data.** Each check runs three grouped searches: core topics, adjacent topics and watched assignees. It asks only for publications since the previous check, with a 21-day overlap because EPO indexes some documents late. Searches return publication numbers, which are cheap. Full records are fetched only for patent families the app has not seen before. Irrelevant documents are remembered, so they are never fetched twice.
- **Repeat clicks.** A Refresh within 5 minutes of a completed check reuses that check. Identical searches within 30 minutes reuse the stored result. Concurrent identical requests share one job.
- **Pacing.** Every request reads EPO's `X-Throttling-Control` header. The app stays 10% below the advertised per-minute allowance, and below that when the signal turns yellow or red. A black signal pauses requests for a minute.
- **Failures.** HTTP 403, 429 and 5xx responses open a circuit breaker with exponential backoff and honour `Retry-After`. A rejected hourly quota pauses for an hour, and a rejected weekly quota for a day. The pause is stored in SQLite and survives restarts.
- **No data loss.** Writes only add or complete records and never delete or blank them. A check that fails part-way keeps what it found, is not reported as complete, and the page says what happened.
- **Tracked terms.** After a search, **Track in feed** adds the term to every future check. The app first asks EPO how many publications matched in the past year (one request). If that is over 1,500, it refuses the term as too broad; otherwise it fetches the past year's matches into the feed. Up to 12 terms can be tracked, and each one is a chip that removes it again. Terms are stored on the server, with a copy in the browser so they come back after a free-tier restart.
- **Search.** Matching stored records appear immediately. The live EPO search adds results from the past year, the full last 60 days for broad terms, and older matches for narrow ones. Each search fetches at most 40 new families. If EPO is unavailable, the page says so and shows the saved matches.

## Quota

The app reads `X-RegisteredQuotaPerWeek-Used` from each response and shows the week's usage under **Sources & limits**. Above 75% of `EPO_OPS_WEEKLY_QUOTA_BYTES` (default 4 GB), automatic checks and live search stop, while manual Refresh still works. Measured costs: the two-year backfill in `npm run seed` used about 33 MB, filling in missing English abstracts about 21 MB more, an incremental check well under 1 MB, a search up to about 0.4 MB, and tracking a narrow term well under 1 MB.

## Data and limits

- **Coverage.** OPS covers more than 100 patent authorities, including WO, EP, US, CN, JP and KR, and is updated weekly. Searches match titles and abstracts only, not claims or full text, so a term that appears only in the claims is not found.
- **Publication lag.** Applications are normally published 18 months after their priority date, and indexing adds days to weeks. The newest inventions are not visible yet.
- **Families.** Records are grouped by EPO DOCDB family ID. The app shows one member per family and prefers WO, then EP, then US, because those carry English abstracts.
- **Names and abstracts.** Applicant names are as filed and may not reflect current ownership. Names in Chinese, Japanese or Korean script are shown in EPO's romanised form. Some documents have no English abstract, and the page says so.
- **Legal status.** Legal status is not checked, and no legal analysis is provided. Verify ownership, claims and status with the relevant office.
- **Scoring.** The strongest title or abstract match sets the score. Direct cell-free, phage and tailocin matches score 85 to 95. Adjacent topics such as mRNA manufacturing, GMP automation, personalised therapies and protein design are capped lower, so repeated generic terms cannot outrank a direct match. A watched assignee adds 2 points, and publications more than a year old lose 3. The "why it matters" line describes the matched terms, not the claims.
- **Startup data.** `data/seed.json` is a two-year OPS backfill of every topic and watched assignee, created with `npm run seed`. It also includes WO2015116531A1 so that publication can be looked up offline. Rebuild it occasionally so that a fresh container needs only a small catch-up check.

The wordmark comes from the [Invitris website](https://www.invitris.com/). This project is independent.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| EPO_OPS_KEY, EPO_OPS_SECRET | unset | OPS credentials. Required for live data. |
| EPO_OPS_WEEKLY_QUOTA_BYTES | 4000000000 | Weekly allowance used for the 75% budget guard. |
| HOST, PORT | 127.0.0.1, 3000 | Listener. The container uses 0.0.0.0, and Render supplies PORT. |
| DB_PATH | .cache/monitor.sqlite | SQLite file. The container uses /data/patents.sqlite. |
| AUTO_REFRESH | on | Set to off to disable background checks, for example in tests. |
| TRUST_PROXY | unset | Set when a proxy other than Render's sets X-Forwarded-For. |

`PatentSource` in `src/server/source.ts` defines the source interface: search, fetch and status. To add PatentsView or Lens, implement it and return it from `sourceFromEnv` in `src/server/ops.ts`. The UI, scoring and storage need no changes.

## Tests

`npm test` runs offline. It covers OPS parsing against real recorded responses (including WO2015116531A1 as Synphagen LLC, 6 Aug 2015), token renewal, throttling, quota rejection, incremental checks, family de-duplication, window splitting, failure handling across restarts, search fallbacks and the HTTP API. `npm run build` includes strict TypeScript checks.

For the browser suites, build first, then start the server and run the tests in a second terminal:

```sh
AUTO_REFRESH=off PORT=3430 DB_PATH=:memory: npm start
npm run test:e2e -- tests/ui.spec.ts            # simulated source responses, real clipboard and downloads
LIVE=1 npm run test:e2e -- tests/live.spec.ts   # real EPO searches and refresh; start the server with credentials
```

[Verification results and screenshots](docs/verification.md)
