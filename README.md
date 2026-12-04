# Mine

Claim the button before someone else (or the seagull) takes it.

Choose between Windows 95, 8-bit, Neon Night, Paper World and Björn Lundén themes. The game uses
seagull animations and the `Mine.m4a` sound; the original standalone prototypes
remain available in `prototype/`. The selected theme is saved in the browser.
Shooting the seagull triggers a different visual effect in each theme; reduced
motion keeps the effect brief and static.

## Run locally

Requires **Node.js 24 or newer** (SQLite is provided by Node, with no separate database service).

```sh
npm ci
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5200`).
Vite proxies `/api` to the backend on port 3000. Use a second browser or private
window to play as another user; tabs in the same browser share their identity.
New users choose a username in a dialog before joining the game and receive a
random shellfish avatar that is retained with their account. Existing sessions
enter directly. Usernames are unique (ASCII case-insensitive),
1-24 characters, and allow letters, numbers, spaces, underscores and hyphens.
Select your avatar in the upper-right corner to show or hide your profile beside
the game. It shows completed claims, total claimed time and average claim duration.
These statistics update when a claim ends.

```sh
npm test
npm run build
npm start
```

The production server serves both the API and built frontend at `http://localhost:3000`.
The deployment workflow installs production dependencies on the GitHub Actions
Linux runner and copies them to the server; the server must have a compatible
Linux architecture and Node.js 24 or newer to run the application.
Set `NODE_ENV=production` when serving over HTTPS to require secure session cookies.
Do not set it for plain HTTP local testing.
For TLS termination, use a reverse proxy on loopback that preserves `Host` and sets
`X-Forwarded-Proto`; only loopback proxies are trusted by default.

All `/api` responses send `Cache-Control: no-store, no-transform` to prevent caching
and intermediary transformations such as compression. The `/api/events` stream also
sends `X-Accel-Buffering: no`. Configure the hosting proxy (including Apache/Passenger)
to disable response buffering and compression for this stream; the headers alone
may not override the host's configuration. To check streaming, run
`curl -N https://YOUR_DOMAIN/api/events`: a `data:` snapshot should arrive immediately,
followed by heartbeat comments every 15 seconds. The button stays disabled until the
browser receives a live snapshot.

For Apache/Passenger, back up the domain's existing `.htaccess` and add the following
outside any hosting-panel-managed block, keeping the existing Passenger paths:

```apache
SetEnvIf Request_URI "^/api/events$" no-gzip=1 no-brotli=1
PassengerBufferResponse off
```

The first directive disables Apache gzip/Brotli compression for the event stream;
the second disables Passenger's extra Apache response buffering for this app.
If the host rejects either directive with HTTP 500, remove the added lines and ask
the provider to apply the equivalent configuration. Any additional upstream proxy
must also allow streaming. Do not put `PassengerMaxPoolSize` in `.htaccess`; it is a
server-level setting. Ask the provider to restrict this application to one process.

Configuration uses process environment variables: `PORT` (default `3000`) and
`DATABASE_PATH` (default `data/mine.sqlite`). `.env.example` lists these variables;
environment files are not loaded automatically. The development Vite proxy expects
the default backend port; update `vite.config.ts` if changing it.

## Structure

```text
frontend/
  index.html             Markup only, with an external module entry point
  public/Mine.m4a         Prototype sound
  src/
    prototype.css        Extracted Windows 95 styling
    app.css              Multiplayer layout
    themes.css           Additional theme styling and shot effects
    main.ts              Application wiring and live state
    api.ts               HTTP client
    view.ts              DOM rendering
    seagull.ts           Server-timed dive/hover/snatch animations
    audio.ts             Sound and mute controls
    format.ts            Time formatting and DOM helpers
backend/
  src/
    index.ts             Server, tracing and shutdown
    app.ts               API, sessions and live event streams
    store.ts             SQLite and atomic game transitions
  test/game.test.ts      Game, persistence, API and live-stream tests
shared/types.ts          User, avatar, leaderboard and snapshot contracts
prototype/               Original standalone experiments
data/                    Runtime SQLite files (ignored by Git)
```

