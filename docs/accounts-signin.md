# Sign in (optional user accounts, #94)

Rooms work without an account, as before: anyone with the link joins as a guest and gets a join key. Signing in
with GitHub, Google, or an email and password only adds two things:

- **You stay you across devices.** Join a room signed in and your participant is linked to your account
  (`Participant.userId`). On your phone, signed in to the same account, `POST /api/me/rooms/:id/key` gives you the
  same participant and key, so you are not a second person in the room.
  Listening is tracked per device (#189): each tab sends a random `deviceId` with `POST /listening` and on its
  event stream, and you count as listening while any of your devices is. Requests without one behave as before.
- **My rooms.** `GET /api/me/rooms` lists the rooms you hosted or joined while signed in, newest first.

Nothing else changes: hosts are still the first to join, guests can do everything members can, and nothing asks
a guest to sign in.

## Turning it on

Sign-in is off unless the server has a session secret and at least one provider. With none set,
`GET /api/auth/providers` returns `{ "providers": [] }` and the UI hides every sign-in control.

| Env var | What |
|---|---|
| `OVERHEAR_SESSION_SECRET` | 32+ random characters (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`). Signs the cookies. Changing it signs everyone out. |
| `OVERHEAR_GITHUB_CLIENT_ID`, `OVERHEAR_GITHUB_CLIENT_SECRET` | A GitHub OAuth app (github.com/settings/developers → New OAuth App). |
| `OVERHEAR_GOOGLE_CLIENT_ID`, `OVERHEAR_GOOGLE_CLIENT_SECRET` | A Google OAuth client, type "Web application" (console.cloud.google.com → APIs & Services → Credentials). |
| `PUBLIC_URL` | The site's address, e.g. `https://overhear.example.com`. Used to build the redirect URL. |

A provider is offered only when both its id and secret are set. The redirect (callback) URL to register with each
provider is `<PUBLIC_URL>/api/auth/github/callback` and `<PUBLIC_URL>/api/auth/google/callback`; for local work,
set `PUBLIC_URL=http://localhost:5173` (the Vite dev server, which proxies `/api`) and register
`http://localhost:5173/api/auth/<provider>/callback`. Use `localhost`, which browsers treat as secure for the cookie.
Google scopes: `openid email profile`. GitHub scope: `read:user`.

## How sign-in works

Authorization code flow with PKCE (S256) and a `state` value, using only node built-ins (`crypto`, `fetch`):

1. `GET /api/auth/:provider/start?returnTo=/r/abcde` makes a random `state` and PKCE verifier, puts them (with
   `returnTo`, which must be a path on this site) in a short-lived signed cookie, and redirects to the provider.
2. The provider sends the browser to `/api/auth/:provider/callback?code&state`. The server checks `state` against
   the cookie (mismatch = refused), exchanges the code with the verifier, reads the profile once, and throws the
   provider's access token away.
3. It finds or creates the User for that provider account, sets the session cookie and redirects to `returnTo`.
   Any failure redirects to `returnTo?signin=failed` with no session.

## Email and password

On when a mailer is set: `OVERHEAR_RESEND_API_KEY` and `OVERHEAR_MAIL_FROM` (a Resend account with your domain verified),
or `OVERHEAR_MAIL_CONSOLE=1` for local work, which prints each email to the server log. `GET /api/auth/providers` then says
`"email": true`. It follows OWASP's authentication and password-storage cheat sheets and NIST 800-63B:

- **One emailed link both signs up and resets.** `POST /api/auth/email { email }` always answers 204, whether or not the
  email has an account, so no one can test which emails are registered. The link (`/account/password?token=`) lasts 30
  minutes; on that page you choose a password. Only the inbox's owner can ever set a password, so there is no separate
  "verify your email" step and no way to pre-register someone else's address.
- **Each link works once.** The token is signed (HMAC, purpose "email") and carries the account's session version from
  when it was sent; setting a password raises the version, so the link (and any older one) stops working.
- **Passwords:** 12 to 128 characters, no composition rules; refused if it is the email or appears in a known breach
  ([Have I Been Pwned's range API](https://haveibeenpwned.com/API/v3#PwnedPasswords): only the first 5 hex characters
  of its SHA-1 leave the server, with padding; if the service is down the check is skipped and logged). Stored as
  scrypt (N=2^15, r=8, p=3: 32 MiB, OWASP; 16-byte salt); the parameters are in the hash so they can be raised later.
- **Sign-in:** `POST /api/auth/login { email, password }`. Unknown email and wrong password get the same 401 message, and
  an unknown email still spends a scrypt on a decoy hash, so timing doesn't tell them apart either.
- **Limits** (in memory, per server): 5 wrong passwords per email and 30 per address per 15 minutes; 3 emails per address
  and 10 per IP per hour; 20 password sets per IP per 15 minutes. Then 429 in plain words.
- **Changing your password signs out every other device**: sessions carry the account's version (`sv`) and a cookie with
  an older one counts as signed out.
- **Login CSRF:** these POSTs accept JSON only, which a cross-site form can't send without a CORS preflight.
- **Linking:** a Google sign-in whose email Google has verified joins the account with that same verified email (and the
  other way round: an emailed link for a Google account's email adds a password to it). GitHub's email isn't verified, so
  it never links.

## Passkeys

On whenever `PUBLIC_URL` is set (`OVERHEAR_PASSKEYS=0` turns them off): a passkey belongs to that host name, so changing
the domain means everyone adds their passkeys again. Built on `@simplewebauthn/server` (MIT); `GET /api/auth/providers`
says `"passkeys": true`.

- **Add one** while signed in any other way: `POST /api/me/passkeys/options`, `startRegistration()` in the browser, then
  `POST /api/me/passkeys { response, name? }`. Discoverable (resident) credentials with user verification required, since a
  passkey stands in for the password: the device checks a fingerprint, face or PIN. Attestation "none": we don't ask
  which device it is, only for its public key. Up to 20 per account; one passkey can't be on two accounts.
- **Sign in** with no email typed: `POST /api/auth/passkey/options`, `startAuthentication()`, `POST /api/auth/passkey { response }`.
  The browser offers this site's passkeys only; a look-alike site's origin is refused, which is why passkeys can't be phished.
- The challenge travels in `__Host-overhear_webauthn` (signed, 5 minutes) and is accepted once, so a captured response
  can't be replayed (synced passkeys always report signature counter 0, so the counter alone wouldn't catch it).
- `GET /api/me/passkeys` lists name, created and last used; `POST /api/me/passkeys/:id/delete` removes one. Stored per
  account in `data/users.json`: the credential id, its public key, counter and transports. No private key ever reaches us.

## The session cookie

`__Host-overhear_session`: `HttpOnly; Secure; SameSite=Lax; Path=/`, valid 30 days. It holds only the user id, the
account's session version and an expiry, signed with HMAC-SHA256 under `OVERHEAR_SESSION_SECRET`; a changed or forged cookie counts as signed
out. `POST /api/auth/logout` clears it. SameSite=Lax keeps other sites from sending it with their POSTs.

## Join keys for signed-in people

A guest's join key is random, and only its hash is stored (`data/rooms/<id>.keys.json`). A signed-in person's key is
derived instead: HMAC of the room, participant and user under the session secret. The server can therefore give the
same key to each of your devices without storing it. Only its hash is saved, as for guests.

## What is stored

`data/users.json`, one entry per account: Overhear's id, the provider and the provider's account id, name, email
(if the provider shares it) and whether it is verified, avatar URL, when it was created, other sign-ins linked to it,
the session version, and a scrypt hash if a password was set. **No provider tokens**: the access token is used
once to read the profile and then dropped. Rooms store only `userId` on the participant.

## Deleting an account

`POST /api/me { "delete": true }` removes the entry from `data/users.json`, unlinks the user from every room's
participants (they stay in the room as a guest, keeping their key) and signs the browser out. Deleting a room is
separate (docs/privacy.md).

## UI

- On load, `GET /api/auth/providers`; if empty, show nothing about accounts.
- Otherwise, a quiet "Sign in" in the header with one button per provider (a link to `authStart`, with `returnTo`
  the current path). Signed in (`GET /api/me` → 200): avatar and name, with My rooms and Sign out.
- My rooms: the list from `GET /api/me/rooms`; opening one calls `POST myKey` and stores the key as a join reply.
- `?signin=failed` on return: a short "Sign-in didn't work. Try again." message.
- With `email`: an email and password form, with "Forgot password?" and "Create an account" both asking for the emailed
  link. `/account/password?token=` is the page behind it (name for a new account, password with a show toggle); it takes the
  token out of the address bar on load.
- With `passkeys` (and a browser that supports WebAuthn): "Sign in with a passkey"; signed in, a Sign-in section lists
  passkeys with Add and Remove, and "Set a password" / "Change password" emails the link to the account's address.
- The join screen never requires sign-in.
