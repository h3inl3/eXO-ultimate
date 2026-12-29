# eXO Ultimate

Manage ultimate frisbee teams on web, iOS and Android: rosters, seasons, live game stats and a playbook.
See [docs/PLAN.md](docs/PLAN.md) for the full implementation plan.

## Layout

| Path | What |
|------|------|
| `apps/api` | Fastify + Drizzle + PostgreSQL. The common backend (`/v1` REST) |
| `apps/web` | Next.js web app |
| `apps/mobile` | Expo / React Native app (iOS + Android). Offline-capable game scoring |
| `packages/shared` | Domain types, Zod schemas, scoring state machine, stat engine, play-diagram model |
| `packages/api-client` | Typed API client generated from the API's OpenAPI spec |
| `infra` | docker-compose for local Postgres + Redis |

## Getting started

Requires Node 22+, pnpm (`corepack enable`), and Docker.

```bash
pnpm install
cd apps/mobile && pnpm fix-deps && cd ../..   # aligns Expo package versions with the installed SDK

pnpm db:up                                    # Postgres + Redis
cp apps/api/.env.example apps/api/.env
pnpm --filter @exo/api db:generate && pnpm --filter @exo/api db:migrate

pnpm test                                     # shared engine tests
pnpm dev                                      # api :4000, web :3000, Expo dev server
```

API docs are served at http://localhost:4000/docs (not in production). After changing a route, run `pnpm api:generate` to refresh `packages/api-client` (CI fails if it is stale, and likewise for migrations after a schema change).

Auth is Amazon Cognito: the API accepts Cognito access tokens (`Authorization: Bearer …`) and creates a user row on first sight. Locally, with `DEV_AUTH=true`, send `x-dev-user: <any name>` instead to act as that user. API integration tests (`pnpm --filter @exo/api test`) need `pnpm db:up`.

## Deploy

Everything runs in one AWS project in **us-east-2** (CLI profile `exo-ultimate`).

| App | Where | How |
|-----|-------|-----|
| API + DB + Auth | Lambda Web Function + private RDS Postgres 17 + Cognito user pool, stack `exo` from [infra/aws.yaml](infra/aws.yaml) | `apps/api/scripts/package-lambda.sh` (needs `gh` signed in; refuses unless the commit is on `main` with CI passed), upload `apps/api/dist/function.zip` to the stack's `CodeBucket`, then update the stack with `ApiCodeKey` / `ApiCodeVersion` (the new S3 version id). Migrations run on startup under an advisory lock. The DB password lives in the RDS-managed secret |
| API firewall | AWS WAF in **us-east-1**, set up by [infra/waf.sh](infra/waf.sh) with [infra/waf-rules.json](infra/waf-rules.json) (a script, because projects deny CloudFormation there) | `infra/waf.sh` counts only; `infra/waf.sh block` enforces. Then update stack `exo` with the printed ARN as `ApiWebAclArn`. Logs: `aws-waf-logs-exo-api` in us-east-1 |
| Web | Amplify Hosting, built from [amplify.yml](amplify.yml) | Connected to GitHub in the Amplify console with app root `apps/web`; set `NEXT_PUBLIC_API_URL` |
| Mobile | EAS | `cd apps/mobile && eas init && eas build --profile preview` |

If something breaks, follow [docs/RECOVERY.md](docs/RECOVERY.md).

The API Dockerfile still works for running the API in a container locally.

## Score a game

On mobile, open **Games** and tap **Score** (owners, coaches and stat keepers). Open the Games tab once with signal first; after that scoring works offline and uploads when it can. It uses the same state machine the API uses to validate uploaded games.

`expo-sqlite`, `expo-haptics` and `react-native-svg` are native modules, so a development build made before they were added has to be rebuilt (`eas build --profile development`).
