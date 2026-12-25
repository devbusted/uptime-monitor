# DEPLOY.md — Go live & get paid

This guide takes your Uptime Monitor SaaS from localhost to a public URL where real users can sign up and pay you via Stripe, with email + SMS downtime alerts.

## What's included
- `/` — public landing page (marketing, pricing, FAQ)
- `/app` — dashboard (login, monitors, profile, Stripe portal)
- `/api/*` — backend API (auth, monitors, Stripe checkout/webhooks/portal)
- `Dockerfile` — container for any host
- `render.yaml` — Render one-click deploy config
- `.env.example` — all environment variables you need to set

## What you need
- A Stripe account (https://dashboard.stripe.com)
- A SendGrid account (email alerts) — https://sendgrid.com
- A Twilio account (SMS alerts) — https://twilio.com
- A host: **Render** (recommended, one-click), Railway, Fly.io, or any VPS

## 1. Stripe setup
1. API keys → Developers → API keys → copy `STRIPE_SECRET_KEY` (`sk_test_...` for testing, `sk_live_...` for real)
2. Products → Prices (create one recurring price per tier):
   - "Starter" $9.00/month → `STRIPE_PRICE_STARTER`
   - "Pro" $29.00/month → `STRIPE_PRICE_PRO`
   - "Business" $99.00/month → `STRIPE_PRICE_BUSINESS`
   - "Enterprise" $299.00/month → `STRIPE_PRICE_ENTERPRISE`
3. Developers → Webhooks → Add endpoint:
   - Endpoint URL: `https://your-domain.com/api/stripe/webhook`
   - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`
   - Copy signing secret → `STRIPE_WEBHOOK_SECRET` (`whsec_...`)

## 2. Email + SMS alerts
- **SendGrid** (email): `SENDGRID_API_KEY` + `SENDGRID_FROM=alerts@yourdomain.com`
- **Twilio** (SMS, Pro+ tiers): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`

## 3. Deploy (choose one)

### Option A: Render (one-click, recommended)
1. Push this folder to a GitHub repo
2. Go to https://render.com → New → Web Service → connect your repo
3. Render auto-detects `render.yaml` — click "Create Web Service"
4. Add the remaining env vars in Render dashboard (those marked `sync: false`):
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`, `SENDGRID_API_KEY`, `SENDGRID_FROM`, `TWILIO_*`, `APP_URL`
5. Deploy. Your site is live at `https://your-service.onrender.com`

### Option B: Railway
```bash
# install railway CLI: npm i -g @railway/cli
cd C:\Users\Stink\saas-monitor
railway login
railway init
railway up
railway domain   # gives you a public URL
railway variables set STRIPE_SECRET_KEY=...  # set all vars from .env.example
```

### Option C: Docker (any VPS)
```bash
docker build -t uptime-monitor .
docker run -d -p 3000:3000 --env-file .env uptime-monitor
# put behind nginx + certbot for HTTPS (Stripe webhooks require HTTPS)
```

### Option D: VPS (any Linux box)
```bash
git clone <your-repo>
cd saas-monitor
npm install
cp .env.example .env   # fill in real values
nohup node server.js > app.log 2>&1 &
# put behind nginx + certbot for HTTPS
```

## 4. Configure environment (.env)
Copy `.env.example` to `.env` and fill in real values:

```
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_STARTER=price_...
STRIPE_PRICE_PRO=price_...
STRIPE_PRICE_BUSINESS=price_...
STRIPE_PRICE_ENTERPRISE=price_...
SENDGRID_API_KEY=SG.....
SENDGRID_FROM=alerts@yourdomain.com
TWILIO_ACCOUNT_SID=AC....
TWILIO_AUTH_TOKEN=.....
TWILIO_FROM=+15551234567
SESSION_SECRET=long-random-string-change-me
APP_URL=https://your-domain.com   # must be HTTPS for Stripe webhooks
PORT=3000
```

## 5. Test the money flow
1. Visit your public URL → landing page → "Start monitoring free" → `/app`
2. Register, add a monitor
3. Go to Pricing → choose Starter/Pro/Business/Enterprise → Stripe Checkout (test card `4242 4242 4242 4242`)
4. Stripe webhook fires → your tier flips to paid
5. Add your phone on Profile → SMS alerts active (Pro+)
6. Click "Manage subscription" → Stripe Customer Portal to change/cancel

## 6. You collect revenue
Stripe deposits subscription payments (minus ~2.9% + 30¢ per transaction) to your bank on a rolling basis. You own the customer relationship; this code is yours.

## Need me to deploy for you?
I have no MCP servers or API credentials connected, so I can't click-through deploy on your behalf. If you share your **Render API key** or **Railway API key**, I can call their deployment APIs directly and get your SaaS live. Otherwise, the files above let you deploy in ~5 minutes.
