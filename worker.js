
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors }
  });

const b64 = b =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const body = b64(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(body)
  );
  return body + "." + b64(sig);
}

async function verify(token, secret) {
  try {
    const [body] = token.split(".");
    const data = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    return await sign(data, secret) === token ? data : null;
  } catch {
    return null;
  }
}

function safeText(v, max = 3000) {
  return String(v ?? "").trim().slice(0, max);
}

async function auth(req, env) {
  const h = req.headers.get("Authorization") || "";
  const p = await verify(h.replace(/^Bearer\s+/i, ""), env.AUTH_SECRET);
  return p && p.exp > Date.now() / 1000 ? p : null;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS")
      return new Response(null, { headers: cors });

    const u = new URL(req.url);
    const p = u.pathname;

    try {
      if (p === "/api/health")
        return json({ ok: true, mode: "test", ordersEnabled: false, fileUpload: false });

      if (p === "/api/products" && req.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT id,name,department,condition,price,sale FROM products ORDER BY id DESC"
        ).all();
        return json({ products: results });
      }

      if (p === "/api/requests" && req.method === "POST") {
        const d = await req.json();

        if (!["service", "quotation"].includes(d.kind) ||
            !safeText(d.name, 100) || !safeText(d.phone, 30))
          return json({ error: "Name, phone and request type are required." }, 400);

        const ref = "HK-" + Date.now().toString(36).toUpperCase();

        await env.DB.prepare(
          `INSERT INTO requests
          (reference,kind,name,phone,city,area,machine,category,quantity,specs,details,file_ids)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
        ).bind(
          ref, d.kind, safeText(d.name, 100), safeText(d.phone, 30),
          safeText(d.city, 120), safeText(d.area, 120),
          safeText(d.machine, 100), safeText(d.category, 120),
          safeText(d.quantity, 80), safeText(d.specs, 300),
          safeText(d.details, 3000), "[]"
        ).run();

        return json({ ok: true, reference: ref });
      }

      if (p === "/api/admin/login" && req.method === "POST") {
        const d = await req.json();

        if (d.username !== env.ADMIN_USERNAME ||
            d.password !== env.ADMIN_PASSWORD)
          return json({ error: "Invalid username or password." }, 401);

        const token = await sign({
          sub: "admin",
          exp: Math.floor(Date.now() / 1000) + 28800
        }, env.AUTH_SECRET);

        return json({ token });
      }

      if (p.startsWith("/api/admin/")) {
        const user = await auth(req, env);
        if (!user) return json({ error: "Authentication required." }, 401);

        if (p === "/api/admin/requests" && req.method === "GET") {
          const { results } = await env.DB.prepare(
            "SELECT * FROM requests ORDER BY id DESC LIMIT 300"
          ).all();
          return json({
            requests: results.map(x => ({
              ...x,
              file_ids: JSON.parse(x.file_ids || "[]")
            }))
          });
        }

        if (p === "/api/admin/products" && req.method === "GET") {
          const { results } = await env.DB.prepare(
            "SELECT * FROM products ORDER BY id DESC"
          ).all();
          return json({ products: results });
        }

        if (p === "/api/admin/products" && req.method === "POST") {
          const d = await req.json();
          if (!safeText(d.name, 160))
            return json({ error: "Product name required." }, 400);

          const r = await env.DB.prepare(
            "INSERT INTO products(name,department,condition,price,sale) VALUES(?,?,?,?,?)"
          ).bind(
            safeText(d.name, 160),
            safeText(d.department, 80),
            safeText(d.condition, 40),
            safeText(d.price, 80) || "Request price",
            d.sale === "1" ? 1 : 0
          ).run();

          return json({ ok: true, id: r.meta.last_row_id });
        }

        let m = p.match(/^\/api\/admin\/requests\/(\d+)$/);
        if (m && req.method === "PATCH") {
          const d = await req.json();
          const valid = [
            "new", "reviewing", "confirmed",
            "in_progress", "dispatched", "completed", "cancelled"
          ];

          if (!valid.includes(d.status))
            return json({ error: "Invalid status." }, 400);

          await env.DB.prepare(
            "UPDATE requests SET status=? WHERE id=?"
          ).bind(d.status, Number(m[1])).run();

          return json({ ok: true });
        }

        m = p.match(/^\/api\/admin\/products\/(\d+)$/);
        if (m && req.method === "DELETE") {
          await env.DB.prepare(
            "DELETE FROM products WHERE id=?"
          ).bind(Number(m[1])).run();

          return json({ ok: true });
        }
      }

      return json({ error: "Not found" }, 404);

    } catch (e) {
      return json({
        error: "Server error. Check Cloudflare bindings and database setup."
      }, 500);
    }
  }
};
