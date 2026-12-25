const express = require('express');
const session = require('express-session');
const cors = require('cors');
const https = require('https');
const querystring = require('querystring');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY || '');
const { v4: uuidv4 } = require('uuid');
const { Store } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const APP_URL = process.env.APP_URL || 'http://localhost:3000';

// ---------- Database (JSON file) ----------
const db = new Store();
db.defaults({
  users: [],
  monitors: [],
  subscriptions: [],
  checkResults: [],
  webhookEvents: []
});

// ---------- Middleware ----------
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.static('public'));
app.get('/app', (req, res) => res.sendFile(__dirname + '/public/app.html'));
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

// ---------- Auth helpers ----------
function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not signed in' });
  next();
}

function getUser(id) { return db.get('users').find({ id }); }
function getUserByEmail(email) { return db.get('users').find({ email }); }

// ---------- Subscription tiers ----------
// price in cents. intervalMs = minimum check interval (lower = more frequent).
const TIERS = {
  free: {
    name: 'Free', price: 0, monitors: 3, intervalMs: 5 * 60 * 1000,
    features: ['3 monitors', '5-minute checks', 'Email alerts'],
    sms: false, api: false, priority: false
  },
  starter: {
    name: 'Starter', price: 900, monitors: 10, intervalMs: 3 * 60 * 1000,
    features: ['10 monitors', '3-minute checks', 'Email alerts', 'Status pages'],
    sms: false, api: false, priority: false
  },
  pro: {
    name: 'Pro', price: 2900, monitors: 50, intervalMs: 60 * 1000,
    features: ['50 monitors', '1-minute checks', 'Email + SMS alerts', 'Status pages', 'SSL monitoring'],
    sms: true, api: false, priority: false
  },
  business: {
    name: 'Business', price: 9900, monitors: 200, intervalMs: 30 * 1000,
    features: ['200 monitors', '30-second checks', 'Email + SMS alerts', 'Status pages', 'API access', 'Priority support'],
    sms: true, api: true, priority: true
  },
  enterprise: {
    name: 'Enterprise', price: 29900, monitors: Infinity, intervalMs: 15 * 1000,
    features: ['Unlimited monitors', '15-second checks', 'Email + SMS + Voice alerts', 'Status pages', 'Full API', 'SLA + phone support'],
    sms: true, api: true, priority: true, voice: true
  }
};

const PAID_TIERS = Object.keys(TIERS).filter(t => TIERS[t].price > 0);

// Stripe price IDs (test mode). Replace with your live price IDs.
const STRIPE_PRICE_IDS = {
  starter: process.env.STRIPE_PRICE_STARTER || 'price_placeholder_starter',
  pro: process.env.STRIPE_PRICE_PRO || 'price_placeholder_pro',
  business: process.env.STRIPE_PRICE_BUSINESS || 'price_placeholder_business',
  enterprise: process.env.STRIPE_PRICE_ENTERPRISE || 'price_placeholder_enterprise'
};

// ---------- Alerts (email via SendGrid, SMS via Twilio) ----------
function sendEmail(to, subject, body) {
  const apiKey = process.env.SENDGRID_API_KEY || '';
  if (!apiKey) {
    console.log('[EMAIL SKIPPED] Set SENDGRID_API_KEY to send:', to, subject);
    return;
  }
  const data = JSON.stringify({
    personalizations: [{ to: [{ email: to }], subject }],
    from: { email: process.env.SENDGRID_FROM || 'alerts@yourdomain.com', name: 'Uptime Monitor' },
    content: [{ type: 'text/plain', value: body }]
  });
  const req = https.request({
    hostname: 'api.sendgrid.com', port: 443, path: '/v3/mail/send', method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data)
    }
  }, (res) => { res.resume(); });
  req.write(data);
  req.end();
  req.on('error', (e) => console.error('SendGrid error:', e.message));
}

function sendSms(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID || '';
  const token = process.env.TWILIO_AUTH_TOKEN || '';
  const from = process.env.TWILIO_FROM || '';
  if (!sid || !token || !from) {
    console.log('[SMS SKIPPED] Set TWILIO_* env vars to send:', to, body);
    return;
  }
  const auth = Buffer.from(sid + ':' + token).toString('base64');
  const form = querystring.stringify({ To: to, From: from, Body: body });
  const req = https.request({
    hostname: 'api.twilio.com', port: 443,
    path: '/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json',
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + auth,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(form)
    }
  }, (res) => { res.resume(); });
  req.write(form);
  req.end();
  req.on('error', (e) => console.error('Twilio error:', e.message));
}

