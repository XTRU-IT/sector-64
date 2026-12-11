import { createHash, randomBytes } from 'node:crypto';

const randomToken = () => randomBytes(32).toString('base64url');
const hash = (value, encoding = 'hex') => createHash('sha256').update(value).digest(encoding);
const LOGIN_AGE = 600;
const SESSION_AGE = 30 * 24 * 3600;

export function createAuth(db, config) {
  const { origin, clientId, clientSecret, fetch: request = fetch } = config;
  const configured = Boolean(clientId && clientSecret);
  const secure = origin.startsWith('https:');
  const sessionName = secure ? '__Host-sector64' : 'sector64';
  const flowName = secure ? '__Host-sector64-login' : 'sector64-login';
  const redirectUri = origin + '/api/auth/callback';
  const cookie = (name, value, age) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const getCookie = (req, name) => (req.headers.cookie ?? '').split(';')
    .map(pair => pair.trim()).find(pair => pair.startsWith(name + '='))?.slice(name.length + 1);
  const redirect = (res, to, cookies) => {
    res.writeHead(303, { Location: to, 'Set-Cookie': cookies, 'Referrer-Policy': 'no-referrer' });
    res.end();
  };
  const player = req => {
    const token = getCookie(req, sessionName);
    if (!token) return null;
    return db.prepare(`
      SELECT players.id, players.nick FROM sessions JOIN players ON players.id = sessions.player
      WHERE sessions.token = ? AND sessions.expires > ?
    `).get(hash(token), Date.now()) ?? null;
  };

  function start(res, invite) {
    const now = Date.now();
    db.prepare('DELETE FROM login_flows WHERE expires <= ?').run(now);
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
    const state = randomToken();
    const browser = randomToken();
    const verifier = randomToken();
    db.prepare('INSERT INTO login_flows VALUES (?, ?, ?, ?, ?)')
      .run(hash(state), hash(browser), verifier, invite, now + LOGIN_AGE * 1000);
    const url = new URL('https://oauth.yandex.ru/authorize');
    url.search = new URLSearchParams({
      client_id: clientId, response_type: 'code', scope: 'login:info', state,
      redirect_uri: redirectUri, code_challenge_method: 'S256', code_challenge: hash(verifier, 'base64url'),
    });
    redirect(res, url.href, cookie(flowName, browser, LOGIN_AGE));
  }

  async function callback(req, res, params) {
    const state = params.get('state');
    const browser = getCookie(req, flowName);
    const clear = cookie(flowName, '', 0);
    const flow = state && browser && db.prepare(`
      DELETE FROM login_flows WHERE state = ? AND browser = ? AND expires > ? RETURNING verifier, invite
    `).get(hash(state), hash(browser), Date.now());
    const landing = flow?.invite ? '/?invite=' + flow.invite : '/';
    const failure = landing + (flow?.invite ? '&' : '?') + 'login=failed';
    const code = params.get('code');
    if (!flow || !code) return redirect(res, failure, clear);
    let subject;
    try {
      const tokenRes = await request('https://oauth.yandex.ru/token', {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: flow.verifier }),
        signal: AbortSignal.timeout(8000),
      });
      if (!tokenRes.ok) return redirect(res, failure, clear);
      const { access_token: token } = await tokenRes.json();
      if (typeof token !== 'string' || !token) return redirect(res, failure, clear);
      const identity = await request('https://login.yandex.ru/info?format=json', {
        headers: { Authorization: 'OAuth ' + token },
        signal: AbortSignal.timeout(8000),
      });
      if (!identity.ok) return redirect(res, failure, clear);
      const info = await identity.json();
      if (info.client_id !== clientId || typeof info.id !== 'string' || !info.id) return redirect(res, failure, clear);
      subject = info.id;
    } catch {
      return redirect(res, failure, clear);
    }

    // Keep only a key scoped to this OAuth application. The response can contain other profile data.
    const user = db.prepare(`
      INSERT INTO players (subject) VALUES (?) ON CONFLICT(subject) DO UPDATE SET subject = excluded.subject
      RETURNING id
    `).get(hash(clientId + ':' + subject));
    const old = getCookie(req, sessionName);
    if (old) db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(old));
    const token = randomToken();
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), user.id, Date.now() + SESSION_AGE * 1000);
    redirect(res, landing, [clear, cookie(sessionName, token, SESSION_AGE)]);
  }

  function logout(req, res) {
    const token = getCookie(req, sessionName);
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(token));
    res.setHeader('Set-Cookie', cookie(sessionName, '', 0));
  }

  return { configured, player, start, callback, logout };
}
