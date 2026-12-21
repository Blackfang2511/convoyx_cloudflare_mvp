const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders() });
      }
      try {
        if (url.pathname === "/api/trips" && request.method === "POST") {
          const body = await request.json();
          const name = clean(body.name, 40);
          const car = clean(body.car, 40);
          const destination = clean(body.destination || "", 100);
          if (!name || !car) return json({ error: "Name and car name are required." }, 400);
          let code = randomCode();
          for (let i = 0; i < 5; i++) {
            const exists = await env.DB.prepare("SELECT code FROM trips WHERE code = ?").bind(code).first();
            if (!exists) break;
            code = randomCode();
          }
          const tripId = crypto.randomUUID();
          const memberId = crypto.randomUUID();
          const now = new Date().toISOString();
          await env.DB.prepare("INSERT INTO trips (id, code, destination, created_at) VALUES (?, ?, ?, ?)")
            .bind(tripId, code, destination, now).run();
          await env.DB.prepare("INSERT INTO members (id, trip_id, display_name, car_name, joined_at) VALUES (?, ?, ?, ?, ?)")
            .bind(memberId, tripId, name, car, now).run();
          return json({ code, tripId, memberId, name, car, destination });
        }

        if (url.pathname === "/api/join" && request.method === "POST") {
          const body = await request.json();
          const code = clean(body.code, 6).toUpperCase();
          const name = clean(body.name, 40);
          const car = clean(body.car, 40);
          if (!code || !name || !car) return json({ error: "Trip code, name and car name are required." }, 400);
          const trip = await env.DB.prepare("SELECT * FROM trips WHERE code = ?").bind(code).first();
          if (!trip) return json({ error: "Trip not found. Check the code." }, 404);
          const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE trip_id = ?").bind(trip.id).first();
          if (count.n >= 5) return json({ error: "This trip already has five cars." }, 409);
          const memberId = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO members (id, trip_id, display_name, car_name, joined_at) VALUES (?, ?, ?, ?, ?)")
            .bind(memberId, trip.id, name, car, new Date().toISOString()).run();
          return json({ code, tripId: trip.id, memberId, name, car, destination: trip.destination });
        }

        const match = url.pathname.match(/^\/api\/trips\/([A-Z0-9]{6})\/ws$/);
        if (match && request.headers.get("Upgrade") === "websocket") {
          const code = match[1];
          const trip = await env.DB.prepare("SELECT id FROM trips WHERE code = ?").bind(code).first();
          if (!trip) return json({ error: "Trip not found." }, 404);
          const pair = new WebSocketPair();
          const [client, server] = Object.values(pair);
          const id = env.TRIP_ROOMS.idFromName(trip.id);
          const room = env.TRIP_ROOMS.get(id);
          const response = await room.fetch("https://room/connect", { headers: request.headers, webSocket: server });
          return new Response(response.body, { status: response.status, webSocket: client, headers: corsHeaders() });
        }

        const tripMatch = url.pathname.match(/^\/api\/trips\/([A-Z0-9]{6})$/);
        if (tripMatch && request.method === "GET") {
          const trip = await env.DB.prepare("SELECT * FROM trips WHERE code = ?").bind(tripMatch[1]).first();
          if (!trip) return json({ error: "Trip not found." }, 404);
          const members = await env.DB.prepare("SELECT id, display_name AS name, car_name AS car FROM members WHERE trip_id = ? ORDER BY joined_at")
            .bind(trip.id).all();
          return json({ trip: { code: trip.code, destination: trip.destination }, members: members.results });
        }
      } catch (e) {
        return json({ error: "Server error: " + (e?.message || "unknown") }, 500);
      }
      return json({ error: "Not found." }, 404);
    }
    return env.ASSETS.fetch(request);
  }
};

export class TripRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.sessions = new Map();
    this.locations = new Map();
  }
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.sessions.set(server, { connectedAt: Date.now() });
    server.send(JSON.stringify({ type: "snapshot", locations: [...this.locations.values()] }));
    server.addEventListener("message", event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "location" && msg.memberId && validLocation(msg)) {
          const item = {
            memberId: String(msg.memberId).slice(0, 64),
            name: clean(msg.name, 40) || "Tripmate",
            car: clean(msg.car, 40) || "Car",
            lat: Number(msg.lat), lng: Number(msg.lng),
            speed: Number.isFinite(Number(msg.speed)) ? Number(msg.speed) : 0,
            heading: Number.isFinite(Number(msg.heading)) ? Number(msg.heading) : 0,
            accuracy: Number.isFinite(Number(msg.accuracy)) ? Number(msg.accuracy) : 999,
            updatedAt: Date.now(),
            musicTitle: clean(msg.musicTitle || "", 100),
            musicArtist: clean(msg.musicArtist || "", 100)
          };
          this.locations.set(item.memberId, item);
          this.broadcast({ type: "location", location: item });
        } else if (msg.type === "leave" && msg.memberId) {
          this.locations.delete(String(msg.memberId));
          this.broadcast({ type: "left", memberId: String(msg.memberId) });
        }
      } catch {}
    });
    const close = () => {
      this.sessions.delete(server);
      // Keep last location briefly; clients may reconnect during weak coverage.
    };
    server.addEventListener("close", close);
    server.addEventListener("error", close);
    return new Response(null, { status: 101, webSocket: client });
  }
  broadcast(payload) {
    const text = JSON.stringify(payload);
    for (const ws of this.sessions.keys()) {
      try { ws.send(text); } catch { this.sessions.delete(ws); }
    }
  }
}
function validLocation(m) {
  return Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng)) &&
    Math.abs(Number(m.lat)) <= 90 && Math.abs(Number(m.lng)) <= 180;
}
function clean(value, max) {
  return String(value ?? "").trim().replace(/[<>]/g, "").slice(0, max);
}
function corsHeaders() {
  return { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" };
}