// Track last alert sent per monitor to avoid spam
const lastAlert = new Map();

function maybeAlert(monitor, result, user) {
  if (result.up) return; // only alert on downtime
  const tier = TIERS[user.tier] || TIERS.free;
  if (!tier.sms && !user.email) return; // free users without email get nothing
  const key = monitor.id;
  const now = Date.now();
  const last = lastAlert.get(key) || 0;
  if (now - last < 60 * 60 * 1000) return; // once per hour per monitor
  lastAlert.set(key, now);

  const subject = '🔴 DOWN: ' + monitor.name;
  const body = monitor.name + ' (' + monitor.url + ') is DOWN.\n' +
    'Error: ' + (result.error || 'HTTP ' + result.statusCode) +
    '\nTime: ' + new Date(result.checkedAt).toISOString();

  if (user.email) sendEmail(user.email, subject, body);
  if (tier.sms && user.phone) sendSms(user.phone, subject + '\n' + body);
}

// ---------- Helpers ----------
function validateUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (e) { return false; }
}

// ---------- Auth routes ----------
app.post('/api/auth/register', (req, res) => {
  const { email, password, phone } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  if (getUserByEmail(email)) return res.status(409).json({ error: 'Email already registered' });
  const user = { id: uuidv4(), email, password, phone: phone || null, tier: 'free', createdAt: Date.now() };
  db.get('users').push(user).write();
  db.get('subscriptions').push({ userId: user.id, tier: 'free', status: 'active', stripeCustomerId: null, stripeSubscriptionId: null }).write();
  req.session.userId = user.id;
  res.json({ user: { id: user.id, email: user.email, tier: user.tier, phone: user.phone } });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = getUserByEmail(email);
  if (!user || user.password !== password) return res.status(401).json({ error: 'Invalid credentials' });
  req.session.userId = user.id;
  res.json({ user: { id: user.id, email: user.email, tier: user.tier, phone: user.phone } });
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.post('/api/auth/profile', requireAuth, (req, res) => {
  const { phone } = req.body || {};
  const user = getUser(req.session.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  user.phone = phone || null;
  db.save();
  res.json({ user: { id: user.id, email: user.email, tier: user.tier, phone: user.phone } });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const user = getUser(req.session.userId);
  if (!user) return res.json({ user: null });
  res.json({ user: { id: user.id, email: user.email, tier: user.tier, phone: user.phone } });
});

// ---------- Tiers ----------
app.get('/api/tiers', (req, res) => {
  const out = {};
  for (const [key, t] of Object.entries(TIERS)) {
    out[key] = {
      name: t.name, price: t.price, priceDisplay: (t.price / 100).toFixed(2),
      monitors: t.monitors === Infinity ? 'Unlimited' : t.monitors,
      intervalMs: t.intervalMs, features: t.features, sms: !!t.sms, api: !!t.api, priority: !!t.priority
    };
  }
  res.json({ tiers: out });
});

// ---------- Monitor routes ----------
app.get('/api/monitors', requireAuth, (req, res) => {
  const user = getUser(req.session.userId);
  const tier = TIERS[user.tier] || TIERS.free;
  const monitors = db.get('monitors').filter({ userId: req.session.userId }).value();
  const enriched = monitors.map(m => {
    const results = db.get('checkResults').filter({ monitorId: m.id }).sortBy('checkedAt').value();
    const last = results[results.length - 1];
    const upCount = results.filter(r => r.up).length;
    const downCount = results.filter(r => !r.up).length;
    const uptime = results.length ? (upCount / results.length) * 100 : 100;
    return { ...m, lastCheck: last, uptime, totalChecks: results.length, downCount };
  });
  res.json({ monitors: enriched, limit: tier.monitors, tier: user.tier });
});

app.post('/api/monitors', requireAuth, (req, res) => {
  const { url, name, intervalMs } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url required' });
  if (!validateUrl(url)) return res.status(400).json({ error: 'Invalid URL (must start with http:// or https://)' });

  const user = getUser(req.session.userId);
  const tier = TIERS[user.tier] || TIERS.free;
  const count = db.get('monitors').filter({ userId: req.session.userId }).size();
  if (count >= tier.monitors) {
    return res.status(403).json({ error: `Monitor limit reached (${tier.monitors === Infinity ? 'unlimited' : tier.monitors}). Upgrade your plan.` });
  }

  // Enforce tier minimum interval — clients cannot check more often than their plan allows
  let effectiveInterval = tier.intervalMs;
  if (intervalMs && intervalMs >= tier.intervalMs) effectiveInterval = intervalMs;

  const monitor = {
    id: uuidv4(), userId: req.session.userId, url,
    name: name || url, intervalMs: effectiveInterval, active: true, createdAt: Date.now()
  };
  db.get('monitors').push(monitor).write();
  res.json({ monitor });
});

app.put('/api/monitors/:id', requireAuth, (req, res) => {
  const { url, name, intervalMs, active } = req.body || {};
  const m = db.get('monitors').find({ id: req.params.id });
  if (!m || m.userId !== req.session.userId) return res.status(404).json({ error: 'Not found' });
  const user = getUser(req.session.userId);
  const tier = TIERS[user.tier] || TIERS.free;
  if (url) {
    if (!validateUrl(url)) return res.status(400).json({ error: 'Invalid URL' });
    m.url = url;
  }
  if (name !== undefined) m.name = name;
  if (active !== undefined) m.active = !!active;
  if (intervalMs && intervalMs >= tier.intervalMs) m.intervalMs = intervalMs;
  db.save();
  res.json({ monitor: m });
});

app.delete('/api/monitors/:id', requireAuth, (req, res) => {
  const m = db.get('monitors').find({ id: req.params.id });
  if (!m || m.userId !== req.session.userId) return res.status(404).json({ error: 'Not found' });
  db.get('monitors').remove({ id: req.params.id }).write();
  db.get('checkResults').remove({ monitorId: req.params.id }).write();
  res.json({ ok: true });
});

// ---------- Results ----------
app.get('/api/monitors/:id/results', requireAuth, (req, res) => {
  const m = db.get('monitors').find({ id: req.params.id });
  if (!m || m.userId !== req.session.userId) return res.status(404).json({ error: 'Not found' });
  const results = db.get('checkResults').filter({ monitorId: req.params.id }).sortBy('checkedAt').reverse().slice(0, 100).value();
  res.json({ results });
});

// ---------- Stripe: create checkout session ----------
app.post('/api/stripe/checkout', requireAuth, async (req, res) => {
  const { tier } = req.body || {};
  if (!tier || !PAID_TIERS.includes(tier)) return res.status(400).json({ error: 'Invalid tier' });
  const priceId = STRIPE_PRICE_IDS[tier];
  if (!priceId || priceId.startsWith('price_placeholder')) {
    return res.status(400).json({ error: 'Stripe price not configured for ' + tier + '. Set STRIPE_PRICE_' + tier.toUpperCase() + ' env var.' });
  }
  const user = getUser(req.session.userId);
  try {
    let sub = db.get('subscriptions').find({ userId: user.id });
    let customerId = sub.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({ email: user.email, metadata: { userId: user.id } });
      customerId = customer.id;
      sub.stripeCustomerId = customerId;
      db.get('subscriptions').find({ userId: user.id }).assign(sub).write();
    }
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${APP_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/pricing`,
      metadata: { userId: user.id, tier }
    });
    res.json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Stripe: customer portal (manage subscription / cancel) ----------
app.post('/api/stripe/portal', requireAuth, async (req, res) => {
  const user = getUser(req.session.userId);
  const sub = db.get('subscriptions').find({ userId: user.id });
  if (!sub || !sub.stripeCustomerId) {
    return res.status(400).json({ error: 'No Stripe customer found' });
  }
  try {
    const portal = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${APP_URL}/dashboard`
    });
    res.json({ url: portal.url });
  } catch (err) {
    console.error('Portal error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------- Stripe webhook ----------
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }
  if (db.get('webhookEvents').find({ id: event.id })) return res.json({ received: true });
  db.get('webhookEvents').push({ id: event.id, type: event.type, createdAt: Date.now() }).write();

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const { userId, tier } = session.metadata;
      const user = getUser(userId);
      if (user) {
        user.tier = tier;
        db.save();
      }
      const sub = db.get('subscriptions').find({ userId: userId });
      if (sub) {
        sub.tier = tier; sub.status = 'active';
        sub.stripeSubscriptionId = session.subscription;
        db.save();
      }
    } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const subObj = event.data.object;
      const sub = db.get('subscriptions').find({ stripeSubscriptionId: subObj.id });
      if (sub) {
        const user = getUser(sub.userId);
        const isActive = subObj.status === 'active';
        if (user) {
          user.tier = isActive ? sub.tier : 'free';
          db.save();
        }
        sub.status = subObj.status;
        if (!isActive) sub.tier = 'free';
        db.save();
      }
    }
  } catch (err) {
    console.error('Webhook handling error:', err.message);
  }
  res.json({ received: true });
});

