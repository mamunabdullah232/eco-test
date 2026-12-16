# Free Cloudflare Pages deployment

The school portal now has a Cloudflare Pages backend. It uses **D1** for notices, profiles, settings and sessions, and **Workers KV** for uploaded PDFs and photographs. It does not require R2, a paid Workers plan or a Node.js server in production. Stay within the account's free allowances.

## Fix the reported build error

The old Pages output setting, `xohopathi_home_and_class_test`, points to a folder that no longer exists. This is the exact cause of the supplied failed build log.

For a Pages project dedicated to the school, use:

| Setting | Value |
| --- | --- |
| Repository | `mamunabdullah232/eco-test` |
| School branch | `codex/jaluguti-school-portal` |
| Framework preset | None |
| Root directory | `school-portal` |
| Build command | `node scripts/build-cloudflare.mjs` |
| Build output directory | `dist` |
| Build environment variable | `NODE_VERSION` = `24` |

Set both production and preview build settings where the dashboard offers separate values. Select the school branch for a new school project; for the existing `eco-test` project, first test its preview on that branch. Before using it as the live school project, select the school branch as its production branch. Keep the existing root site's source, CNAME and Hostinger DNS unchanged during this step.

The build writes only the public pages, assets, a bundled `_worker.js`, `_routes.json`, security headers and a 404 page to `dist`. It never copies `.env`, database files, test files or server-side Node source into public assets. No dependencies or npm install are required for this build.

## Connect the database

1. Under **Storage & databases → D1**, create a database named `jaluguti-school`.
2. Open its **Console** and run the statements in [`cloudflare/schema.sql`](cloudflare/schema.sql). Running these `CREATE ... IF NOT EXISTS` statements again is safe; it does not delete existing content.
3. Open the school Pages project → **Settings → Bindings → Add → D1 database**.
4. Use variable name **`DB`** and choose `jaluguti-school`.

## Connect uploaded-file storage

1. Under **Storage & databases → KV**, create a namespace named `jaluguti-school-files`.
2. In the school Pages project → **Settings → Bindings → Add → KV namespace**, use variable name **`FILES`** and choose that namespace.
3. Set the required bindings for each deployment environment. Keep preview data separate from production data when testing existing content.

The application reserves up to 900 MiB for files in its database before writing to KV. Other apps using the same Cloudflare account can consume the shared free storage too, so check the account's usage. Each upload is limited to 10 MB. KV has daily read/write limits; free operations fail when their allowance is exhausted. Published media can take up to about 60 seconds to appear in another region because KV is eventually consistent. Notices and profiles are stored in D1 rather than KV.

## Choose the admin login privately

1. In the Pages project → **Settings → Variables and Secrets**, add a **secret** named **`SETUP_TOKEN`**. Choose a random key or a unique passphrase of 24–512 characters. Keep it private.
2. Redeploy after configuring bindings and the secret.
3. Open `https://<school-project>.pages.dev/admin`. The first-time setup form appears while no admin account exists.
4. Enter the setup key, choose an admin username, and choose/confirm an admin password of at least 12 characters.
5. After setup, sign in and publish a test notice. Setup automatically refuses further account creation. You can then remove `SETUP_TOKEN` from Cloudflare and redeploy.

The original password stays in the browser during Cloudflare login. Browser Web Crypto derives a salted PBKDF2-SHA-256 value using 600,000 iterations, then sends that credential over HTTPS. D1 stores only SHA-256 of that derived credential; the stored verifier cannot be sent directly to sign in. This keeps password stretching outside the Free plan's tight Worker CPU budget. The derived credential is password-equivalent: never log or expose it. Sessions use hashed random tokens, Secure/HttpOnly/SameSite cookies and CSRF tokens. Sign-in and setup attempts are throttled in D1. There is no public account registration or password-reset email service.

## Connect jhss.xohopathi.in

Once the school **production** deployment and admin publishing work:

1. In the school Pages project → **Custom domains**, add `jhss.xohopathi.in`.
2. Follow the displayed instructions to add a **CNAME** for `jhss` in Hostinger, targeting the school's actual `<project>.pages.dev` hostname.
3. Wait for Cloudflare to show the custom domain as active with HTTPS, then test the homepage, uploaded files and admin login on it.

For this Pages subdomain setup, the domain registration and DNS can remain at Hostinger. A CNAME alone is insufficient: add the hostname in the Pages project's Custom domains screen first. The portal remains unlisted in the Xohopathi homepage and sitemap.

## Backups and migration

The dashboard's content JSON export contains records and media references, not file binaries. For a complete backup, export the D1 database from Cloudflare and retain copies of all KV file objects with their original keys. Keep the setup/admin secrets separate from backups. Verify restores before relying on them. Never copy the local Node `.data` folder to Cloudflare; Cloudflare uses separate D1/KV storage.

To move to another school domain on the same Pages app, add it through Custom domains and configure its DNS/HTTPS. The app uses same-origin relative URLs. To move providers, export records and uploaded files and adapt their storage bindings; keep a verified backup before switching.

## Verification

```text
node scripts/build-cloudflare.mjs
node --check dist/_worker.js
node --test test/*.test.mjs
```

The runtime test can use Cloudflare's `miniflare` development package if installed locally (`npm install --no-save --package-lock=false miniflare`), or the `MINIFLARE_MODULE` environment variable pointing to its module entry file. Without Miniflare, that optional runtime test reports a skip rather than pretending to verify the edge runtime. The original Node server tests still run without dependencies. Hosted deployment, actual free-plan CPU metrics, bindings and DNS must be verified separately in the real Cloudflare account.

Official references: [Pages advanced mode](https://developers.cloudflare.com/pages/functions/advanced-mode/), [bindings](https://developers.cloudflare.com/pages/functions/bindings/), [custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/), [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).
