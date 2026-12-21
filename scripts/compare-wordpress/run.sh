#!/usr/bin/env bash
# Builds the same made-up blog in WordPress and in ContentFlurry, then measures both.
# Needs Node.js 24, Docker with Compose, `taskset` (Linux) and 4 CPU cores. See README.md.
#
#   scripts/compare-wordpress/run.sh [work-folder]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
work="$(mkdir -p "${1:-/tmp/cf-compare}" && cd "${1:-/tmp/cf-compare}" && pwd)"
export SEED_DIR="$work"
compose=(docker compose -f "$here/compose.yaml")
wp=("${compose[@]}" run --rm -T cli wp)

echo "1. Writing the seed file"
node "$repo/scripts/compare-wordpress/seed.ts" "$work/seed.xml"

echo "2. ContentFlurry: installing it as npm does, and importing the file"
(cd "$repo" && pnpm build:npm > "$work/build.log" 2>&1)
rm -rf "$work/contentflurry" && mkdir -p "$work/contentflurry"
echo '{ "private": true, "type": "module" }' > "$work/contentflurry/package.json"
(cd "$work/contentflurry" && npm install "$repo"/dist/npm/contentflurry-*.tgz --no-audit --no-fund >> "$work/build.log" 2>&1)
contentflurry="$work/contentflurry/node_modules/contentflurry/src/bin.js"
cat > "$work/contentflurry/contentflurry.config.ts" <<'EOF'
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  content: {},
};
EOF
node "$contentflurry" import "$work/seed.xml" "$work/contentflurry" > "$work/import.log" 2>&1
node "$repo/scripts/compare-wordpress/prepare-contentflurry.ts" "$work/contentflurry"

echo "3. WordPress: installing it and loading the same file"
"${compose[@]}" down -v --remove-orphans > /dev/null 2>&1 || true
"${compose[@]}" up -d --wait wordpress
until "${wp[@]}" core version > /dev/null 2>&1; do sleep 2; done
"${wp[@]}" core install --url=http://127.0.0.1:8081 --title="Seed Journal" --admin_user=admin \
  --admin_password="$(openssl rand -hex 16)" --admin_email=admin@seed.example --skip-email
"${wp[@]}" post delete 1 2 --force
"${wp[@]}" rewrite structure '/%postname%/'
"${wp[@]}" eval-file /compare/load-wordpress.php /seed/seed.xml

echo "4. Starting ContentFlurry on CPU core 0"
# The secret the import made, so the activity log's seals still fit.
start_contentflurry() {
  CONTENTFLURRY_SECRET="$(cat "$work/contentflurry/data/secret.key")" \
    CONTENTFLURRY_DATA_DIR="$work/contentflurry/data" CONTENTFLURRY_PUBLIC_URL=http://127.0.0.1:8082 \
    CONTENTFLURRY_HOST=127.0.0.1 PORT=8082 taskset -c 0 \
    node "$contentflurry" start "$work/contentflurry" > "$work/contentflurry.log" 2>&1 &
  cf=$!
  until curl -s -o /dev/null http://127.0.0.1:8082/robots.txt; do
    kill -0 $cf 2> /dev/null || { cat "$work/contentflurry.log"; exit 1; }
    sleep 1
  done
}
start_contentflurry
trap 'kill $cf 2> /dev/null || true' EXIT

# What a program and everything it started keep in memory, in MB. Memory that programs share is
# split between them (Pss), so nothing counts twice.
memory() {
  local total=0 pid kb
  for pid in "$@"; do
    kb="$(sudo awk '/^Pss:/ { print $2 }' "/proc/$pid/smaps_rollup" 2> /dev/null || true)"
    total=$((total + ${kb:-0}))
  done
  echo "$((total / 1024)) MB"
}
pids_in() { docker top "$("${compose[@]}" ps -q "$1")" -eo pid | tail -n +2; }
show_memory() {
  # shellcheck disable=SC2046
  echo "| Memory, $1 | $(memory $(pids_in wordpress)) + MySQL $(memory $(pids_in db)) | $(memory "$cf" $(pgrep -P "$cf" || true)) |"
}
# What each takes on disk, in MB, without what runs it: PHP, Apache, MySQL and Node.js. For MySQL
# that's the folder with the blog's own tables, not the server's logs.
disk_in() { "${compose[@]}" exec -T "$1" du -sk "$2" | cut -f1; }
disk() { du -sk "$1" | cut -f1; }
mb() { echo "$((($1 + 512) / 1024)) MB"; }
show_disk() {
  local wp_app wp_data cf_app cf_data
  wp_app="$(disk_in wordpress /var/www/html)"
  wp_data="$(disk_in db /var/lib/mysql/wordpress)"
  cf_app="$(disk "$work/contentflurry/node_modules")"
  cf_data="$(disk "$work/contentflurry/data")"
  echo "| Disk, the software | $(mb "$wp_app") | $(mb "$cf_app") |"
  echo "| Disk, the blog's content | $(mb "$wp_data") | $(mb "$cf_data") |"
  echo "| Disk, together | $(mb $((wp_app + wp_data))) | $(mb $((cf_app + cf_data))) |"
}
before="$(curl -s -o /dev/null http://127.0.0.1:8081/ && curl -s -o /dev/null http://127.0.0.1:8082/ && show_memory "after one page")"

echo "5. Measuring, from CPU cores 2 and 3"
taskset -c 2,3 node "$repo/scripts/compare-wordpress/measure.ts" "$work/seed.xml" \
  http://127.0.0.1:8081 http://127.0.0.1:8082 | tee "$work/results.md"
{ echo "$before"; show_memory "after the test"; show_disk; } | tee -a "$work/results.md"

echo "Results are in $work/results.md. Stop WordPress with: docker compose -f $here/compose.yaml down -v"