// ---------- Health ----------
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

// ---------- Public status page ----------
app.get('/status/:monitorId', (req, res) => {
  const m = db.get('monitors').find({ id: req.params.monitorId, active: true });
  if (!m) return res.status(404).send('Monitor not found');
  const results = db.get('checkResults').filter({ monitorId: m.id }).sortBy('checkedAt').reverse().slice(0, 50).value();
  res.send(`
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Status - ${m.name}</title>
<style>body{font-family:sans-serif;max-width:600px;margin:40px auto;padding:0 20px;line-height:1.6} .up{color:#10b981} .down{color:#ef4444} .card{border:1px solid #e5e7eb;border-radius:8px;padding:20px;margin-bottom:16px} h1{font-size:1.25rem}</style></head>
<body><h1>${m.name}</h1><div class="card"><strong>URL:</strong> <a href="${m.url}" target="_blank">${m.url}</a><br/><strong>Status:</strong> <span class="${results[0]?.up ? 'up' : 'down'}">${results[0]?.up ? 'UP' : 'DOWN'}</span><br/><strong>Last checked:</strong> ${results[0]?.checkedAt ? new Date(results[0].checkedAt).toLocaleString() : 'never'}</div>
<h2>Recent checks</h2>${results.map(r => `<div class="card"><span class="${r.up ? 'up' : 'down'}">${r.up ? 'UP' : 'DOWN'}</span> - ${new Date(r.checkedAt).toLocaleString()} (${r.responseTime}ms) ${r.statusCode || ''}</div>`).join('')}</body></html>
  `);
});

