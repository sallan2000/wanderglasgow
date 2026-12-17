# Enable one-off walk emails

Direct email is optional. These steps run in your own service accounts, outside Replit. The website stays a static build; only email dispatch uses a Supabase Edge Function. No visitor accounts or mailing list are needed.

## 1. Configure Resend

- Create/use your own [Resend](https://resend.com) account and verify a sending domain with the DNS records Resend supplies. Use an address on that domain, for example `Wander Glasgow <walks@your-domain.example>`.
- Create a **sending-only**, domain-restricted API key. Put it only in **Supabase → Edge Functions → Secrets**, named `RESEND_API_KEY`. Never put this private key in chat, a source file, a Vite variable, or a Replit connector.
- Review Resend's sending limits, terms, and [privacy policy](https://resend.com/legal/privacy-policy). Its testing domain does not support arbitrary visitor recipients; use your verified domain.

## 2. Configure Cloudflare Turnstile

- Create a [Turnstile widget](https://developers.cloudflare.com/turnstile/get-started/) in your own Cloudflare account. Authorise each exact website hostname on which visitors may send email, including your independent production host.
- Put the private widget secret in Supabase Function Secrets as `TURNSTILE_SECRET_KEY`.
- The widget's **public site key** goes into your standard website build configuration as `VITE_TURNSTILE_SITE_KEY`. It is public by design; never substitute the private secret.
- For independent local testing you may authorise `localhost`; add `http://localhost:5173` to the origin allow-list below. Real production should use HTTPS. Do not use Cloudflare's always-pass test keys in production. Blocked scripts/privacy extensions can prevent verification; the visitor gets a retry, not an unprotected send.

## 3. Install the private rate limiter

First install the original website Supabase setup and published catalogue. In the same project's SQL Editor run the entire `public/email-delivery-upgrade.sql` (or `supabase/email-delivery.sql`) **before** deploying the updated Edge Function in step 5; the new function fails closed if the new attempt limiter is missing. The old function retains its old request ordering until redeployed. The build exports the downloadable SQL. It is re-runnable and does not change attraction/walk/admin records or reset current rate counters.

Only `service_role` can claim capacity. After Turnstile verification, a separate global limit of 300 lookup attempts per hour bounds catalogue work, including requests for unavailable walks and rejected sends. Once the published walk is resolved, an atomic claim permits up to three sends per recipient and 100 globally per hour; an unavailable walk or recipient-limit denial does not consume global send capacity. Provider failures and retries still consume send capacity. Denials do not extend the fixed windows. Change the limits in SQL only after reviewing provider budget and abuse risk. The attempt limit is also global and can be exhausted by invalid requests; it intentionally trades availability for bounded database work.

Recipient rate keys are HMAC digests, not plaintext addresses. Counts expire logically after one hour; recipient rows older than two hours are deleted during the next send-quota claim. When no further send claims arrive, old digests can remain until cleanup, but no raw address, location, content or token is ever written. If your policy requires physical cleanup on a fixed schedule, schedule a database-owner job to delete rows older than two hours.

## 4. Set function secrets in Supabase

Use **Supabase → Edge Functions → Secrets** (not website build variables) for:

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | Your private Resend sending-only key |
| `WALK_EMAIL_FROM` | Verified sender address, optionally with a display name |
| `TURNSTILE_SECRET_KEY` | Your private widget secret |
| `WALK_EMAIL_HASH_SECRET` | A cryptographically random secret of at least 32 characters, generated privately |
| `WALK_EMAIL_ALLOWED_ORIGINS` | Comma-separated exact origins, e.g. `https://your-domain.example,https://another-approved-host.example` — no trailing slash or path |

Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` automatically to its functions. The service-role key is never requested by the website or shipped in its bundle. Do not change or expose it.

## 5. Deploy the function

With the [Supabase CLI](https://supabase.com/docs/guides/functions/deploy) installed on your own machine, run from `artifacts/glasgow-walks`:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REFERENCE
supabase functions deploy send-walk-email --no-verify-jwt
```

The supplied `supabase/config.toml` disables the JWT gate for **this function only** because visitors are anonymous and a publishable key is not a user JWT. Do not disable auth on your other functions. This function independently requires an exact allowed origin, a server-verified Turnstile token whose action/hostname match the request, a private atomic limiter claim and bounded typed inputs. CORS alone is not an abuse/security boundary.

The CLI uploads the supplied `supabase/functions/send-walk-email` directory. Deployment does not apply the limiter SQL or configure secrets for you. No hosted Replit API server is used.

## 6. Rebuild and verify

Keep the existing public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, add `VITE_TURNSTILE_SITE_KEY`, then rebuild and upload the static website.

1. Open a published curated walk, click **Email this walk**, enter your own address and confirm. Complete the security check and send.
2. Confirm the interface says the email service accepted the request, then check your own inbox/spam folder.
3. Calculate a planner route and send it to yourself. Verify its order, measured totals and explicitly consented starting coordinates.
4. Disable/decline consent and verify sending does not start. Try an incorrect address and verify correction is possible.

These are live owner checks; the automated suites use fixtures and cannot establish your domain's inbox delivery. Do not send test messages to other people.

## Email contents and privacy

- The server reads only published records, including canonical names, stories and coordinates. A removed/unpublished walk or attraction is rejected; client-supplied prose, URLs, arbitrary subjects, attachments, CC and BCC are not accepted.
- Planner requests send only origin, ordered attraction IDs and bounded numeric totals, not route geometry or excluded nearby places. The email is an itinerary, not a retrievable exact route or turn-by-turn map.
- Curated requests send a walk ID only; emails use current published editorial stops, not the visitor's optional GPS connector.
- Emails have a readable HTML version and a plain-text version. Only generated OpenStreetMap location links appear. All record text is HTML-escaped.
- Do not add request/body/provider logging, analytics with addresses or coordinates, or database itinerary storage. Hosting/network providers still process requests, Cloudflare processes security verification, and Resend receives recipient and email content. Review their actual terms and retention; the app cannot promise the provider deletes a message immediately.

## Delivery and retry behavior

Acceptance by Resend is not proof of delivery; spam filtering, bounces, domain configuration and provider limits still apply. Provider errors are redacted in visitor responses, and no raw upstream error is logged. Check your own provider dashboard privately for configuration/delivery details.

The browser waits at most 45 seconds; the function independently budgets 28 seconds for preparation and up to 12 seconds for the provider, starting when the server receives the request. These are independent clocks: network transit, server scheduling and whether the hosting platform reports disconnects mean the browser may time out before the function stops. Aborting a fetch or disconnecting cannot undo a request already received by the database or provider, and a timeout does not establish whether an email was accepted. A quota claim can commit just before a timeout or disconnect, consuming capacity even if no send begins; retries also consume capacity. The limits and provider idempotency reference do not guarantee cancellation or prevent every duplicate.

Retries in the same mounted form for the same address and itinerary reuse an idempotency reference; Resend retains keys for 24 hours. Complete a fresh security check for each attempt. Closing and reopening the form retains the reference while the component remains mounted; reloading, changing the recipient or route, unmounting the form, or a successful send can start a new reference. After 24 hours the same reference no longer guarantees deduplication. If a send is uncertain, check your inbox and spam before retrying or starting another; a new reference can cause a duplicate. If Resend reports a request is still in progress, wait and retry with the same reference. If published content changes between attempts, Resend may reject the reused reference: the earlier email may already have been sent, so check your inbox and understand that a new send can duplicate it. Unknown conflicts do not confirm delivery.

Never automatically retry a send in the background, bypass a failed security check, or silently substitute the original seed catalogue when server storage is unavailable.

## Isolated checks

```sh
npm run test:email
npm run test:email:browser
```

The first suite uses the actual Web-API handler, fake HTTP providers and an isolated PostgreSQL database. The browser suite blocks external requests and renders the actual visitor components. No real email, private keys or owner-database mutation is required. Chromium setup is described in the main README.