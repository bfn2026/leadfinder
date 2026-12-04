# LeadFinder

Business funding lead generation for Business Funding Now: find real small businesses, score how likely they are to need funding, draft compliant outreach, and track every prospect until they're funded.

- **Frontend:** React 19 + TypeScript + Vite, Tailwind CSS, TanStack Query, Recharts. Served at `/leadfinder`.
- **Backend:** Supabase (Postgres with row-level security, Auth, Edge Functions).
- **Data sources:** Google Places API (New) for discovery; US Census API only to split state-wide searches into cities.
- **AI:** Claude (Anthropic API) for the bounded score adjustment and outreach drafts.

Nothing in LeadFinder invents a business or a contact detail. Every lead has a source record, and every profile field is labeled *Verified*, *Estimate*, *AI assessment* or *Entered by team*.

## How it works

| Area | Where |
| --- | --- |
| Database schema, RLS, audit log, rate limits, dashboard stats | `supabase/migrations/20261204000000_leadfinder_core.sql` |
| Search (Google Places, dedup, save, rules score) | `supabase/functions/leadfinder-search` |
| AI scoring (rules score + Claude adjustment of at most ±15) | `supabase/functions/leadfinder-score` |
| Outreach: draft → human approval → send (email via Resend, SMS via Twilio) | `supabase/functions/leadfinder-outreach` |
| Public unsubscribe page and Twilio STOP webhook | `supabase/functions/leadfinder-unsubscribe` |
| Team invites and roles | `supabase/functions/leadfinder-team` |
| Scoring rules, industry catalog, query parser, compliance helpers | `supabase/functions/_shared/` (also imported by the frontend) |

**Roles.** `admin` (everything, including team and audit log), `manager` (search, edit, approve, send), `viewer` (read only). Access is enforced by Postgres row-level security and re-checked in every edge function.

**Score bands.** 80–100 Hot, 60–79 Warm, 40–59 Potential, 0–39 Low Priority. The rules score uses industry funding fit, business activity, time in business, reachability, data reliability and recorded funding signals. Each factor is shown on the lead profile.

**Compliance guardrails** (not legal advice; have counsel review your templates):
- Nothing is sent until a manager approves the exact text.
- Every email gets your company name, physical address and a signed one-click unsubscribe link (`List-Unsubscribe` headers included).
- Opt-outs go to a suppression list checked before every send. Only admins can remove an entry.
- SMS is sent only to numbers with a recorded consent, only 8 AM to 8 PM in the lead's time zone, and the message must include opt-out wording. STOP replies are captured automatically.
- LinkedIn messages are drafted for you to copy; LinkedIn is never automated.

## Setup

### 1. Create a Supabase project

Create a new project at [supabase.com](https://supabase.com). Then, with the [Supabase CLI](https://supabase.com/docs/guides/cli):

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push                 # applies supabase/migrations
supabase functions deploy        # deploys all leadfinder-* functions (config in supabase/config.toml)
```

### 2. Add secrets (Supabase → Edge Functions → Secrets, or `supabase secrets set`)

| Secret | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_PLACES_API_KEY` | Yes | Lead discovery. Enable **Places API (New)** in Google Cloud and turn on billing. Restrict the key to that API. |
| `ANTHROPIC_API_KEY` | Yes | AI scoring and outreach drafts. |
| `UNSUBSCRIBE_SIGNING_SECRET` | Yes | Signs unsubscribe links. Generate with `openssl rand -base64 32`. Never change it after emails go out. |
| `LEADFINDER_SENDER_ADDRESS` | Yes, to send email | Physical mailing address printed in every email footer. |
| `LEADFINDER_APP_URL` | Recommended | e.g. `https://leadfinder.businessfundingnow.com`, used in invite emails. |
| `LEADFINDER_ALLOWED_ORIGINS` | Recommended | Comma-separated origins allowed to call the functions (your app URL). |
| `RESEND_API_KEY`, `LEADFINDER_SENDER_EMAIL` | To send email | `LEADFINDER_SENDER_EMAIL` like `Jeremiah at Business Funding Now <hello@mail.businessfundingnow.com>` on a domain verified in Resend. |
| `LEADFINDER_REPLY_TO` | Optional | Reply-to address. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID` | To send SMS | Needs A2P 10DLC registration. Point the Messaging Service's inbound webhook to `https://YOUR_PROJECT.supabase.co/functions/v1/leadfinder-unsubscribe/sms`. |
| `LEADFINDER_COMPANY_NAME`, `LEADFINDER_SENDER_NAME`, `LEADFINDER_BOOKING_URL`, `LEADFINDER_QUIZ_URL` | Optional | Used in drafts and footers. |
| `LEADFINDER_AI_MODEL` | Optional | Defaults to `claude-opus-5-5`. |
| `CENSUS_API_KEY` | Optional | Raises Census API limits for state-wide searches. |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to edge functions automatically.

### 3. Create the first admin

Sign up the first user in Supabase → Authentication → Users ("Add user", with a password), then run in the SQL editor:

```sql
insert into lf_team_members (user_id, email, role)
select id, email, 'admin' from auth.users where email = 'you@businessfundingnow.com';
```

Invite everyone else from **Settings** inside the app. In Supabase → Authentication → URL Configuration, set the Site URL to your app URL and add `https://YOUR_APP/reset-password` to the redirect URLs.

### 4. Run or deploy the frontend

```bash
cp .env.example .env.local      # fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (public values)
npm install
npm run dev                     # http://localhost:5173/leadfinder
npm run build                   # static files in dist/
```

Deploy `dist/` to any static host (Vercel, Netlify, Cloudflare Pages) with a single-page-app fallback to `index.html`, and point a subdomain such as `leadfinder.businessfundingnow.com` at it. The app is `noindex`.

## Tests

```bash
npm test                        # frontend unit tests (CSV export, formula-injection guard)
npm run typecheck
npm run test:functions          # Deno tests: normalization, query parser, scoring, unsubscribe tokens, quiet hours, Places mapping
npm run check:functions         # Deno type check of every edge function
PGHOST=... PGPORT=... PGUSER=postgres scripts/test-db.sh   # migration + RLS smoke test on an empty Postgres
```

## Costs to expect

- **Google Places:** Text Search with phone/website/rating fields is billed per request (20 results per request). A 500-lead state search uses roughly 25–60 requests. Check current pricing in the Google Maps Platform console.
- **Claude:** one short call per lead scored and per draft.
- **Census API:** free.

## Roadmap (designed for, not built yet)

Florida Sunbiz and other state registry data (years in business, officers), FMCSA carrier data for trucking, website crawling for public emails and socials, email enrichment and verification (Hunter/Apollo, ZeroBounce), SBA/PPP loan signals, UCC filings, GoHighLevel sync, automated follow-up sequences, bounce/complaint webhooks, funding prequalification and application tracking. New providers plug in as adapters that write `lf_lead_sources` and `lf_lead_facts`.