The standalone username experiments can be opened directly in a browser:
[`prototype/username-lab.html`](prototype/username-lab.html) and
[`prototype/keyboard-lab.html`](prototype/keyboard-lab.html).

## Game rules and timing

- The backend is authoritative for the single active claim, its start time and all
  statistics. Client-provided times, totals and user IDs are never used.
- A click claims the button only while it is unclaimed. While a claim is active,
  the button is disabled and additional claim requests are rejected; only the
  seagull can end it. When a claim ends, its owner's `numberOfClicks` increases by
  one and its duration is added to `totalTimeClaimed`. Thus clicks count
  **completed claim intervals**, not incoming clicks; a claim is counted when the
  seagull cancels it.
- All times are integer **milliseconds**. Live clocks derive from the server
  snapshot and advance locally between updates. The leaderboard uses settled
  totals, sorted by total claimed time descending, then clicks descending, then
  username and ID for deterministic ties; it returns at most ten entries.
- The server schedules each seagull's flight and peck. All browsers receive the
  same behavior and timestamps, including on reconnect, and draw the flight
  relative to their own button. Network latency may cause small visual differences.
  The peck ends and credits the claim even when the owner has closed every tab.
- Only the authenticated player who currently owns the button can shoot the
  seagull during its flight. Everyone sees the shot, and a new seagull is scheduled.
  Other players receive `403`; duplicate, stale, early and late shots return `409`.
  The button remains claimed.
- SQLite transactions settle the previous claim and replace or clear it atomically.
  Users, session hashes, active claim, seagull schedule and streaks survive restarts.
  Overdue events are processed on startup using their scheduled times. Keep the
  host clock synchronized; negative durations from clock adjustments are clamped to zero.

## API

All mutation requests use JSON and same-origin cookies. User and leaderboard fields
use TypeScript-style camelCase: `numberOfClicks` and `totalTimeClaimed`.

| Method | Path | Result |
| --- | --- | --- |
| POST | `/api/users` | `{ "username": "Alice" }` creates a user with a random persistent avatar, sets an HttpOnly SameSite session cookie, returns `{ user }` |
| GET | `/api/me` | `{ user }`, or `{ "user": null }` |
| GET | `/api/state` | Current snapshot: revision, serverTime, claim, seagull schedule and shot state, last/longest durations, leaderboard |
| GET | `/api/leaderboard` | Up to ten `{ username, avatar, numberOfClicks, totalTimeClaimed }` objects |
| POST | `/api/claims` | Authenticated claim when unclaimed; returns `409` if already claimed |
| POST | `/api/seagull/shoot` | Owner's authenticated `{ "seagullId": "..." }` shot; returns a snapshot, `403` for another user or `409` if the seagull cannot be shot |
| GET | `/api/events` | Server-Sent Events: full snapshot on connection and each mutation, with heartbeat comments |

SSE is sufficient because updates only travel server-to-browser; actions use HTTP.
EventSource reconnects automatically and receives the latest full state. Revisions
prevent delayed responses from overwriting newer state. No WebSocket service is needed.
Run **one API process** per database: live event subscribers are process-local.
After deploying this version, reload existing browser tabs to replace the old
client-driven seagull code.

Sessions last 30 days and store only a token hash in SQLite. This initial version
has no password login or account recovery: losing/expiring the cookie means choosing
a new username, not taking over an existing user's statistics. Protect and back up
the SQLite database; do not expose it through the static server. Public deployment
also needs HTTPS, request/rate limits at the edge, and an account recovery strategy.

Requests produce JSON logs with `traceid` (also returned in `X-Trace-Id`) and
OpenTelemetry request spans. Cookies, usernames, request bodies and query strings
are not logged. The default tracer provider has no exporter; configure span
processors/exporters in `backend/src/index.ts` for your telemetry collector.

Use the mute button or **M** outside input fields to toggle sound.
