# CLAUDE.md — rn-warehouse-template

Guidance for Claude Code (and other contributors) working in this repository.

To set the app up from scratch (an agent doing it for an operator), follow the README's [Install with an AI agent](README.md#install-with-an-ai-agent).

## What this app is for

One mobile app that a cold-storage **owner**, their **staff** and their **clients** all use
for orders, tracking, goods receipts (GRN), dispatch, invoices and stock.

- It is meant to be launched by a **cold-storage association** for its members.
- Every member **self-hosts the backend on premise**
  ([supabase-warehouse-template](https://github.com/gurucold/supabase-warehouse-template));
  some owners run **several facilities**, each with its own backend.
- **Login is central; data is not.** A central service only proves who the user is. There is
  **no central data store**: business data stays in each facility's backend.
- After signing in, a user sees the **association's list of facilities**, adds facilities to
  **their own list** in the app, and sees a facility's data **only after that facility
  authorizes them**. The facility decides the role and customers, and can **revoke** access
  at any time without involving the central service.
- Intended flow: **central sign-in → choose a facility → data is fetched from that
  facility's backend.**

The target design, open questions and the research behind it are in
[docs/CENTRAL_LOGIN.md](docs/CENTRAL_LOGIN.md). Read it before changing sign-in, server
selection or session handling.

## Central login in the app (built 2026-10-12, off by default)

On only in a build that sets `EXPO_PUBLIC_CENTRAL_ORIGIN` (`isCentralLoginConfigured()` in
`src/config/envConfig.ts`). Then: central sign-in (`app/central-login.tsx`,
`src/config/centralSession.ts`, its own `secure_central_*` keys and plain `fetch`, never
`gatedFetch`), My facilities (`app/facilities.tsx`, `src/config/centralFacilities.ts`), and
opening a facility (`src/config/openFacility.ts`: discover, the shared switch sequence in
`src/store/operatorSwitch.ts`, a facility token, `central-exchange`). Transient central state
that screens and the route guard share is in `src/config/centralState.ts`, outside React,
because a server change rebuilds the navigation tree. With central login off every screen and
route decision must stay exactly as described below; keep both paths tested.
The catalogue (`app/facility-catalogue.tsx`, `src/config/catalogueView.ts`) reads central 0.8.0 and older catalogues: Online/Offline/No app server yet tags, and an entry with `origin: null` is never added or opened.

## How it works without central login

- The user enters one facility's HTTPS origin (`app/operator-server.tsx`,
  `src/config/operatorServer.ts`); the app validates its public discovery document.
- Sign-in is an SMS code sent by that facility's own backend (`app/login.tsx`, `app/otp.tsx`,
  `src/config/supabaseConfig.ts`); sessions are the backend's custom JWT + refresh token.
- Every request goes through `gatedFetch` in `src/config/supabaseConfig.ts` (identity gate,
  server-switch and session-generation checks, rotated-key detection). Keep new network code
  on that path.
- Roles: `admin`, `supervisor`, `staff`, `customer`. Who is offered which screen is one table
  in `src/config/roles.ts`; `src/navigation/routeAccess.ts` sends a signed-out or wrong-role
  visitor away from a route. `src/hooks/useRoleBasedAccess.ts` reads the table for a screen and
  `src/config/permissions.ts` holds create/read/update/delete per role. The server decides
  again on every request. Staff have full order access (2026-10-09 decision).

## Warehouse network fallback (WS-L, owner decision 2026-10-26, amends D24)

When the public address of the facility's server fails, the app retries over the server's address on the
warehouse network (`urls.lan` of the authenticated `get-config`: `http://<private IPv4>:<port>`, plain http, a
fallback only; the phone goes back to the public address when it works again). The facility's public origin
stays its identity (client URL, token store key, caches); only the host of a request changes, and only inside
the request path (`src/config/lanTransport.ts`, which also holds the switching rule). Rules for new code:

