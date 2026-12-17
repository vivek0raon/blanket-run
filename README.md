# Blanket Run — Winter Hacks

Shelters post winter needs, collection points list donated stock, volunteers claim a delivery. Stock is reserved atomically at claim time, so two volunteers can never claim the same blankets. Live updates via Socket.io.

## Demo flow
1. Shelter need: 50 blankets (seeded).
2. Volunteer claims the run → stock drops 60 → 10 available, 50 reserved, live on every screen.
3. A second claim for the same need is rejected.
4. Picked up → Delivered → need fulfilled, reserved stock clears.

## Run locally
```bash
npm run install:all   # plus: npm i -D concurrently (root) for npm run dev
npm --prefix server run dev   # API :4000
npm --prefix client run dev   # UI :5173
npm test
```

## Stack & AWS
React + Node/Express + Socket.io. Deploy target: AWS EC2 (Docker), delivery-proof photos on S3.
In-memory store for hackathon demo; claim logic is a conditional check-and-reserve that maps to a conditional update on DynamoDB/MongoDB.

## Judging
- Idea/impact: winter donations reach shelters without double-claim chaos.
- Built on AWS: EC2 deployment (+ S3 proof photos).
- Execution: one working end-to-end flow, tested claim-lock.
