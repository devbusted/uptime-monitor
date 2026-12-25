const BASE = 'http://localhost:3000';
let pass = 0, fail = 0;
let cookieJar = '';
let token = null;

function headers(extra={}) {
  const h = { 'Content-Type': 'application/json' };
  if (cookieJar) h.Cookie = cookieJar;
  return { ...h, ...extra };
}

async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS:', name);
  } catch (e) {
    fail++;
    console.error('FAIL:', name, '-', e.message);
  }
}

async function req(path, opts={}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: headers(opts.headers)
  });
  const ct = res.headers.get('set-cookie') || '';
  if (ct) cookieJar = ct.split(';')[0];
  const body = await res.text();
  let parsed;
  try { parsed = JSON.parse(body); } catch { parsed = body; }
  return { res, body: parsed };
}

async function assert(cond, msg) { if (!cond) throw new Error(msg); }

(async () => {
  // 1. Health
  await t('health endpoint', async () => {
    const { res, body } = await req('/api/health');
    assert(res.ok, 'not ok');
    assert(body.ok === true, 'body.ok not true');
  });

  // 2. Tiers
  await t('tiers endpoint returns 5 tiers', async () => {
    const { res, body } = await req('/api/tiers');
    assert(res.ok, 'not ok');
    const keys = Object.keys(body.tiers);
    assert(keys.length === 5, 'expected 5 tiers, got '+keys.length);
    assert(['free','starter','pro','business','enterprise'].every(k => keys.includes(k)), 'missing tiers');
    assert(body.tiers.free.price === 0, 'free not $0');
    assert(body.tiers.enterprise.price === 29900, 'enterprise price wrong');
  });

  // 3. Register
  const email = 'test'+Date.now()+'@example.com';
  await t('register new user', async () => {
    const { res, body } = await req('/api/auth/register', {
      method: 'POST', body: JSON.stringify({ email, password: 'pass123', phone: '+15550001111' })
    });
    assert(res.ok, 'register failed: '+JSON.stringify(body));
    assert(body.user.email === email, 'email mismatch');
    assert(body.user.phone === '+15550001111', 'phone not saved');
    assert(body.user.tier === 'free', 'tier not free');
  });

  // 4. Login with same creds
  await t('login', async () => {
    const { res, body } = await req('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password: 'pass123' })
    });
    assert(res.ok, 'login failed');
    assert(body.user.tier === 'free', 'tier not free');
  });

  // 5. Me returns phone
  await t('me returns phone', async () => {
    const { body } = await req('/api/auth/me');
    assert(body.user.phone === '+15550001111', 'phone missing from /me');
  });

  // 6. Bad login rejected
  await t('bad password rejected', async () => {
    const { res } = await req('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password: 'wrong' })
    });
    assert(res.status === 401, 'bad password should be 401');
  });

  // 7. Add monitors (free tier = 3 limit)
  await t('add 3 free monitors', async () => {
    for (let i=0; i<3; i++) {
      const { res, body } = await req('/api/monitors', {
        method: 'POST', body: JSON.stringify({ url: 'https://example'+i+'.com', name: 'Site '+i })
      });
      assert(res.ok, 'add monitor '+i+' failed: '+JSON.stringify(body));
    }
  });

  await t('4th free monitor rejected', async () => {
    const { res } = await req('/api/monitors', {
      method: 'POST', body: JSON.stringify({ url: 'https://extra.com' })
    });
    assert(res.status === 403, 'should be 403, got '+res.status);
  });

  await t('invalid URL rejected', async () => {
    const { res } = await req('/api/monitors', {
      method: 'POST', body: JSON.stringify({ url: 'not-a-url' })
    });
    assert(res.status === 400, 'should be 400, got '+res.status);
  });

  // 8. List monitors
  await t('list monitors', async () => {
    const { res, body } = await req('/api/monitors');
    assert(res.ok, 'list failed');
    assert(body.monitors.length === 3, 'expected 3 monitors');
    assert(body.limit === 3, 'limit should be 3');
  });

  // 9. Update monitor
  await t('update monitor', async () => {
    const { body } = await req('/api/monitors');
    const id = body.monitors[0].id;
    const { res, body: b2 } = await req('/api/monitors/'+id, {
      method: 'PUT', body: JSON.stringify({ name: 'Renamed Site' })
    });
    assert(res.ok, 'update failed');
    assert(b2.monitor.name === 'Renamed Site', 'name not renamed');
  });

  // 10. Delete monitor
  await t('delete monitor', async () => {
    const { body } = await req('/api/monitors');
    const id = body.monitors[2].id;
    const { res } = await req('/api/monitors/'+id, { method: 'DELETE' });
    assert(res.ok, 'delete failed, status '+res.status);
    const { body: b2 } = await req('/api/monitors');
    assert(b2.monitors.length === 2, 'should have 2 monitors left');
  });

  // 11. Profile update
  await t('update profile phone', async () => {
    const { res, body } = await req('/api/auth/profile', {
      method: 'POST', body: JSON.stringify({ phone: '+15550002222' })
    });
    assert(res.ok, 'profile update failed');
    assert(body.user.phone === '+15550002222', 'phone not updated');
  });

  // 12. Results endpoint (empty ok)
  await t('results endpoint', async () => {
    const { body } = await req('/api/monitors');
    const id = body.monitors[0].id;
    const { res, body: r } = await req('/api/monitors/'+id+'/results');
    assert(res.ok, 'results failed');
    assert(Array.isArray(r.results), 'results not array');
  });

  // 13. Public status page
  await t('public status page', async () => {
    const { body } = await req('/api/monitors');
    const id = body.monitors[0].id;
    const res = await fetch(BASE + '/status/'+id);
    assert(res.ok, 'status page failed');
    const html = await res.text();
    assert(html.includes('UP') || html.includes('DOWN'), 'status page missing status');
  });

  // 14. Logout
  await t('logout', async () => {
    const { res } = await req('/api/auth/logout', { method: 'POST' });
    assert(res.ok, 'logout failed');
  });

  console.log('\n==============================');
  console.log('RESULTS: '+pass+' passed, '+fail+' failed');
  console.log('==============================');
  process.exit(fail > 0 ? 1 : 0);
})();
