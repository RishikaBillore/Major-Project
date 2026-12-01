import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { openStore } from './store.mjs';
import { hash, now, encrypt, verifyLedger } from './domain.mjs';
import { id, find, text, choice, audit, notify, roles, leads, operators, publicUser, requireThat,
  safeTicket, sprints, overview, filteredAudit, githubStatus, contributions } from './workspace.mjs';
import { githubService, ingest, normalize } from './github.mjs';
import { ticketRoutes } from './tickets.mjs';
import { planningRoutes } from './planning.mjs';

export function makeApp({ directory = process.env.AGILEFLOW_DATA || 'data', transport, scheduled = true } = {}) {
  const store = openStore(resolve(directory));
  const app = express();
  const server = createServer(app);
  const api = express.Router();
  const ws = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  const board = '/topic/project/1/board';
  const inbox = '/user/queue/notifications';
  const failures = new Map();
  const allowedOrigin = (q, origin) => {
    if (!origin) return true;
    try { return new URL(origin).host === q.headers.host || origin === process.env.AGILEFLOW_ORIGIN; }
    catch { return false; }
  };
  const authenticate = header => {
    requireThat(header?.startsWith('Bearer '), 'Sign in to continue', 401);
    let claims;
    try { claims = jwt.verify(header.slice(7), store.keys.jwt, { algorithms: ['HS256'], audience: 'agileflow' }); }
    catch { requireThat(false, 'Session expired or invalid. Sign in again.', 401); }
    const user = store.get().users.find(u => u.id === claims.id && u.active);
    requireThat(user, 'Account is inactive', 401);
    return { user: publicUser(user), exp: claims.exp };
  };
  const auth = allowed => (q, r, next) => {
    q.user = authenticate(q.headers.authorization).user;
    requireThat(!allowed || allowed.includes(q.user.role), 'This action is outside your role', 403);
    next();
  };
  const frame = (socket, command, headers, body = '') => {
    socket.send([command, ...Object.entries(headers).map(([key, value]) => key + ':' + value), '', body].join('\n') + '\0');
  };
  function publish() {
    if (!ws.clients.size) return;
    const state = store.get();
    for (const socket of ws.clients) {
      if (socket.readyState !== 1 || !socket.user) continue;
      if (!state.users.some(u => u.id === socket.user.id && u.active)) {
        socket.close(1008);
        continue;
      }
      for (const [subscription, destination] of socket.subscriptions) {
        const records = destination === inbox ? state.notifications.filter(n => n.userId === socket.user.id && n.id > socket.lastNotice) : [];
        if (destination === inbox && !records.length) continue;
        frame(socket, 'MESSAGE', { subscription, destination, 'message-id': randomUUID(), 'content-type': 'application/json' },
          JSON.stringify(destination === inbox ? records : { at: now() }));
        if (records.length) socket.lastNotice = records.at(-1).id;
      }
    }
  }
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws') {
      if (!process.argv.includes('--dev')) socket.destroy();
      return;
    }
    if (!allowedOrigin(request, request.headers.origin)) return socket.destroy();
    ws.handleUpgrade(request, socket, head, connection => ws.emit('connection', connection));
  });
  ws.on('connection', socket => {
    socket.subscriptions = new Map();
    socket.lastNotice = 0;
    let timer = setTimeout(() => socket.close(1008), 5000);
    socket.on('close', () => clearTimeout(timer));
    socket.on('error', () => socket.terminate());
    socket.on('message', buffer => {
      try {
        for (const raw of buffer.toString().split('\0')) {
          if (!raw.trim()) continue;
          const [command, ...lines] = raw.trimStart().split('\n\n')[0].split(/\r?\n/);
          const headers = Object.fromEntries(lines.filter(l => l.includes(':')).map(l => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1)]));
          if (['CONNECT', 'STOMP'].includes(command) && !socket.user) {
            const session = authenticate(headers.authorization);
            socket.user = session.user;
            clearTimeout(timer);
            timer = setTimeout(() => socket.close(1008, 'Session expired'), Math.max(1, session.exp * 1000 - Date.now()));
            frame(socket, 'CONNECTED', { version: '1.2', 'heart-beat': '0,0' });
          } else if (command === 'SUBSCRIBE' && socket.user) {
            requireThat([board, inbox].includes(headers.destination) && headers.id && !/[\r\n:]/.test(headers.id) && socket.subscriptions.size < 10, 'Subscription denied');
            socket.subscriptions.set(headers.id, headers.destination);
          } else if (command === 'UNSUBSCRIBE' && socket.user) socket.subscriptions.delete(headers.id);
          else if (command === 'DISCONNECT') socket.close(1000);
          else requireThat(false, 'STOMP command denied');
        }
      } catch {
        frame(socket, 'ERROR', { message: 'Unauthorized STOMP operation' });
        socket.close(1008);
      }
    });
  });
  app.disable('x-powered-by');
  app.use((q, r, next) => {
    r.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    next();
  });
  api.use((q, r, next) => {
    r.set('Cache-Control', 'no-store');
    const { origin } = q.headers;
    requireThat(allowedOrigin(q, origin), 'Origin denied', 403);
    if (origin) r.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE', 'Access-Control-Expose-Headers': 'Content-Disposition' });
    if (q.method === 'OPTIONS') return r.sendStatus(204);
    next();
  });
  api.use(express.json({ limit: '128kb', verify: (q, r, buffer) => {
    if (q.path === '/github/webhook') q.rawBody = Buffer.from(buffer);
  } }));
  api.use((q, r, next) => { q.body ??= {}; next(); });
  const read = (path, handler, allowed) => api.get(path, auth(allowed), (q, r) => r.json(handler(store.get(), q)));
  const write = (method, path, allowed, handler) => api[method](path, auth(allowed), (q, r) => {
    const result = store.update(s => handler(s, q));
    publish();
    r.json(result ?? { ok: true });
  });
  const credentials = data => {
    const email = text(data.email, 'Email', 254).toLowerCase();
    requireThat(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Enter a valid email');
    requireThat(typeof data.password === 'string' && data.password.length >= 12 && Buffer.byteLength(data.password) <= 72, 'Use at least 12 characters and at most 72 UTF-8 bytes');
    return { email, password: bcrypt.hashSync(data.password, 11) };
  };
  const session = user => ({ user: publicUser(user), token: jwt.sign({ id: user.id }, store.keys.jwt, { expiresIn: '8h', audience: 'agileflow', algorithm: 'HS256' }) });
  api.get('/auth/setup-status', (q, r) => r.json({ required: !store.get().users.length }));
  api.post('/auth/setup', (q, r) => {
    const user = store.update(s => {
      requireThat(!s.users.length, 'Workspace is already initialized', 409);
      const u = { id: id(s), ...credentials(q.body), name: text(q.body.name, 'Name', 100), role: 'ADMIN', active: true, github: '', createdAt: now() };
      s.users.push(u);
      audit(s, u, 'WORKSPACE_SETUP');
      return u;
    });
    r.status(201).json(session(user));
  });
  const dummyPassword = bcrypt.hashSync(randomUUID(), 11);
  api.post('/auth/login', (q, r) => {
    const email = typeof q.body.email === 'string' ? q.body.email.trim().toLowerCase() : '';
    const key = q.ip;
    const limit = failures.get(key);
    requireThat(!limit || limit.until <= Date.now() || limit.count < 8, 'Too many attempts. Try again in 15 minutes.', 429);
    const user = store.get().users.find(u => u.email === email && u.active);
    const password = typeof q.body.password === 'string' && Buffer.byteLength(q.body.password) <= 72 ? q.body.password : '';
    if (!bcrypt.compareSync(password, user?.password ?? dummyPassword) || !user) {
      const record = limit && limit.until > Date.now() ? limit : { count: 0, until: Date.now() + 900000 };
      record.count++;
      failures.set(key, record);
      requireThat(false, 'Invalid email or password', 401);
    }
    failures.delete(key);
    r.json(session(user));
  });
  read('/me', (s, q) => q.user);
  write('patch', '/me', undefined, (s, q) => {
    const user = find(s.users, q.user.id);
    user.name = text(q.body.name, 'Name', 100);
    user.github = text(q.body.github ?? '', 'GitHub username', 39, true);
    requireThat(!user.github || /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(user.github), 'Invalid GitHub username');
    requireThat(!user.github || !s.users.some(u => u.id !== user.id && u.github.toLowerCase() === user.github.toLowerCase()), 'GitHub username is already linked');
    for (const e of s.events) {
      if (user.github && e.author.toLowerCase() === user.github.toLowerCase()) e.userId = user.id;
      else if (e.userId === user.id) e.userId = null;
    }
    audit(s, user, 'PROFILE_UPDATED');
    return publicUser(user);
  });
  write('patch', '/users/:id', ['ADMIN'], (s, q) => {
    const user = find(s.users, q.params.id);
    requireThat(user.id !== q.user.id && typeof q.body.active === 'boolean', 'Choose another user and an account state');
    user.active = q.body.active;
    if (!user.active) {
      for (const a of s.approvals.filter(a => a.reviewerId === user.id && a.status === 'PENDING')) {
        Object.assign(a, { status: 'CANCELED', reason: 'Reviewer deactivated', decidedAt: now() });
        notify(s, a.requesterId, 'Review canceled because the reviewer was deactivated', a.ticketId);
      }
    }
    audit(s, q.user, 'USER_' + (user.active ? 'ENABLED' : 'DISABLED'), null, null, user.name);
    return publicUser(user);
  });
  write('post', '/invitations', leads, (s, q) => {
    const role = choice(q.body.role, roles.filter(r => r !== 'ADMIN'), 'Role');
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + 7 * 86400000).toISOString();
    s.invites.push({ digest: hash(token), role, expires, used: false });
    audit(s, q.user, 'INVITATION_CREATED', null, null, role);
    return { path: '/invite/' + token, expires };
  });
  const invite = (s, token) => {
    const entry = s.invites.find(v => v.digest === hash(token));
    requireThat(entry && !entry.used && entry.expires > now(), 'Invitation expired, invalid or already used', 404);
    return entry;
  };
  api.get('/invites/:token', (q, r) => {
    const { role, expires } = invite(store.get(), q.params.token);
    r.json({ role, expires });
  });
  api.post('/invites/:token/accept', (q, r) => {
    const user = store.update(s => {
      const entry = invite(s, q.params.token);
      const details = credentials(q.body);
      requireThat(!s.users.some(u => u.email === details.email), 'Email is already registered', 409);
      const u = { id: id(s), ...details, name: text(q.body.name, 'Name', 100), role: entry.role, active: true, github: '', createdAt: now() };
      s.users.push(u);
      entry.used = true;
      audit(s, u, 'INVITATION_ACCEPTED');
      return u;
    });
    publish();
    r.status(201).json(session(user));
  });
  const directoryView = s => s.users.map(({ id, name, role, active, github }) => ({ id, name, role, active, github }));
  const common = (s, q) => ({ me: q.user, users: directoryView(s), teams: s.teams, projects: s.projects,
    notifications: s.notifications.filter(n => n.userId === q.user.id).reverse() });
  read('/snapshot', (s, q) => ({ ...common(s, q), sprints: sprints(s), epics: s.epics, tickets: s.tickets.filter(t => !t.deleted).map(safeTicket),
    overview: overview(s), approvals: s.approvals.filter(a => leads.includes(q.user.role) || [a.reviewerId, a.requesterId].includes(q.user.id)) }), operators);
  const coordinator = ['COORD'];
  read('/coordinator/overview', (s, q) => ({ ...common(s, q), overview: overview(s) }), coordinator);
  read('/coordinator/sprints', sprints, coordinator);
  read('/coordinator/tickets', s => s.tickets.filter(t => !t.deleted).map(safeTicket), coordinator);
  read('/coordinator/contributions', contributions, coordinator);
  read('/coordinator/audit', (s, q) => filteredAudit(s, q.query), coordinator);
  read('/alerts', s => s.alerts);
  read('/notifications', (s, q) => s.notifications.filter(n => n.userId === q.user.id).reverse());
  write('post', '/notifications/read', undefined, (s, q) => {
    for (const n of s.notifications.filter(n => n.userId === q.user.id)) n.read = true;
  });
  ticketRoutes(api, read, write, auth, store, publish);
  planningRoutes(read, write, store);

  read('/github/config', githubStatus, leads);
  read('/github/events', s => [...s.events].reverse(), leads);
  write('post', '/github/config', leads, (s, q) => {
    const owner = text(q.body.owner, 'Owner', 100);
    const repo = text(q.body.repo, 'Repository', 100);
    const token = text(q.body.token, 'Fine-grained token', 512);
    requireThat(/^[a-z\d][a-z\d-]*$/i.test(owner) && /^[a-z\d_.-]+$/i.test(repo) && !['.', '..'].includes(repo), 'Invalid GitHub repository');
    requireThat(/^github_pat_[a-z\d_]+$/i.test(token), 'Use a fine-grained GitHub PAT');
    s.github = { owner, repo, secret: encrypt(token, store.keys.github), revision: randomUUID(), lastSync: null, error: null };
    audit(s, q.user, 'GITHUB_CONFIGURED', null, null, owner + '/' + repo);
    return githubStatus(s);
  });
  const sync = githubService(store, publish, transport);
  api.post('/github/sync', auth(leads), async (q, r) => r.json(await sync(q.user)));
  api.post('/github/webhook', (q, r) => {
    const secret = process.env.AGILEFLOW_WEBHOOK_SECRET;
    requireThat(secret, 'Webhook is disabled', 404);
    const expected = 'sha256=' + createHmac('sha256', secret).update(q.rawBody ?? '').digest('hex');
    const supplied = q.get('X-Hub-Signature-256') ?? '';
    requireThat(Buffer.byteLength(supplied) === expected.length && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)), 'Invalid webhook signature', 401);
    const event = q.get('X-GitHub-Event');
    const added = store.update(s => {
      const repo = s.github && s.github.owner + '/' + s.github.repo;
      requireThat(repo && q.body.repository?.full_name?.toLowerCase() === repo.toLowerCase(), 'Repository is outside this workspace', 403);
      const items = event === 'pull_request' ? [normalize('pr', q.body.pull_request, repo)] : event === 'push' ? (q.body.commits ?? []).map(c => ({
        kind: 'commit', repo, remoteId: c.id, title: c.message, branch: '', author: c.author?.username ?? '', at: c.timestamp,
        url: 'https://github.com/' + repo + '/commit/' + encodeURIComponent(c.id)
      })) : [];
      const count = ingest(s, items);
      audit(s, null, 'GITHUB_WEBHOOK', null, null, count + ' evidence records added');
      return count;
    });
    publish();
    r.json({ added });
  });

  read('/audit', (s, q) => filteredAudit(s, q.query).filter(a => leads.includes(q.user.role) || a.userId === q.user.id), operators);
  read('/reports/contribution', contributions, coordinator);
  function exportReport(path, format, kind) {
    api.get(path, auth(coordinator), async (q, r) => {
      const state = store.get();
      const time = now();
      const filters = Object.fromEntries(['userId', 'action', 'ticketId', 'from', 'to', 'sprintId'].filter(k => kind === 'audit' && q.query[k]).map(k => [k, q.query[k]]));
      const records = kind === 'audit' ? filteredAudit(state, filters) : contributions(state);
      const integrity = verifyLedger(state.ledger) ? 'Verified' : 'Failed';
      const columns = kind === 'audit' ? ['at', 'actor', 'action', 'ticketId', 'sprintId', 'detail']
        : ['name', 'role', 'assigned', 'done', 'hours', 'commits', 'prs', 'reviews'];
      let buffer;
      if (format === 'csv') {
        const cell = x => {
          const value = String(x ?? '');
          return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
        };
        buffer = Buffer.from([['Generated', time], ['Filters', JSON.stringify(filters)], ['Ledger', integrity], columns,
          ...records.map(row => columns.map(k => row[k]))].map(row => row.map(cell).join(',')).join('\r\n'));
      } else {
        buffer = await new Promise((resolve, reject) => {
          const doc = new PDFDocument({ margin: 46 });
          const chunks = [];
          doc.on('data', c => chunks.push(c));
          doc.on('end', () => resolve(Buffer.concat(chunks)));
          doc.on('error', reject);
          doc.fontSize(24).fillColor('#26264e').text('AgileFlow Audit Report').moveDown();
          doc.fontSize(10).fillColor('#333').text('Generated ' + time).text('Filters ' + JSON.stringify(filters)).text('Proposal ledger ' + integrity).moveDown();
          if (!records.length) doc.text('No matching entries.');
          for (const row of records) doc.text(columns.map(k => row[k] ?? '—').join('  |  ')).moveDown(.6);
          doc.end();
        });
      }
      store.update(s => audit(s, q.user, 'REPORT_EXPORTED', null, null, kind + '.' + format));
      publish();
      r.attachment('agileflow-' + kind + '.' + format).type(format === 'csv' ? 'text/csv' : 'application/pdf').send(buffer);
    });
  }
  exportReport('/reports/contribution.csv', 'csv', 'contribution');
  exportReport('/reports/audit.csv', 'csv', 'audit');
  exportReport('/reports/audit.pdf', 'pdf', 'audit');
  api.use((q, r) => r.status(404).json({ error: 'API route not found' }));
  app.use('/api', api);
  app.use((error, q, r, next) => {
    if (r.headersSent) return next(error);
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : error.name === 'MulterError' ? 422 : error.status || 500;
    if (status >= 500 && !error.status) console.error(error.name);
    r.status(status).json({ error: status === 500 ? 'Unexpected server error' : status === 413 ? 'File exceeds 10 MB' : error.message });
  });

  function checkAlerts() {
    store.update(s => {
      const threshold = (Number(process.env.AGILEFLOW_ALERT_DAYS) || 3) * 86400000;
      const age = at => Date.now() - Date.parse(at);
      const alerts = [];
      const add = (key, reason, at, ticketId, userId) => {
        const existing = s.alerts.find(a => a.key === key);
        alerts.push({ key, reason, at, ticketId, userId });
        if (!existing && userId) notify(s, userId, reason, ticketId);
      };
      for (const t of s.tickets.filter(t => !t.deleted && ['IN_PROGRESS', 'REVIEW'].includes(t.status) && age(t.updatedAt) >= threshold)) {
        add('ticket-' + t.id, t.key + ' has no recent ticket activity', t.updatedAt, t.id, t.assigneeId);
      }
      for (const u of s.users.filter(u => u.active && ['DEV', 'QA', 'LEAD'].includes(u.role))) {
        const last = s.audit.findLast(a => a.userId === u.id)?.at ?? u.createdAt;
        if (age(last) >= threshold) add('member-' + u.id, u.name + ' has no recent workspace activity', last, null, u.id);
      }
      s.alerts = alerts;
    });
    publish();
  }
  const timers = [];
  if (scheduled) {
    timers.push(setInterval(() => { if (store.get().github) sync(null).catch(() => {}); }, 300000));
    timers.push(setInterval(checkAlerts, 60000));
    timers.push(setInterval(() => {
      for (const [key, value] of failures) if (value.until <= Date.now()) failures.delete(key);
      for (const socket of ws.clients) {
        if (socket.awaitingPong) socket.terminate();
        else {
          socket.awaitingPong = true;
          socket.once('pong', () => { socket.awaitingPong = false; });
          socket.ping();
        }
      }
    }, 25000));
  }
  return { app, server, store, checkAlerts, async close() {
    for (const timer of timers) clearInterval(timer);
    for (const socket of ws.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
    store.close();
  } };
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const { app, server } = makeApp();
  if (process.argv.includes('--dev')) {
    const { createServer: vite } = await import('vite');
    const ui = await vite({ server: { middlewareMode: true, hmr: { server } } });
    app.use(ui.middlewares);
  } else {
    app.use(express.static(resolve('dist'), { index: false, dotfiles: 'deny' }));
    app.get(/.*/, (q, r) => r.sendFile(resolve('dist/index.html')));
  }
  const port = Number(process.env.PORT ?? 5173);
  const host = process.env.HOST ?? '127.0.0.1';
  server.listen(port, host, () => console.log('AgileFlow ready at http://' + host + ':' + port));
}
