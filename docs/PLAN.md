# eXO-ultimate — Implementation Plan

An app for managing ultimate frisbee teams on **Web, Android and iOS** with one common backend.

## 1. Goals

| # | Feature | Summary |
|---|---------|---------|
| 1 | Roster management | Add, edit, deactivate/delete players per team |
| 2 | Season management | Create seasons, season rosters, game schedules |
| 3 | Game management | Live stat-keeping, O/D lines, score, final result |
| 4 | Play management | Diagram plays live; create, edit, save, delete |

Cross-cutting requirements:

- **Multiple teams per user.** Each team has a division: `mixed`, `women` or `open`.
- **Per-team roles.** `owner | coach | stat_keeper | player`. One person can coach one team and play on another.
- **Player accounts.** Players link to their roster entry via invite and get read-only access to stats, results and the playbook.
- **Comprehensive stats** (every pass), with a stat-keeper UI that stays fast and simple.
- **Offline-first game tracking.** Fields often have no signal.

## 2. Architecture

TypeScript monorepo (pnpm workspaces + Turborepo):

```
apps/
  api/        Fastify + Drizzle ORM + PostgreSQL   ← the common backend
  web/        Next.js (React)
  mobile/     Expo / React Native (iOS + Android)
packages/
  shared/     Domain types, Zod schemas, scoring state machine, stat engine
infra/        aws.yaml (CloudFormation for the AWS stack) + docker-compose for local Postgres + Redis
```

- **Shared logic, not shared screens.** Web and mobile share types, validation, the scoring state machine, stat computation and the API client. Each platform builds its own UI.
- **API:** REST + OpenAPI under `/v1`. Changes are additive only. A minimum-client-version check forces updates of very old mobile builds.
- **Auth:** Amazon Cognito user pool with managed login (email + password for now). Authorization code + PKCE on mobile, httpOnly cookies on web; the API verifies Cognito JWTs. Sign in with Apple is required if any other social login is offered.
- **Storage:** PostgreSQL on Amazon RDS (db.t4g.micro, not publicly accessible; the password lives in Secrets Manager). Planned, not yet provisioned in AWS: Redis (rate limits, queues) and S3 with pre-signed uploads. Locally, docker-compose runs Postgres and Redis.
- **Push:** Expo Push (APNs + FCM).
- **Observability:** Sentry on all clients and the API, plus structured logs.
- **Deploy:** one AWS project, all Regional resources in **us-east-2** (only CloudFront, ACM certificates for it, WAF and CloudWatch Logs may use us-east-1).
  - **API:** Lambda Web Function (`exo-api`, Node.js) from the CloudFormation stack `exo` (`infra/aws.yaml`), served at `https://api.exoteric.llc` through CloudFront. The endpoint uses IAM auth, so only that distribution can call it.
  - **Web:** AWS Amplify Hosting (Next.js SSR), building `main` on every push, at `https://app.exoteric.llc`.
  - **Mobile:** EAS Build + Submit (Expo org `h3inl3-exo`).
  - **Domain:** `exoteric.llc`, registered at GoDaddy, DNS in a Route 53 hosted zone.

## 3. Key design decisions

### 3.1 Games are event streams
A game is stored as an append-only list of events, e.g. `pull → pass → pass → throwaway → d_block → goal`. Score, player stats, plus/minus and line efficiency are all **computed** from events.
- Undo means removing the last event.
- A correction made later recomputes everything.
- New stats can be computed back over past games.

### 3.2 Offline-first sync
- Each event gets a client-generated UUID, so writes are idempotent.
- Events are stored on the device: SQLite (`expo-sqlite`) on mobile, IndexedDB on web.
- `POST /v1/games/:id/events/batch` uploads when signal is available. Duplicates are ignored. Undone events go in the same request's `removed` list; `seq` runs 0, 1, 2… with no gaps, and the server answers 409 when a device is out of step (it then reloads the log).
- **One scorekeeper device per game** holds a claim on it, avoiding merge conflicts. A coach can hand the claim over. Other users follow live by polling `GET /v1/games/:id/events` and replaying the log. Not SSE: the API's host ends every request after 30 seconds.

### 3.3 Scoring state machine (in `packages/shared`)
```
pre_point → (pull | receive) → defense ⇄ offense → point_over → pre_point … → final
```
Which actions are legal in which state is encoded once and tested once, so web and mobile behave identically.

### 3.4 Division rules
- The division is set on the **team**. Seasons inherit it.
- Mixed teams set a gender-ratio rule per season (e.g. `ABBA`, or offense chooses). The line builder enforces and displays the required ratio each point.
- Women's and open teams skip ratio logic.

## 4. Data model

