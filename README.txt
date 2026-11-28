HK TECHNOLOGIES — CLOUDFLARE BUILD PACKAGE (TEST MODE)

Included: responsive website, Pages Advanced Mode Worker API, D1 schema, R2 upload endpoint, admin login/dashboard, product and request management. Customer checkout and payment are deliberately disabled.

FILES
- index.html, style.css, app.js: customer website
- admin.html, admin.js: admin panel at /admin.html
- worker.js + _worker.js: backend API and Pages request router
- schema.sql: database tables
- wrangler.pages.toml: Cloudflare Pages configuration

WHAT IS ALREADY CODED
- Test-mode service and print quotation requests saved to D1
- PDF/DOC/DOCX/JPG/PNG/TIFF upload to R2 (15 MB per file)
- Admin login using server-side secrets
- Admin request inbox, status updates and authenticated file download
- Admin product add/delete and NEW/RC catalogue feed
- Checkout/real customer orders intentionally disabled

WHAT YOU MUST DO IN CLOUDFLARE (ONE-TIME SETUP)
1. Create a D1 database named hk-technologies-db. Copy its database ID into wrangler.pages.toml.
2. Create an R2 bucket named hk-technologies-files.
3. In Cloudflare Pages project settings, add secrets: ADMIN_USERNAME, ADMIN_PASSWORD, AUTH_SECRET. Use a long unique password and a long random AUTH_SECRET. Never put them in HTML/JS files.
4. Add the D1 binding named DB and R2 binding named FILES if not automatically picked up from the Wrangler config.
5. Run database schema: npx wrangler d1 execute hk-technologies-db --remote --file=schema.sql
6. Deploy the Pages project with this config: npx wrangler pages deploy . --project-name hk-technologies --config wrangler.pages.toml
7. Test https://YOUR-PROJECT.pages.dev/api/health. Then submit a TEST service request and a TEST print quotation with a file. Open /admin.html and confirm the request and file appear.

If using the Cloudflare dashboard upload-only flow, Advanced Mode `_worker.js` deployment may not be supported by simple static asset upload. Use Wrangler CLI deployment for this package, or configure Pages Functions with the same API code.

SECURITY BEFORE PUBLIC LAUNCH
- Configure a specific allowed origin instead of wildcard CORS.
- Add rate limiting and Cloudflare Turnstile to public form/upload endpoints.
- Add file retention/deletion policy and privacy/terms pages.
- Test admin login, file upload/download, database writes and mobile use.
- Confirm real products/prices, business address, contact details and technician roster.

REAL CUSTOMER ORDERS / PAYMENT ARE NOT ENABLED. Do not accept live orders until the final order flow is implemented and tested.
