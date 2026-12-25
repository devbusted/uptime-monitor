# Uptime Monitor SaaS

A complete, production-ready uptime / API monitoring SaaS with Stripe subscriptions. Users sign up, add website URLs to monitor, and the system checks them continuously. You charge monthly subscriptions via Stripe.

## Tiers (5 plans)

| Tier | Price | Monitors | Check interval | SMS | API | Features |
|------|-------|----------|----------------|-----|-----|----------|
| Free | $0 | 3 | 5 min | No | No | Email alerts |
| Starter | $9/mo | 10 | 3 min | No | No | Email alerts, status pages |
| Pro | $29/mo | 50 | 1 min | Yes | No | Email + SMS alerts, status pages, SSL monitoring |
| Business | $99/mo | 200 | 30 sec | Yes | Yes | All Pro + API access, priority support |
| Enterprise | $299/mo | Unlimited | 15 sec | Yes | Yes | Everything + voice alerts, SLA, phone support |

## What this solves

Website owners lose money when sites/APIs go down without notice. This SaaS monitors URLs on a schedule, tracks uptime %, response time, and sends email/SMS downtime alerts. You charge recurring subscriptions via Stripe.

## Quick start

### 1. Install

```powershell
cd C:\Users\Stink\saas-monitor
npm install
```

### 2. Set up Stripe

Create a Stripe account at https://dashboard.stripe.com:

1. **API keys** → Developers → API keys → copy `STRIPE_SECRET_KEY` (`sk_test_...` for testing, `sk_live_...` for real)
2. **Products & Prices** → create one recurring price per paid tier:
   - Starter $9.00/mo → `STRIPE_PRICE_STARTER`
   - Pro $29.00/mo → `STRIPE_PRICE_PRO`
   - Business $99.00/mo → `STRIPE_PRICE_BUSINESS`
   - Enterprise $299.00/mo → `STRIPE_PRICE_ENTERPRISE`
3. **Webhook** → Developers → Webhooks → Add endpoint:
   - URL: `https://your-domain.com/api/stripe/webhook`
   - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`
   - Copy signing secret → `STRIPE_WEBHOOK_SECRET` (`whsec_...`)

### 3. Email + SMS alerts

- **SendGrid** (email): `SENDGRID_API_KEY` + `SENDGRID_FROM`
- **Twilio** (SMS, Pro+ tiers): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`

### 4. Configure environment

See `start.bat` for the full list. Set real values before deploying.

### 5. Run

```powershell
node server.js
```

Open http://localhost:3000 — register, add a monitor, and watch it get checked automatically.

## How you make money

1. Users register free (3 monitors).
2. They upgrade via Stripe Checkout to Starter/Pro/Business/Enterprise.
3. Stripe handles billing; webhooks activate their paid tier automatically.
4. Stripe deposits recurring revenue to you minus ~2.9% + 30¢ per charge.

## Project structure

- `server.js` — Express API, auth, Stripe checkout/portal/webhooks, monitoring engine
- `db.js` — zero-dependency JSON file database (no native compilation)
- `public/index.html` — dashboard, auth, pricing, profile pages
- `test.js` — run `node test.js` to verify all endpoints
- `db.json` — auto-created data file (users, monitors, subscriptions, results)
- `start.bat` — Windows startup script with env var placeholders
- `README.md` — this file
- `DEPLOY.md` — production deployment guide

## Files to edit for Stripe

Only environment variables: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_STARTER/PRO/BUSINESS/ENTERPRISE`, `STRIPE_WEBHOOK_SECRET`. No code changes needed.
