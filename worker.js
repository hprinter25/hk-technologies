const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...cors,
    },
  });

const b64 = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const body = b64(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body)
  );

  return `${body}.${b64(sig)}`;
}

async function verify(token, secret) {
  try {
    const [body] = token.split(".");
    const payload = JSON.parse(
      atob(body.replace(/-/g, "+").replace(/_/g, "/"))
    );
    const expected = await sign(payload, secret);

    return expected === token ? payload : null;
  } catch {
    return null;
  }
}

function safeText(value, max = 3000) {
  return String(value ?? "").trim().slice(0, max);
}

async function auth(req, env) {
  const header = req.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  const payload = await verify(token, env.AUTH_SECRET);

  return payload && payload.exp > Date.now() / 1000 ? payload : null;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const url = new URL(req.url);
    const path = url.pathname;

    try {
      // 1. Health Check
      if (path === "/api/health") {
        return json({
          ok: true,
          mode: "test",
          ordersEnabled: false,
        });
      }

      // 2. Public: Get All Products
      if (path === "/api/products" && req.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT id, name, department, condition, price, sale FROM products ORDER BY id DESC"
        ).all();

        return json({ products: results });
      }

      // 3. Public: Submit Service / Quotation Request
      if (path === "/api/requests" && req.method === "POST") {
        const data = await req.json();

        if (
          !["service", "quotation"].includes(data.kind) ||
          !safeText(data.name, 100) ||
          !safeText(data.phone, 30)
        ) {
          return json(
            { error: "Name, phone and request type are required." },
            400
          );
        }

        const reference = "HK-" + Date.now().toString(36).toUpperCase();

        await env.DB.prepare(
          `INSERT INTO requests (
            reference, kind, name, phone, city, area, machine, category, quantity, specs, details, file_ids
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            reference,
            data.kind,
            safeText(data.name, 100),
            safeText(data.phone, 30),
            safeText(data.city, 120),
            safeText(data.area, 120),
            safeText(data.machine, 100),
            safeText(data.category, 120),
            safeText(data.quantity, 80),
            safeText(data.specs, 300),
            safeText(data.details, 3000),
            "[]"
          )
          .run();

        return json({
          ok: true,
          reference,
        });
      }

      // 4. Admin: Login
      if (path === "/api/admin/login" && req.method === "POST") {
        const data = await req.json();

        if (
          data.username !== env.ADMIN_USERNAME ||
          data.password !== env.ADMIN_PASSWORD
        ) {
          return json({ error: "Invalid username or password." }, 401);
        }

        const token = await sign(
          {
            sub: "admin",
            exp: Math.floor(Date.now() / 1000) + 28800,
          },
          env.AUTH_SECRET
        );

        return json({ token });
      }

      // 5. Protected Admin Routes
      if (path.startsWith("/api/admin/")) {
        const user = await auth(req, env);

        if (!user) {
          return json({ error: "Authentication required." }, 401);
        }

        // Get All Requests
        if (path === "/api/admin/requests" && req.method === "GET") {
          const { results } = await env.DB.prepare(
            "SELECT * FROM requests ORDER BY id DESC LIMIT 300"
          ).all();

          return json({
            requests: results.map((item) => ({
              ...item,
              file_ids: JSON.parse(item.file_ids || "[]"),
            })),
          });
        }

        // Get All Products (Admin)
        if (path === "/api/admin/products" && req.method === "GET") {
          const { results } = await env.DB.prepare(
            "SELECT * FROM products ORDER BY id DESC"
          ).all();

          return json({ products: results });
        }

        // Add New Product
        if (path === "/api/admin/products" && req.method === "POST") {
          const data = await req.json();

          if (!safeText(data.name, 160)) {
            return json({ error: "Product name required." }, 400);
          }

          const result = await env.DB.prepare(
            "INSERT INTO products (name, department, condition, price, sale) VALUES (?, ?, ?, ?, ?)"
          )
            .bind(
              safeText(data.name, 160),
              safeText(data.department, 80),
              safeText(data.condition, 40),
              safeText(data.price, 80) || "Request price",
              data.sale === "1" ? 1 : 0
            )
            .run();

          return json({
            ok: true,
            id: result.meta.last_row_id,
          });
        }

        // Update Request Status
        const requestMatch = path.match(/^\/api\/admin\/requests\/(\d+)$/);
        if (requestMatch && req.method === "PATCH") {
          const data = await req.json();
          const validStatuses = [
            "new",
            "reviewing",
            "confirmed",
            "in_progress",
            "dispatched",
            "completed",
            "cancelled",
          ];

          if (!validStatuses.includes(data.status)) {
            return json({ error: "Invalid status." }, 400);
          }

          await env.DB.prepare("UPDATE requests SET status = ? WHERE id = ?")
            .bind(data.status, Number(requestMatch[1]))
            .run();

          return json({ ok: true });
        }

        // Delete Product
        const productMatch = path.match(/^\/api\/admin\/products\/(\d+)$/);
        if (productMatch && req.method === "DELETE") {
          await env.DB.prepare("DELETE FROM products WHERE id = ?")
            .bind(Number(productMatch[1]))
            .run();

          return json({ ok: true });
        }
      }

      return json({ error: "Not found" }, 404);
    } catch (error) {
      return json(
        { error: "Server error. Check Cloudflare bindings and database setup." },
        500
      );
    }
  },
};
