# Ward

One sign-in for a dozen self-hosted apps on one domain. Each app keeps its own accounts and its own login page, and
offers "Sign in with Ward" as a second way in.

<p align="center">
  <img src="docs/images/sign-in.webp" width="49%" alt="Ward's login page, headed Continue to Atrium: You'll go straight back to the app, a username, a password and a Sign in button">
  <img src="docs/images/continue-as.webp" width="49%" alt="The same page for someone already signed in: Continue as atrium-tester, or Use another account">
</p>

**Status:** Personal project, in production since October 2026 behind most of its owner's apps. The
[status page](corpus/wiki/status.md) says what was built when, and what still waits for a deploy.

## What it does

- It's an OpenID Connect provider. The button sends you to Ward, you sign in once, and the app gets a signed answer that
  says who you are.
- Grants decide who may use which app. An account without a grant for an app can't get in through the button. The grant
  carries a first role, and from then on the app owns that person's role.
- Signing out ends it everywhere. Apps ask Ward at most every 30 seconds whether a session is still good, so a session
  you end is dead in all of them within half a minute.
- A stolen cookie gives itself away. When a spent refresh token turns up again, Ward ends the whole session.
- An app can email its own Ward users without ever seeing their addresses.
- [`shared-library/`](shared-library/README.md) is what the apps copy in: local accounts, sessions, the lockout, the
  button and the 30-second check.

Apps go on working while Ward is down, because their own login never calls it.

## Screenshots

| Your account, and what you can reach | The admin console |
|---|---|
| ![The account page of atrium-tester: who you are, one grant under What you can reach, and a form to change the password](docs/images/account.webp) | ![Ward console under a striped bar reading Break-glass credential: nine registered apps from almanac to wicket, all closed to public registration](docs/images/console-apps.webp) |

No account opens the console, the owner's included. It takes a separate login that lives in the server's environment.
Both pictures come from a scratch copy with a made-up account ([docs/images/shots.md](docs/images/shots.md)).

## How it works

The API is Fastify on SQLite and holds the one signing key. The pages are React. This is one sign-in:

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

[Sessions and tokens](docs/docs/sessions.mdx) explains rotation, the stolen-cookie alarm and the case of two open tabs.
[Architecture](docs/docs/architecture.mdx) has the full picture.

## Run it locally

You need Node 26 or later, and Docker to run Ward the way the apps use it.

```bash
npm install
npm run check    # types, lint, format, conventions and the tests
```

[infrastructure/local/README.md](infrastructure/local/README.md) starts Ward with its pages at <http://localhost:8792>.
Its seed script registers the apps it finds beside this checkout and writes each one's `WARD_OIDC_*` settings into that
app's env file. [.env.example](.env.example) lists Ward's own settings.

## Project layout

| Path | What lives there |
|---|---|
| `api/` | The provider, sign-in, sessions, grants, mail, the console's routes |
| `ui/` | The login, account and console pages |
| `shared-library/` | The library apps copy in |
| `infrastructure/` | The image and compose file, and `local/` for Ward on your machine |
| `docs/` | The docs site, and the images used here |
| `corpus/` | The project's wiki and the briefs that built it |

## Docs

- [shared-library/README.md](shared-library/README.md): adding Ward to an app
- [docs/](docs/README.md): the pages of the docs site, the main flows as charts, the design
- [corpus/](corpus/index.md): decisions, the options that were turned down, where things stand

## License

No license file yet. `package.json` declares MIT.
