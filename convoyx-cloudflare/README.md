# ConvoyX — Cloudflare MVP

A deployable, Android-friendly PWA prototype for 3–5-car convoy trips.

## Included
- Create a trip and generate a six-character join code.
- Join an existing trip (maximum five members).
- Real-time location updates over a Durable Object WebSocket.
- Live map and approximate straight-line distances.
- Basic stopped-car warning (low reported speed, within 100m, heading roughly toward the stopped car).
- Spoken warning using browser speech synthesis.
- Optional manually entered song/artist metadata.
- Installable PWA shell.

## Honest MVP limitations
This is a **web MVP**, not a native Android application. Browser GPS may stop or be throttled when Chrome is backgrounded or the screen is locked. It is not yet suitable as a dependable continuous-driving tracker. For the intended continuous background tracking, add a Capacitor/Android native foreground location service and request Android's required permissions. Automatic song detection also needs a native Android notification-listener/media-session component; this MVP only shares manually entered metadata.

The current room keeps latest locations in Durable Object memory. A room restart clears live positions until phones send their next update. Membership is code-based and not hardened for public production: anyone with the trip code can join; there is no account verification, rate limiting, member removal, or secure invitation expiry. Treat this as a private prototype.

The 100m rule is a prototype heuristic. GPS accuracy, road layout, direction, stale updates and speed sampling can produce false positives/negatives. Do not rely on it as a safety system or use it instead of attentive driving.

## Deploy to Cloudflare

Prerequisites: Node.js 20+, a Cloudflare account, and Wrangler authentication.

1. Install dependencies:
   ```bash
   npm install
   npx wrangler login
   ```
2. Create D1:
   ```bash
   npx wrangler d1 create convoyx-db
   ```
3. Copy the `database_id` returned by Wrangler into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
4. Apply the schema:
   ```bash
   npx wrangler d1 migrations apply convoyx-db --remote
   ```
5. Deploy:
   ```bash
   npm run deploy
   ```
6. Open the `*.workers.dev` URL printed by Wrangler on Android Chrome. Use HTTPS (the workers.dev URL is HTTPS), allow location, create a trip on one phone and join with the code on the others.
7. In Chrome, use **⋮ → Add to Home screen** to install the PWA.

For local development:
```bash
npm run db:migrate:local
npm run dev
```

## Architecture
- Cloudflare Worker serves the PWA and HTTP API.
- D1 stores trip and member records.
- One Durable Object instance per trip handles WebSocket broadcasts and latest live positions.
- Leaflet + OpenStreetMap tiles render the map.

## Before real-world use
- Add proper authentication and authorization; validate that each WebSocket member belongs to the trip.
- Add request validation, rate limits, abuse controls, retention/deletion controls and privacy policy.
- Persist live state / last-seen status and handle reconnects robustly.
- Add native Android foreground location tracking and media metadata adapter.
- Test on multiple Android models, with screen locked, battery saver enabled, weak mobile data and GPS drift.
- Review Cloudflare and OpenStreetMap usage policies and current pricing/limits.
