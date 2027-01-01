# CrownPlay Mobile — Friends & Chat (PWA v1.0.0)

Friends list + 1:1 chat only. No games, no emulator, no store. Same Google
account as CrownPlay on PC: same friends, same message threads, same online
dot (Public / Friends only / Appear offline).

Installable PWA: Android Chrome "Install app", iPhone Safari Share → Add to
Home Screen. A true APK (TWA wrapper) can come later once this is hosted —
it needs the hosted URL + signing key + assetlinks. iOS has no APK route;
PWA is the iOS app.

## Go-live steps (James / parent, in order)

1. Deploy the updated server zip (`crownplay-store-server-1.0.9.zip`):
   extract, `npx wrangler deploy`. Adds mobile CORS + same-account matching
   (Google sub differs per client; server now matches profiles by verified
   email, so phone/extension/PC all land on one friends list).
2. Google Cloud → project crownplay → OAuth client "CrownPlay Chrome
   Extension" (the Web client the PWA reuses) → Authorized JavaScript
   origins, add:
   - `https://daddymonarch.com`
   - `https://www.daddymonarch.com`
   - `http://localhost:8080` (only to test locally)
   Save. Propagation 5 min to a few hours. No secret involved.
3. Host this folder at `https://daddymonarch.com/crownplay-mobile/`
   (the URL the CrownPlay 1.0.9 Settings → Phone app QR points to).
4. Phone test: open the URL, sign in with Google, check friends + dot,
   send a DM, install to home screen, reopen from icon.

Local test before hosting: `python3 -m http.server 8080` in this folder,
open `http://localhost:8080` (needs step 1 + the localhost origin in step 2).

## Honest limits v1

- Google ID token lasts ~1 hour; after that sign in again (auto-select may
  make it one tap). No refresh token without a backend session — later.
- No push notifications. Polling while open (chat 5s, friends 20s,
  heartbeat 45s); unread badge on the installed icon where supported.
  Web Push needs VAPID keys + server subscription storage — later.
- 1:1 DM only (accepted friends, same server rules as PC), E2E encrypted
  when the friend has a device key; plain fallback is labeled "not encrypted".
  Static device keys, no forward secrecy yet. No group/voice.
- Add friends by username search, friend code, or invite link;
  accept/decline requests; presence setting.
  Block/report stay on PC for now.
- EN/ES toggle. Messages are never cached by the service worker (shell only).
