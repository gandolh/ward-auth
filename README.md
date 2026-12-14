# Ward

The shared sign-in for the side projects on one production domain. Each app keeps its own accounts
and its own login page, and offers "Sign in with Ward" as a second way in. Ward is the OpenID
Connect provider behind that button, and a grant per app decides who may use it.

<p align="center">
  <img src="docs/images/sign-in.webp" width="100%" alt="Ward's login page, headed 'Continue to Atrium' because the visitor came from Atrium's Sign in with Ward button, with a line saying they go straight back to the app, Username and Password fields on one card, a Sign in button and a Back to Atrium link">
</p>

**Status:** Personal project, in production since 2026-10-04. Since the release of 2026-10-22
it runs on a host of its own, `ward.<domain>`; before that it was at `/ward/` on the
production site. Since 2026-10-13 it is an OIDC provider: atrium, newspapper, public-resource-map,
sports-app and shelfmark offer "Sign in with Ward" beside their own login, and satchel and almanac
are registered for local development. The GitHub repo is `<owner>/ward-auth` and the folder is
still called `wzd_auth`; the service is Ward ([why](corpus/wiki/overview.md#naming)). The redesign
of 2026-11-13, the "Continue as" chooser and the restyled server pages are built but not deployed,
so production still shows the older pages. The images show `main` on 2026-12-07.

## What it does

- Runs an OpenID Connect provider (authorization code with PKCE). An app's "Sign in with Ward"
  button sends the person to Ward's login page, and Ward sends them back with an ID token. Someone
  already signed in to Ward is asked to continue as that account or use another. Apps
  authenticate as clients with `private_key_jwt`; Ward stores only their public keys.
- Decides who may use each app's button with grants: an account, an app, a role. The role only
  seeds a new user's first role; after that the app owns it.
- Ends sessions in one place: signing out, "sign out my other devices" (a password change does the
  same), or a revoke from the admin console. Apps ask `POST /session-status` at most every 30
  seconds, so every session that began with Ward ends within 30 seconds. A spent refresh token
  that turns up again revokes the whole session, because that is what a stolen cookie looks like.
- Lets an app email its own Ward-linked users through `POST /notify` without seeing their addresses.
- Ships the code apps share, `shared-library/`: local accounts, sessions, the lockout, the Ward
  button and the 30-second check, as a built bundle each app copies in.

Apps keep working while Ward is down, through their own local sign-in. The design and what it
replaced are in [corpus/wiki/decisions-oidc.md](corpus/wiki/decisions-oidc.md).

## Screenshots

The account page shows a signed-in person who they are and which apps they can reach.

![Ward's account page for atrium-tester: the username, account id and no email on record beside What you can reach, with one grant, the user role in Atrium, and the change-password form](docs/images/account.webp)

The admin console's app list, on a local copy of Ward. The console only accepts a break-glass login
set in Ward's environment; no account, not even the owner's, can reach it.

![Ward console on the Apps page of a local copy, captured on 2026-12-07: under a striped break-glass bar, the eleven apps the local seed registers, from almanac to wicket, all closed to public registration](docs/images/console-apps.webp)

## How it works

Ward has two parts on one origin. The API at `/ward-api` is Fastify on SQLite and holds the one
Ed25519 signing key; the provider is mounted at `/ward-api/oidc`. The React UI at the root of `ward.<domain>` has the
login, account and console pages. A Ward sign-in goes like this:

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as An app, e.g. /atrium
  participant W as Ward
  B->>A: press "Sign in with Ward"
  A-->>B: go to Ward's authorize endpoint (state, nonce, PKCE)
  B->>W: Ward's login page, username and password
  W-->>B: back to the app's callback with a code
  A->>W: exchange the code, signed client assertion
  W-->>A: ID token: subject, username, role, ward_sid
  A-->>B: the app's own session cookie
  A->>W: POST /session-status, at most every 30 s
  W-->>A: is ward_sid still live and the grant held?
```

Rotation, the stolen-cookie alarm and the two-tab race that is not theft are on the docs site's
[Sessions and tokens](docs/docs/sessions.mdx) page. The full picture is
[Architecture](docs/docs/architecture.mdx).

## Run it locally

Requires Node 26 or later (`.nvmrc` pins 26.15.0), and Docker to run Ward itself.

```bash
npm install
npm test             # Vitest across api, ui and shared-library
npm run typecheck
npm run lint
npm run build
```

To run Ward with its UI, follow [infrastructure/local/README.md](infrastructure/local/README.md).
Docker Compose serves it at <http://localhost:8792>, and a seed script registers each app as an OIDC
client and writes its `WARD_OIDC_*` values into the app's local env file. Environment variables are
listed in [.env.example](.env.example).

## Project layout

| Path              | What lives there                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `api/`            | The Fastify API: the OIDC provider, sign-in, sessions, grants, mail, the console, migrations  |
| `ui/`             | The React UI at the root of `ward.<domain>`: login, register, verify, account and the console |
| `shared-library/` | The auth library apps vendor: local accounts and "Sign in with Ward"                          |
| `docs/`           | The docs site at `/ward/docs` (Docusaurus), plus the images in this README                    |
| `infrastructure/` | The container image and compose file; `local/` runs Ward in Docker                            |
| `corpus/`         | The project wiki: decisions, status and the log of how Ward was built                         |

## Docs

- [docs/](docs/README.md): what is in the docs folder, and the images used here
- Docs site: `/ward/docs/` on the production site, with the HTTP API, OIDC, the data model and
  configuration
- [Adoption guide](shared-library/README.md): how an app vendors the library and wires the Ward
  button
- [Project wiki](corpus/index.md): decisions, status and the log of how it was built

## License

No LICENSE file yet. `package.json` declares MIT.