```
User ─ TeamMember(team, role) ─ Team(name, division)
Player(team, name, number, gender_match: MMP|FMP|null, positions[], active, user_id?)
PlayerInvite(player, code, expires_at, accepted_by?)
Season(team, name, starts_on, ends_on, rules JSON)
SeasonRoster(season, player, jersey_number)
Line(season, name, kind: O|D, player_ids[])
Game(season, opponent, starts_at, location, status, game_to, caps, final_us, final_them, scorekeeper_device?)
Point(game, number, start_on: O|D, player_ids[7], ratio?, scored_by: us|them|null)
GameEvent(id uuid, game, point, seq, type, actor?, receiver?, data JSON, client_ts, device_id)
Play(team, name, kind: O|D|pull|endzone, tags[], diagram JSON, version)
```

- **Players are soft-deleted** (`active=false`) because stats reference them. Hard delete is only allowed when the player has no events.
- **Event types:** `point_start` (carries the line and O/D), `pull`, `pass`, `goal`, `drop`, `throwaway`, `stall`, `d_block`, `callahan`, `pickup`, `opp_turnover`, `opp_goal`, `timeout`, `injury_sub`, `half`, `end`.
- **Season rules JSON:** `gameTo`, `halfAt`, `softCapMinutes`, `hardCapMinutes`, `timeoutsPerHalf`, `ratioRule`.

## 5. Stat-keeper UI

The current disc holder always has a **radial menu** open. **A completed pass is one tap on the receiver.**

```
 US 7 – 5 THEM   Pt 13 · OFFENSE · 4M/3F (B)        [UNDO]  [⋯]
                        Throwaway
               Stall        ▲        Goal
                    ◄   ( JO • )  ►
               Timeout      ▼
                          Drop
      ( SAM )      ( ALEX )      ( RIA )
             ( KAI )       ( MEI )      ( DEV )
   Last: Kai → Jo · Mei → Kai · Pull (Dev) IB
```

- **Offense**
  - Tap a teammate: records a pass and moves the radial menu to the receiver.
  - Holder's radial: **Goal** (holder caught it in the endzone; assist and hockey assist are inferred), **Drop** (holder dropped the last pass), **Throwaway**, **Stall**, **Timeout**.
- **Defense**
  - Tap a player for **D** or **Callahan**.
  - After a D or opponent turnover the disc is loose: tap whoever picks it up (`pickup`) and offense resumes. Receiving a pull works the same way.
  - Always-visible **Opp turnover** and **Opp scores** buttons.
- **Pull:** tap the puller, then choose In / Out / Brick.
- **Between points:** the line builder preselects the O/D preset and shows ratio (mixed teams), points played and rest time.
- **Ergonomics**
  - Player positions stay fixed all game.
  - Touch targets ≥ 60pt, landscape-first, haptic feedback on every event.
  - Undo is one tap. A running log shows the last three events.
  - Long-press a player for an injury sub.
- **Later**
  - Flick gestures instead of taps.
  - "Simple mode" for casual scorers.

**Field-test the prototype at a practice** (deferred past Phase 3; see TODO).

## 6. Play diagrams

Plays are stored as a vector JSON document with **normalized field coordinates (0–1)**. The field is 70×40 yd with 20 yd endzones. A play is a sequence of frames, which gives step-through and animation:

```json
{ "field": { "orientation": "vertical", "view": "full" },
  "frames": [{
    "tokens": [{ "id": "o1", "side": "O", "label": "H1", "x": 0.42, "y": 0.61 }],
    "disc":   { "x": 0.42, "y": 0.60, "holder": "o1" },
    "paths":  [{ "token": "o3", "kind": "cut", "points": [[0.5,0.4],[0.7,0.2]] }],
    "note": "Dump swings, break side opens" }] }
```

- **Rendering:** SVG on both: plain SVG on web, `react-native-svg` on mobile.
- **Editing:** drag tokens, draw cuts and throws. Lines snap to a straight line, a curve or a V.
- **Live sideline sketching** works offline; the sketch can be saved to the playbook or discarded.
- **Concurrent edits:** an optimistic `version` field guards against conflicts.

## 7. API surface (v1)

| Area | Endpoints |
|------|-----------|
| Teams | `GET/POST /teams`, `GET/PATCH /teams/:id`, `GET/POST/PATCH/DELETE /teams/:id/members` |
| Roster | `GET/POST /teams/:id/players`, `PATCH/DELETE /players/:id`, `POST /players/:id/invite`, `POST /invites/:code/accept` |
| Seasons | `GET/POST /teams/:id/seasons`, `PATCH /seasons/:id`, `GET/PUT /seasons/:id/roster`, `GET/PUT /seasons/:id/lines` |
| Games | `GET/POST /seasons/:id/games`, `POST /seasons/:id/games/import`, `PATCH/DELETE /games/:id`, `POST /games/:id/claim`, `POST /games/:id/events/batch`, `GET /games/:id/events`, `GET /games/:id/summary` |
| Stats | `GET /seasons/:id/stats`, `GET /players/:id/stats` |
| Plays | `GET/POST /teams/:id/plays`, `GET/PATCH/DELETE /plays/:id` |

