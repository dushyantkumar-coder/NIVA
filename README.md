# NIVA — complete Supabase-backed application

NIVA is a privacy-first customer/vendor workspace. It provides temporary transaction identities, permission-based sharing, scoped real-time chat and a one-time handover PIN workflow.

## 1. Requirements

- Node.js LTS (18+ recommended)
- A Supabase account and project
- VS Code

## 2. Create and configure Supabase

1. Open https://supabase.com/dashboard and create a new project.
2. Wait until the database is ready.
3. Go to **Project Settings → API**.
4. Copy **Project URL** and the **anon/public key**.
5. In this project folder, duplicate `.env.example` and rename the copy to `.env`.
6. Paste the URL and anon key into `.env`:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

Never use the `service_role` key in frontend code. The anon key is designed for browser use with RLS enabled.

7. In Supabase, open **SQL Editor → New query**.
8. Open `supabase/schema.sql` in VS Code, copy all its contents, paste into SQL Editor and click **Run**.
9. In Supabase → Authentication → Providers → Email, decide whether to require email confirmation. For a classroom demo, you can temporarily turn confirmation off, or confirm each test account from the email inbox.

## 3. Install and run on Mac

Open this folder in VS Code. Choose Terminal → New Terminal, then run:

```bash
npm install
npm run dev
```

Open the URL Vite prints, usually `http://localhost:5173`.

If you change `.env`, stop Vite with `Control + C` and run `npm run dev` again.

## 4. Test the complete two-person flow

Use two separate browser profiles (e.g. Chrome normal + Chrome Incognito) and two email addresses you control.

1. In browser A, sign up as **Customer**.
2. In browser B, sign up as **Vendor**.
3. Sign in as Customer. Create a temporary identity (choose expiry).
4. Enter the exact email used by the Vendor account. Select which fields the vendor may see and grant access.
5. Customer can copy the share link/QR for the demo. Vendor's workspace lists the identity after refresh.
6. Select that identity in both accounts. Send messages from either side; realtime updates should appear.
7. Customer creates a one-time handover PIN. Share it with the vendor through the demo scenario.
8. Vendor enters the PIN and verifies the handover. The PIN is single-use and expires after 15 minutes.
9. Customer can revoke the identity; vendor access and chat are then blocked by database policies.

## 5. Languages

Use the language selector to switch between:
- English
- Hindi
- Hinglish

The interface language is stored in the current browser.

## 6. Build and deploy

```bash
npm run build
```

Deploy the generated `dist/` directory to Vercel or Netlify. Add the same two `VITE_SUPABASE_*` environment variables in the hosting provider. Add your deployed domain to Supabase Authentication → URL Configuration → Site URL and Redirect URLs.

Use HTTPS in production.

## 7. Security and product limitations

- This is a functional MVP, not a certified privacy or identity service.
- The temporary identity is a pseudonymous transaction profile, not a legal identity verification.
- A vendor who has already seen or copied information can retain it outside NIVA. Revocation blocks future access through NIVA; it cannot erase screenshots, notes or external copies.
- The QR currently encodes a NIVA deep link containing an identity UUID. The UUID is not a secret credential; database RLS still requires the signed-in vendor to have an active share.
- Real phone-number masking for ordinary calls/SMS requires a telecom/number-masking provider and compliance checks. NIVA does not currently mask phone numbers outside the app.
- Chat is authenticated and scoped by RLS, but messages are not end-to-end encrypted. Do not use it for passwords, banking OTPs, UPI PINs or highly sensitive data.
- Handover PINs are hashed in the database and single-use, but the UI only shows the PIN to the customer; share it through your chosen safe channel.
- Profiles are created by a Supabase auth trigger. The app looks up vendor accounts by exact email; Supabase profile RLS deliberately exposes only a user's own profile. Therefore, the sample email lookup needs the secure RPC below to work across profiles.

## 8. Vendor lookup privacy

The `find_vendor_by_email` RPC is included in `supabase/schema.sql` and is called by the app. It returns only the matching vendor UUID for an exact email; it does not expose the profiles table to customers. Vendor identity details are returned by `get_vendor_shared_identities`, which filters each field according to the customer's saved permission choices. Vendors do not receive direct SELECT access to the underlying identity table.

## 9. Suggested 10-minute class demo

- 0:00–1:00 — Explain the problem: unnecessary exposure of personal phone numbers and personal details during small transactions.
- 1:00–2:00 — Introduce NIVA: pseudonymous identity and user-controlled permissions.
- 2:00–3:30 — Customer creates a temporary identity and chooses expiry.
- 3:30–5:00 — Vendor account receives explicit access; demonstrate field permissions.
- 5:00–7:00 — Demonstrate real-time chat in two browser profiles.
- 7:00–8:00 — Generate and verify one-time handover PIN.
- 8:00–9:00 — Revoke access and explain what revocation does/doesn't do.
- 9:00–10:00 — Future scope: telecom number masking, verified business onboarding, E2E encryption and audit controls.

Presentation line:
"Privacy should not be the price women pay to access everyday services. NIVA makes information sharing intentional, limited and revocable."

## 10. Troubleshooting

- `npm: command not found`: install Node.js LTS from https://nodejs.org and reopen Terminal.
- App shows Supabase setup screen: ensure `.env` is in the same folder as `package.json`, variable names match exactly, and restart Vite.
- Signup says user already exists: use sign in or another email.
- Vendor not found: create vendor account first and apply the vendor lookup RPC above.
- Chat not live: check `messages` is added to Supabase Realtime publication and both accounts have access to the same identity.
- RLS error: rerun `supabase/schema.sql`; do not disable RLS.