// ---------- Monitoring engine ----------
function checkMonitor(monitor) {
  const start = Date.now();
  const url = monitor.url;
  const user = getUser(monitor.userId);
  const reqLib = url.startsWith('https:') ? require('https') : require('http');
  const req = reqLib.get(url, { timeout: 10000 }, (resp) => {
    const up = resp.statusCode >= 200 && resp.statusCode < 400;
    const responseTime = Date.now() - start;
    db.get('checkResults').push({
      id: uuidv4(), monitorId: monitor.id, up, statusCode: resp.statusCode,
      responseTime, checkedAt: Date.now()
    }).write();
    if (!up && user) maybeAlert(monitor, { up: false, error: 'HTTP ' + resp.statusCode, checkedAt: Date.now(), statusCode: resp.statusCode }, user);
    resp.resume();
  });
  req.on('error', (e) => {
    db.get('checkResults').push({
      id: uuidv4(), monitorId: monitor.id, up: false, statusCode: null,
      responseTime: Date.now() - start, error: e.message, checkedAt: Date.now()
    }).write();
    if (user) maybeAlert(monitor, { up: false, error: e.message, checkedAt: Date.now(), statusCode: null }, user);
  });
  req.on('timeout', () => { req.destroy(new Error('timeout')); });
}

function runChecks() {
  const monitors = db.get('monitors').filter({ active: true }).value();
  const now = Date.now();
  for (const m of monitors) {
    const last = db.get('checkResults').filter({ monitorId: m.id }).sortBy('checkedAt').reverse().value()[0];
    const due = !last || (now - last.checkedAt) >= m.intervalMs;
    if (due) checkMonitor(m);
  }
}

// Retention: keep only last 1000 results per monitor, run hourly
function pruneResults() {
  for (const col of ['checkResults']) {
    const items = db.get(col).value();
    const byMonitor = {};
    for (const it of items) {
      if (!byMonitor[it.monitorId]) byMonitor[it.monitorId] = [];
      byMonitor[it.monitorId].push(it);
    }
    let removed = 0;
    for (const mid in byMonitor) {
      byMonitor[mid].sort((a, b) => b.checkedAt - a.checkedAt);
      const keep = byMonitor[mid].slice(0, 1000);
      const drop = byMonitor[mid].slice(1000);
      for (const d of drop) {
        db.get(col).remove({ id: d.id }); removed++;
      }
    }
    if (removed > 0) console.log(`Pruned ${removed} old check results`);
  }
}
setInterval(runChecks, 30 * 1000);
setInterval(pruneResults, 60 * 60 * 1000);
runChecks(); // immediate first pass

app.listen(PORT, () => console.log(`SaaS monitor running on http://localhost:${PORT}`));
