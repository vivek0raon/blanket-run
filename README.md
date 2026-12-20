# Raahat — Winter Relief Dispatch

Real-time winter relief dispatch connecting donation hubs, volunteers, and night shelters — built to make sure blankets and warm jackets reach people in freezing conditions without double-claims, no-shows, or mismatched gear.

- **Live HTTPS PWA:** https://blanket-run.52.200.26.66.sslip.io
- **Repository:** `https://github.com/vivek0raon/blanket-run` *(repo & domain paths preserved as `blanket-run` to avoid breaking links)*

## Key Features

- **Role Workspaces & 1-Click Demo Personas:** Separate desks for **Shelter**, **Volunteer**, and **Hub** roles with 1-click demo login (no passwords required during demos) plus fallback to in-memory storage if DynamoDB is unreachable.
- **Atomic Claim Locks & Partial Claims:** Stock is reserved atomically at claim time (`DynamoDB TransactWrite` in production / transactional store in-memory) so two volunteers can never claim the same blankets, while allowing large needs to be split across multiple volunteers.
- **Pickup Expiry Auto-Release:** Unpicked claims automatically expire and release reserved stock back to the donation hub.
- **Cold-Wave Priority + Weather Tie-Breaker:** Urgency-weighted cold-wave priority boost (`coldBoost = round(coldBase * urgencyWeight / 100)`) combined with per-location Open-Meteo overnight temperature & wind forecasts to rank shelters cleanly.
- **Thermal & Size Matching + AI Sort Assist:** Matches warmth ratings (`light` / `medium` / `heavy`) and jacket sizes against shelter cold conditions so heavy gear isn't wasted on mild needs. Hub workers can use optional **Scan Item** camera/upload assist (`POST /api/stock/analyze`) via Amazon Rekognition to prefill item, warmth, and size suggestions before confirming.
- **Shelter Arrival 4-Digit OTP + AI Delivery Proof:** Volunteers cannot mark delivery complete alone — shelters hold a private 4-digit OTP (stripped from `/api/state` and Socket.io payloads for non-shelter roles). Delivery photos upload to **Amazon S3** (camera or file picker) and run through **Amazon Rekognition (`DetectLabels`)** for verification badges and live activity feed events.
- **OpenStreetMap Location Picker & Live Map:** Leaflet + OpenStreetMap coordinate selection when adding shelters/hubs, live active run route views, and installable **HTTPS PWA** support (`manifest.webmanifest` + service worker `sw.js`).
- **Hindi/English UI:** One-tap language toggle, built for shelter and hub staff who work in Hindi.
- **Distance/ETA Matching:** Shelters are matched to hubs by thermal rating, size, distance and ETA on a live map.

## Quick Demo Flow

1. Open the live app and pick any 1-click persona (**Night Shelter**, **Volunteer**, or **Donation Hub**).
2. Post a shelter need or add hub stock (optionally using the OpenStreetMap location picker or AI **Scan Item** camera helper).
3. As a **Volunteer**, claim all or part of a high-priority need → available stock reserves atomically and updates live across all connected clients via Socket.io.
4. Pick up stock, upload/capture delivery proof photo (verified via S3 + Rekognition), and enter the shelter's 4-digit arrival OTP to complete delivery.

## Local Development & Tests

```bash
npm run install:all
npm --prefix server run dev   # API + Socket.io on :4000
npm --prefix client run dev   # Vite React UI on :5173
npm test                      # Server & logic unit tests (node --test)
npm run build                 # Production client bundle (client/dist)
```

### Environment Variables

See `.env.example`:

- `PORT` — server port (default `4000`)
- `AWS_REGION` — AWS region (e.g. `us-east-1`)
- `DYNAMO_TABLE` — DynamoDB table name (`blanket-run-state`, falls back to in-memory if unset/unavailable)
- `S3_BUCKET` — S3 bucket for delivery proof photos

## Tech Stack & AWS Architecture

![Raahat AWS architecture: EC2, DynamoDB, S3, Rekognition](docs/architecture.png)

- **Frontend:** React 18, Vite, Socket.io Client, Leaflet (OpenStreetMap), Installable PWA (`manifest.webmanifest`, `sw.js`)
- **Backend:** Node.js, Express, Socket.io, HMAC-signed demo/user auth tokens
- **AWS Services:** EC2 (Docker container behind Traefik with Let's Encrypt HTTPS), DynamoDB (single-table state & atomic claim transactions), S3 (delivery proof photos), Amazon Rekognition (`DetectLabels` for proof verification & donation sorting)
- **Deploy on EC2:** `cd ~/blanket-run && git pull origin main && sh deploy.sh`
