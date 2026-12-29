#!/usr/bin/env bash
# Builds apps/api/dist/function.zip for Lambda Web Functions.
# Node won't strip TypeScript types inside node_modules, so our code and @exo/shared are
# bundled into index.js; npm dependencies stay external and ship as a normal node_modules.
# Everything comes from the current commit and pnpm-lock.yaml, and only if CI passed for it on main.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(cd ../.. && pwd)
out=dist/pkg
rm -rf dist # first, so a refusal never leaves an old zip to upload

sha=$(git rev-parse HEAD)
inputs=(apps/api packages/shared package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs tsconfig.base.json)
changes=$(git -C "$root" status --porcelain -- "${inputs[@]}")
[ -z "$changes" ] || { printf 'Not packaging: these changes are not committed:\n%s\n' "$changes" >&2; exit 1; }
ci=$(gh run list --workflow ci.yml --commit "$sha" --event push --branch main --limit 1 --json status,conclusion --jq '.[] | "\(.status) \(.conclusion)"') \
  || { echo "Not packaging: could not ask GitHub for the CI result" >&2; exit 1; }
[ "$ci" = "completed success" ] || { echo "Not packaging: CI on main for $sha is '${ci:-missing}', not 'completed success'" >&2; exit 1; }

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$out"
git -C "$root" archive "$sha" -- "${inputs[@]}" | tar -x -C "$stage"

# With hoisted node_modules pnpm installs every app in the lockfile, so keep only the API's entries.
# Versions are untouched, and --frozen-lockfile fails if the entries don't match the manifests.
node - "$stage/pnpm-lock.yaml" <<'JS'
const fs = require('fs');
const file = process.argv[2];
const [, head, importers, rest] = fs.readFileSync(file, 'utf8').match(/^([^]*?\nimporters:\n)([^]*?)(\npackages:\n[^]*)$/);
const keep = importers.split(/\n(?=  \S)/).filter((b) => /^\s*(\.|apps\/api|packages\/shared):/.test(b));
if (keep.length !== 3) throw new Error('unexpected pnpm-lock.yaml layout');
fs.writeFileSync(file, head + keep.join('\n') + '\n' + rest);
JS
(cd "$stage" && pnpm install --prod --frozen-lockfile --reporter=silent) \
  || { echo "installing from pnpm-lock.yaml failed" >&2; exit 1; }
# Only the top-level node_modules ships; a version conflict would put a package here instead.
[ "$(ls -A "$stage/apps/api/node_modules")" = "@exo" ] \
  || { echo "apps/api has packages of its own in node_modules; they would be missing from the zip" >&2; exit 1; }

deps=$(node -p "Object.keys(require('./package.json').dependencies).filter(d => !d.startsWith('@exo/')).join(' ')")
# shellcheck disable=SC2046,SC2086
"$root/node_modules/.bin/esbuild" "$stage/apps/api/src/server.ts" --bundle --platform=node --format=esm --target=node24 \
  $(printf -- '--external:%s ' $deps) --outfile="$out/index.js"
echo '{ "type": "module" }' > "$out/package.json"
mv "$stage/node_modules" "$out/node_modules"
rm -rf "$out/node_modules/.pnpm" "$out/node_modules/.bin" "$out"/node_modules/.modules.yaml "$out"/node_modules/.pnpm-workspace-state*.json

# The Lambda nodejs24.x runtime refuses require() of ES modules, but @fastify/static (via
# swagger-ui) requires the ESM-only content-disposition@3. Rewrite that package as CommonJS.
# shortcut: one known package; if another ESM-only dependency appears, add it to this list.
for p in content-disposition; do
  d="$out/node_modules/$p"
  "$root/node_modules/.bin/esbuild" "$d/dist/index.js" --format=cjs --platform=node --outfile="$d/dist/index.cjs" --log-level=warning
  node -e "const f=require('path').resolve('$d/package.json'),j=require(f);delete j.type;j.main=j.exports='./dist/index.cjs';require('fs').writeFileSync(f,JSON.stringify(j,null,2))"
done
# Reproduce the runtime's behaviour locally: fail the build if @fastify/static still require()s ESM.
(cd "$out" && node --no-experimental-require-module -e "require('./node_modules/@fastify/static')") \
  || { echo "a CommonJS dependency still require()s an ESM-only package; add it to the list above"; exit 1; }

cp -R "$stage/apps/api/drizzle" "$out/drizzle"

(cd "$out" && zip -qr ../function.zip .)
echo "apps/api/dist/function.zip from $sha ($(du -h dist/function.zip | cut -f1))"