Every route is team-scoped and authorized by `TeamMember.role`:

| Role | Permissions |
|------|-------------|
| owner / coach | Everything |
| stat_keeper | Score games |
| player | Read-only |

## 8. Phases

| Phase | Scope | Est. (1–2 devs) |
|------:|-------|-----------------|
| 0 | Monorepo, CI, API + DB, OpenAPI client generation, empty apps deployed | 1–2 wks |
| 1 | Auth, multiple teams, roles, invites/claiming, **Roster**, scoring UI prototype | 3–4 wks |
| 2 | **Seasons**, schedule (CSV/ICS import), season roster, rules config | 2 wks |
| 3 | **Game** event model, offline storage + sync, lines, scoring screen, finalize | 4–5 wks |
| 4 | Stat engine, box scores, leaderboards, player-facing views | 3 wks |
| 5 | **Plays** editor (web + mobile), playbook, frames/playback | 3–4 wks |
| 6 | Push, live game view, polish, store submission | 2–3 wks |

**Total:** about 4.5–5.5 months to the first store release.

### Phase 6 slices

Each slice is its own pull request, or API, web and mobile requests where it is large.

| # | Slice | Done when |
|--:|-------|-----------|
| 6.1 | **Live view and real Home** | Anyone on the team can follow a live game on web and mobile; Home shows the team's own games and leaders, and `SAMPLE` is deleted |
| 6.2 | **Account and store rules** | Users can delete their account in the app and on the web; privacy and support pages are public; old app versions are told to update |
| 6.3 | **Store-ready builds** | Icon and splash, Sentry, production builds checked on a real iPhone and a real Android phone |
| 6.4 | **Team beta** | The team uses it at a practice through TestFlight and a Play closed test |
| 6.5 | **Push** | Members can opt in to "game started" and "final score"; scoring fixes from the beta are in |
| 6.6 | **Submit** | Both store listings are approved |

- **6.1 Live view:** poll about every 10 seconds, only while the screen is visible and the game is live. Fetch the whole log each time, since undo deletes events. Show when the last event arrived, because the scorer may have no signal. Never write a viewer's copy into the phone's scoring log. "Resume scoring" is for scorers; players get "Follow live".
- **6.2 Account deletion:** `DELETE /v1/me` deletes our rows first and the Cognito user last, so a failed attempt can be repeated.
  - Roster spots and stats stay with the team, without the email address. A team's only member takes the team along. A sole owner with other members gets a 409 until they hand over the team or remove the others.
  - `COGNITO_DELETE_USERS` turns on deleting the sign-in. Only the stack sets it, because a local API can share the real user pool.
  - Release order: deploy the API and stack, set 30-day retention on its log groups (`/aws/lambda/web/exo-api`, `/aws/lambda/web/exo-api.local`, `/aws/amplify/d14a3j7ogm6gq`; the privacy page promises it), then merge. Merging publishes the website, whose delete button needs the new API.
- **Sign-up is closed (reopen for 6.4):** `AllowAdminCreateUserOnly` in `infra/aws.yaml`. Until then invite links only work for people who already have an account. Reopening also means restoring "create an account" on web Home, `/support` and the app's welcome screen.
- **Support contact (before 6.4):** the public pages have no contact address yet, because exoteric.llc receives no mail. Set up a mailbox, then add the address to `/support`, `/privacy` and `/delete-account`, and name the mail provider on `/privacy`. The store listings need it too.
- **6.2 Update check:** the app asks `/v1/meta` once per launch and shows only an update screen when it is older than `MIN_CLIENT_VERSION`. Its button opens `/update` on the website, which gets the store links in 6.6.
- **6.3 Builds:** the repo is public, so push keys, service-account files and the reviewers' demo login stay out of it. The app id `com.exoultimate.app` is permanent once released. Decide whether to support iPad (`supportsTablet` is on, so it needs testing and screenshots). Android alerts show at most three buttons, so "Switch team" with several teams and the member menu need another control there.
- **6.5 Push:** not needed for store approval. Store device tokens per user and remove them on sign-out. Send once per game, so late offline uploads and undoing the end of a game don't repeat it.

**Later:** pinch-zoom in the play editor, emailed invites, public links to live games.

## 9. Testing

- **Unit tests:** `packages/shared` (state machine, stats).
- **Integration tests:** API against a real Postgres.
- **E2E:** Playwright on web, Maestro on mobile.