- Send facility requests through `gatedFetch` (or `transportFetch` for a request that must not carry a session).
  A bare `fetch` to a facility address, a native download, a `createSignedUrl` or any cleartext URL needs a look
  at `lanTransport.ts`; `src/config/__tests__/lanCallSites.test.ts` fails until the new place is listed.
- A link the server or client builds from the facility's address and the app then opens itself goes through
  `viaCurrentPath(url)` (since WH-133 it returns the link unchanged: a native loader cannot sign).
- A 401 with the gateway's key-rejection body ends the session over the public path only; over the LAN path it is
  a failure of that path (`gatewayRejection.ts`). A write is never sent again after a path change.
- The only cleartext URL the app builds comes from `src/config/lanAddress.ts` (RFC 1918 IPv4 and a port). Android
  allows cleartext in its network security config because it cannot name a range, so that validation is the limit.
- The LAN path is used only on Wi-Fi or Ethernet with the LAN address inside the phone's own subnet
  (`lanUsableHere`), and every NetInfo event reaches `noteNetworkState`: a change of network puts the phone back on
  the public path, so the identity check runs again before a credential goes to the LAN address. The phone leaves
  the LAN path on any answer that is not the server's own, whether or not the public path works.
- A slow write never starts a path check, and neither does a failed probe while a photo is going out. The public
  `hello` counts a 200, a 429 and any answer with the gateway's header as "reachable" (`publicAnswered`).
- A typed LAN address changes only the host part of the address the server sends, and exists only while the server
  sends one. A photo link is shown through `useViaCurrentPath` (or `viaCurrentPath(toCanonicalUrl(url))`).
- Signing (WH-133): every request on the LAN path except `hello`, `get-public-config`, `GET /rest/v1/` and break-glass
  sign-in is signed with the session's warehouse network key (`lanSigner.ts`, `lanKey.ts`, `prepareLanRequest` in
  `lanTransport.ts`), every answer is checked before use, and the identity check is a challenge. The key lives only in
  secure storage, is removed with the session, and is never logged, sent to Sentry or kept in the cached configuration.
  A body the app cannot hash (FormData, Blob) is not sent over the LAN path; send uploads as an ArrayBuffer.

When building toward central login, reuse the existing pieces rather than replacing them:
server switching and its cleanup (`beginOperatorSwitch`, `sessionLifecycle.ts`,
`operatorResumeGate`), the enrollment-review flow (`app/enrollment-review.tsx`) for
facility access requests, and forced sign-out (`forceLogoutOnInvalidToken`).

## Working rules

- Checks before a pull request: `npm test`, `npm run typecheck`, `npm run typecheck:tests`
  (the test files are outside `typecheck`), `npm run lint` (no new warnings in changed files;
  CI fails above a fixed warning count, `--max-warnings` in `ci.yml` and `release.yml`, which is
  lowered as warnings are fixed) and `npm run test:setup`. CI runs the same plus expo-doctor
  and an audit of the Android export and the debug build.
- New and changed code follows [docs/CODE_GUIDE.md](docs/CODE_GUIDE.md); its review checklist is at
  the end of the guide.
- Add or update tests with every behavior change (Jest; see `src/**/__tests__`).
- Never commit secrets, signing keys, `.env` or generated `android/`/`ios/` folders.
- Use fictional names and phone numbers in tests, fixtures and screenshots.
- UI follows [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md), the app's **only** UI style guide, as it
  stands on `main`, with its SAP Fiori-style components and theme (`src/components/fiori`, `src/theme`).
  Do not use older copies of it, Material Design 3 or Guru Cold Storage brand guidelines, or design
  skills built on them. Support both theme axes: the default brand and the sample brand (`brand-packs/sample-teal`), each in light and dark
  mode. Tables are TanStack tables drawn by `src/components/table/DataTable.tsx` (guide §13.7).
- App changes that need a backend change list the matching backend migration in
  `CHANGELOG.md`; merge and deploy the backend first.
- Security-relevant findings go to a private GitHub security advisory, not a public issue.
