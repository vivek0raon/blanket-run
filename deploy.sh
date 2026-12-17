#!/bin/sh
set -e
git pull
docker build -t blanket-run .
docker rm -f blanket-run 2>/dev/null || true
[ -f .env ] && ENV="--env-file .env" || ENV=""
docker run -d --name blanket-run --restart unless-stopped -p 4000:4000 $ENV blanket-run
sleep 2
curl -s http://localhost:4000/api/health; echo