## 10. Risks

- **App store review:** account deletion is required, as are privacy labels.
- **Auth across platforms:** do it early.
- **Offline sync edge cases:** mitigated by the single-scorekeeper claim.
- **Scoring UI usability:** prototype and field-test early.

## 11. TODO

- [ ] **Field-test the stat-keeper UI at a practice.** Planned before Phase 3, deferred on 2026-12-11 to a later phase. Expect changes to the scoring screen afterwards. Now part of 6.4.
- [ ] **Open the Apple and Google developer accounts** (owner). Needed for 6.3 and 6.4. Exoteric, LLC is due to be registered in January 2027; open them in its name after that, which needs a D-U-N-S number. A new personal Google account must run a closed test with 12 testers for 14 days before release.
- [ ] **WAF on `api.exoteric.llc`: switch to blocking.** Live in count mode since 2026-12-11 (`infra/waf.sh`, attached through `ApiWebAclArn`). After about a week of normal use, review `aws-waf-logs-exo-api` in us-east-1, check the per-IP limit against the web app's server traffic, then run `infra/waf.sh block`. Wait until 6.1 has been live for a week, since polling changes the traffic. Reviewed 2026-12-29: of 874 logged matches none was a request from our apps (21 were calls to `/health` without a user agent, on setup day); 6.1 had been live only three days, so look again from 2027-01-03. The limit of 2,000 requests per 5 minutes fits about 66 web viewers of live games if they share one server address. Cost is about $9/month plus $0.60 per million requests and log storage.

## 12. Well-Architected follow-ups

Open work from the AWS review of 2026-12-29. IDs match the review report, which is kept outside this public repo. WAF blocking (H4) is tracked in section 11.

**Before the team beta (6.4)**

- [ ] **Lock the daily backups permanently (H2).** Daily copies have gone to the vault `exo-locked` (governance mode, 14 days) since 2026-12-29, and one restore has been tested. Left: switch to compliance mode by adding `ChangeableForDays` in `infra/aws.yaml`, by 2027-02-26. After that many days nobody can remove the lock, and each copy costs money until it expires.
- [ ] **Sentry (M5).** Mobile first, then web, then the API, with no emails or player names in reports. Part of 6.3.
- [ ] **Upgrade Expo (H5).** From SDK 54 to the newest (58 on 2026-12-29), one version at a time, before the first store builds in 6.3. It removes most of the remaining dependency alerts: SDK 55 drops `tar`, and 58 drops the library that brings in `decode-uri-component`. Don't force those fixes into SDK 54. Test scoring, offline sync and sign-in on a real iPhone and a real Android phone.
- [ ] **Beta entry check (L15).** Before inviting the team, confirm that blocking is on, restore and rollback have been drilled, and the spend limit covers a full month.

**Releases and database access, in this order**

- [ ] **Release the API from GitHub Actions (M3, L18).** Package, upload and update the stack with short-lived AWS credentials. By 2027-02-26.
- [ ] **Separate database user for the API (H3).** It only reads and writes rows; migrations move from API startup to the release job. Needs M3. By 2027-03-19.

**Small batches**

- [ ] **CI (M9, L7).** Run `cfn-lint` on `infra/aws.yaml`, set `permissions: contents: read`, pin actions to commit hashes, and work through the open CodeQL alerts (H5).
- [ ] **Database and web (M7, M11, L1, L19).** Add `/health/db` and a slow-query log (over 500 ms). Verify the database certificate with the RDS bundle through `ssl: { ca }`, not `sslmode=verify-full`. Add web security headers. Index `seasons.team_id`, `lines.season_id`, `plays.team_id` and `team_members.user_id`.
- [ ] **Reviews (M8).** Run an automated review on sign-in, scoring and migration changes.
- [ ] **Account housekeeping (M10, M13, L6, L16).** Steps are in the report.
- [ ] **Notes and scripts (L2, L8, L9, L10, L11).** Stack tag and a short cost table in the README; script the CloudFront access policy and check drift before stack updates; name three data sensitivity levels; set two speed targets (page load on a phone, tap to recorded pass); save two log queries (errors by route, slowest routes).

**Before the public launch**

- [ ] **Second Availability Zone (H6).** Set `MultiAZ: true` and time one failover. It roughly doubles the database cost.
- [ ] **Gradual releases (M2).** Send new API versions 10 percent of traffic first.

**Revisit later**

- At the next database replacement: use private subnets (M12).
- With beta traffic: estimate and test a tournament-day peak (L5), note upload times during the field test (L21), and after three months review sizes and reserved pricing (L3).
- When real teams depend on the app: consider a separate test project (L14).
- Not planned: uptime alarm (H7, risk accepted), request tracing (L12), automated failure tests (L17).
