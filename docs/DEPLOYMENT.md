# Deployment

`.github/workflows/ci.yml` checks every pull request and deploys `main` to [studio.trevorwaite.com](https://studio.trevorwaite.com), a Cloudflare Worker with static assets.

Cloudflare serves matching files directly. The build allows only content-hashed scripts, styles and fonts under `/assets/`, so they share one year-long cache rule. Missing URLs invoke `apps/web/worker.ts`, which returns the site's 404 page with `Cache-Control: no-store`. The `assets_navigation_has_no_effect` flag makes direct visits to missing files take that same path. Only misses count toward Worker requests.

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
