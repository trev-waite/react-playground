# Deployment

`.github/workflows/ci.yml` checks every pull request and deploys `main` to [studio.trevorwaite.com](https://studio.trevorwaite.com), a Cloudflare Worker that serves only static assets.

`.github/workflows/weekly.yml` runs the checks too slow for every pull request, on Mondays and when `main` changes what they cover. While its last run on `main` has not passed, every CI run repeats those checks itself, so pull requests fail until one fixes them.

Cloudflare adds two scripts to every page. `_headers` allows its Web Analytics, which has an address of its own. It blocks the bot detection one, which is inline and differs on each request: headers as fixed as these could allow it only along with every other inline script.

## Caching

Every response keeps Cloudflare's default, `public, max-age=0, must-revalidate`: a browser checks every file with Cloudflare on each visit. An unchanged script, style or font answers with an empty 304. Pages carry no ETag, so they download again. `check:deploy` keeps `Cache-Control` out of `_headers`, because those rules match by URL alone. A year-long rule for `/assets/*` would also cover a missing file's 404, and one rule per file runs into Cloudflare's limit of 100.

## Undo a bad deploy

Find the last good version under Workers → `react-playground` → Deployments and run `bunx wrangler rollback <version-id>` in `apps/web`. Without an ID, Wrangler picks the previous deployment, which may be the same bad build deployed earlier.

Nothing tests production after a deploy. For a minute or two Cloudflare serves old and new versions side by side, so a new chunk can 404 even when the deploy is fine, and a smoke test there kept rolling back good deploys.

## Change the domain

Edit the `custom_domain` route in `apps/web/wrangler.json`. The next deploy attaches the new hostname and its DNS record; detach the old one under Workers → `react-playground` → Domains & Routes. The `trevorwaite.com` zone belongs to the knight site, so HTTPS redirects, HSTS, and bot protection are set there.

## Credentials

Secrets of the `prod` environment, restricted to the `main` branch:

| Secret | Scope |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `trevorwaite.com` zone. |
| `CLOUDFLARE_DEPLOY_TOKEN` | Account: Workers Admin, Account Settings Read. Zone `trevorwaite.com`: Workers Routes Edit. |

Workers Routes is zone-wide, so this token can also change the knight site's routes. Give it an expiry and renew it before then.

## Repository settings

Only collaborators can open pull requests. The `main` ruleset blocks deletion and force pushes, keeps history linear, and requires a pull request whose "Typecheck, test, build" check passes on an up-to-date branch, with no bypass. Actions may run only GitHub-owned actions and `oven-sh/setup-bun`, pinned to full commit SHAs, with a read-only default token. Secret scanning with push protection and Dependabot are on.
