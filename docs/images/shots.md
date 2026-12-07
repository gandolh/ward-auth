# README images

How each image was made, so the next refresh is a re-run. Re-take an image when the screen it shows
changes.

| File | Shows | How to reach that state | Viewport | Data | Taken |
| --- | --- | --- | --- | --- | --- |
| sign-in.webp | The login page as an app's visitor sees it | on the scratch copy (below), open Ward's authorize endpoint as Atrium would (`/ward-api/oidc/auth` with `client_id=atrium`, its redirect URI, `response_type=code`, `scope=openid`, a state, a nonce and an S256 code challenge), which lands on `/login?oidc=<uid>` headed "Continue to Atrium"; then blur the focused field | 1280×800 @2x, cropped to `1336:1600:0:0` (the left column) | none, empty form | 2026-12-07 |
| account.webp | The account page: who you are, what you can reach | on the scratch copy, sign in at `/login` as `atrium-tester`, open `/account` | 1280×800 @2x, cropped to `2424:1544:0:0` (the first cards) | a made-up account with the user role in Atrium | 2026-12-07 |
| console-apps.webp | The admin console's app list | on the scratch copy, sign in at `/console` with its break-glass login, open Apps, then blur the focused link | 1280×840 @2x | the eleven apps `infrastructure/local/seed.mjs` lists, registered closed | 2026-12-07 |

All three come from one scratch copy of Ward, started for the shots and deleted after. None comes
from production. Until 2026-10-27, sign-in.webp and account.webp came from the local Ward in Docker
([infrastructure/local/README.md](../../infrastructure/local/README.md)).

The scratch copy shows only what was made for the shots, not whatever a long-lived database still
holds. The recipe: make a
temporary directory, write a throwaway signing key into it with
`npx tsx api/src/tokens/keygen.ts <dir>/signing-key.pem`, and start `npx tsx api/src/server.ts` from
the repo root with `PORT=8791`, `WARD_DB_PATH`, `WARD_SIGNING_KEY_PATH` and `WARD_MAIL_FILE_DIR`
inside that directory, `WARD_MAIL_TRANSPORT=file`, a `WARD_MAIL_FROM`, `WARD_PUBLIC_ORIGIN=http://localhost:5199`,
`WARD_OIDC_ISSUER=http://localhost:5199/ward-api/oidc` and `WARD_UI_URL=http://localhost:5199`, and a
made-up `WARD_ADMIN_USERNAME` and `WARD_ADMIN_PASSWORD` passed in the environment, never written
into the repo. Start the UI with `npx vite --port 5199` in `ui/`; its dev server proxies
`/ward-api` to port 8791. Sign in with `POST /ward-api/console/login`, register each app with
`POST /ward-api/console/apps` (`{ slug, name }`). For the other two shots, register Atrium as an OIDC
client with `PUT /ward-api/console/apps/atrium/oidc` (its redirect URI
`http://localhost:5173/atrium-api/auth/ward/callback` and a throwaway Ed25519 public JWK; nothing
signs with it), create `atrium-tester` with `POST /ward-api/console/accounts` and a random password,
and grant it with `POST /ward-api/console/grants` (`{ subject, appSlug: "atrium", role: "user" }`).
Send an `Origin` of `http://localhost:5199` with each call. Take the shots, then stop both and
delete the directory. Eleven rows need the 840 px viewport.

The "Continue to" heading appears only for an OpenID Connect sign-in, which is why sign-in.webp
starts at the authorize endpoint. A browser that already holds a Ward session sees the "Continue as"
chooser there instead of the form, so take it in a fresh context.

Before re-taking one, check nothing personal is on screen: no real names or emails, and no client keys.
The Accounts page lists every local account, so it is not used here.

Capture: on 2026-12-07, Playwright's Chromium, a fresh context per image at the viewport in the
table, wait for network idle and `document.fonts.ready`, then 1.5 s, and a viewport screenshot. Until
then `agent-browser --session <name> set viewport <w> <h> 2` did the same. Then
`ffmpeg -i shot.png -vf crop=<w>:<h>:<x>:<y> -c:v libwebp -quality 82 shot.webp`, with the crop from
the table where it names one.

The "How it works" diagram in the main README is a Mermaid block, so it has no image file. The
interactive diagrams on the docs site are built from `docs/diagrams/`.
