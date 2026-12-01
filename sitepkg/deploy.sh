#!/bin/bash
# KC LEGAL site deploy to staging (port 8089). Safe: backs up site.json first, never runs sync.mjs.
set -e
S=/opt/kclegal-site
P=/opt/kcportal/sitepkg
mkdir -p /opt/backups
cp $S/src/data/site.json /opt/backups/site.json.$(date +%Y%m%d-%H%M%S)
tar xzf $P/site.tgz -C $S --exclude=./.cache
docker run --rm -v $S:/app -w /app node:22-bookworm-slim sh -c "npm install --no-audit --no-fund >/dev/null 2>&1; node scripts/articles.mjs && npm run build:cached 2>&1 | tail -5"
docker restart kcsite-stage >/dev/null 2>&1 || true
echo "DEPLOY-OK $(ls $S/dist | wc -l) entries; articles: $(ls $S/content/articles | wc -l)"
curl -s -o /dev/null -w "staging http %{http_code}\n" http://localhost:8089/ || true
