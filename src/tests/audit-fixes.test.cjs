const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

// All HTTP/database/filesystem mutations below are isolated; never load .env.local.
process.env.TURSO_DATABASE_URL = 'libsql://audit.invalid';
process.env.TURSO_AUTH_TOKEN = 'isolated-test-token-not-a-credential';
const root = path.resolve(__dirname, '../..');
function loader(overrides = {}) {
  const cache = new Map();
  function load(file) {
    const filename = path.resolve(root, file);
    if (cache.has(filename)) return cache.get(filename).exports;
    const m = new Module(filename, module);
    m.filename = filename;
    m.paths = Module._nodeModulePaths(path.dirname(filename));
    cache.set(filename, m);
    const original = m.require.bind(m);
    m.require = name => {
      const local = name.startsWith('@/') ? path.join(root, 'src', name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(filename), name) : name;
      if (Object.hasOwn(overrides, local)) return overrides[local];
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (path.isAbsolute(local) && fs.existsSync(`${local}.ts`)) return load(`${local}.ts`);
      return original(name);
    };
    m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
    } }).outputText, filename);
    return m.exports;
  }
  return load;
}
const key = name => path.join(root, 'src/lib', name);
const request = (body, method = 'POST', url = 'http://localhost/api/test') => new Request(url, {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

async function harness() {
  const db = new DatabaseSync(':memory:');
  const state = { user: { id: 'actor', role_name: 'ADMIN' }, deleted: [] };
  const auth = { resolveAuthenticatedUser: async () => state.user, getSessionSecret: () => 'isolated-action-token-secret', signSessionToken: () => 'test-session' };
  const overrides = { [key('server-auth')]: auth };
  const load = loader(overrides);
  const sqlResult = stmt => {
    const args = (stmt.args || []).map(arg => arg.type === 'null' ? null : arg.type === 'integer' || arg.type === 'float' ? Number(arg.value) : arg.value);
    const prepared = db.prepare(stmt.sql);
    const rawRows = prepared.all(...args);
    const cols = Object.keys(rawRows[0] || {}).map(name => ({ name }));
    const rows = rawRows.map(row => cols.map(col => {
      const value = row[col.name];
      return value == null ? { type: 'null' } : { type: typeof value === 'number' ? 'integer' : 'text', value: String(value) };
    }));
    const changed = /^\s*(INSERT|UPDATE|DELETE)/i.test(stmt.sql) ? Number(db.prepare('SELECT changes() AS n').get().n) : 0;
    return { cols, rows, affected_row_count: changed };
  };
  global.fetch = async (url, options) => {
    assert.equal(String(url), 'https://audit.invalid/v2/pipeline', 'No real network permitted');
    const body = JSON.parse(options.body);
    const results = body.requests.map(req => {
      if (req.type === 'close') return { type: 'ok', response: { type: 'close' } };
      try {
        if (req.type === 'execute') return { type: 'ok', response: { result: sqlResult(req.stmt) } };
        assert.equal(req.type, 'batch');
        const step_results = [], step_errors = [];
        function matches(condition) {
          if (!condition) return true;
          if (condition.type === 'ok') return Boolean(step_results[condition.step]);
          if (condition.type === 'not') return !matches(condition.cond);
          if (condition.type === 'and') return condition.conds.every(matches);
          throw Error('Unexpected condition');
        }
        for (const step of req.batch.steps) {
          let result = null, error = null;
          if (matches(step.condition)) {
            try { result = sqlResult(step.stmt); } catch (e) { error = { message: e.message }; }
          }
          step_results.push(result); step_errors.push(error);
        }
        return { type: 'ok', response: { result: { step_results, step_errors } } };
      } catch (error) { return { type: 'error', error: { message: error.message } }; }
    });
    return Response.json({ results });
  };
  const turso = load('src/lib/turso.ts');
  assert.equal(await turso.ensureTursoSchema(), true);
  const adapter = load('src/lib/turso-client-adapter.ts');
  const client = adapter.createTursoCompatClient(turso.executeTursoQuery);
  overrides[key('supabase')] = { supabase: client, supabaseAdmin: client };
  return { db, state, overrides, load, turso };
}

function seedUser(db, id, role = 'DESIGNER', pending = false) {
  db.prepare(`INSERT INTO users(id,email,password_hash,full_name,role_id,role_name,is_registered,is_active,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id, `${id}@example.invalid`, pending ? '' : 'legacy-test-password', id, role === 'ADMIN' ? 1 : 4, role, pending ? 0 : 1, pending ? 0 : 1, '2026-01-01');
}
function seedTask(db, id = 'strategic', source = 'ORCA', status = 'REVIEW') {
  db.prepare(`INSERT INTO tasks(id,task_code,client_id,campaign_name,content_type_id,task_source,req_date,due_date,
    created_by,pipeline_type,status_strat,strat_concept_link,attachments) VALUES(?,?,1,'BAU',1,?,'2026-11-01','2026-12-01','actor','STRATEGIC',?,'https://example.invalid/deck','[]')`)
    .run(id, `REQ-2026-${id}`, source, status);
}

test('registration requires a valid single-use invitation and cannot reactivate existing accounts', async () => {
  const h = await harness();
  seedUser(h.db, 'existing', 'ADMIN'); seedUser(h.db, 'pending', 'DESIGNER', true);
  const invite = h.load('src/app/api/auth/invite/route.ts');
  const register = h.load('src/app/api/auth/register/route.ts');
  const data = { email: 'pending@example.invalid', fullName: 'New User', password: 'new-test-password' };
  assert.equal((await register.POST(request(data))).status, 403);
  assert.equal((await invite.POST(request({ userId: 'existing' }))).status, 409);
  const response = await invite.POST(request({ userId: 'pending' }));
  assert.equal(response.status, 200);
  const { token } = await response.json();
  h.state.user = null;
  assert.equal((await register.POST(request({ ...data, token, email: 'existing@example.invalid' }))).status, 403);
  assert.equal((await register.POST(request({ ...data, token: `${token}x` }))).status, 403);
  assert.equal((await register.POST(request({ ...data, token }))).status, 200);
  assert.notEqual((await register.POST(request({ ...data, token }))).status, 200);
  const stored = h.db.prepare('SELECT * FROM users WHERE id=?').get('pending');
  const passwords = h.load('src/lib/password.ts');
  assert.ok(passwords.isPasswordHash(stored.password_hash));
  assert.ok(await passwords.verifyPassword(data.password, stored.password_hash));
  assert.equal(await passwords.verifyPassword('wrong-password', stored.password_hash), false);
  h.db.close();
});

test('login migrates legacy password and accepts hashed password on subsequent login', async () => {
  const h = await harness(); seedUser(h.db, 'login');
  const login = h.load('src/app/api/auth/login/route.ts');
  const credentials = { email: 'login@example.invalid', password: 'legacy-test-password' };
  assert.equal((await login.POST(request({ ...credentials, password: 'wrong' }))).status, 401);
  const response = await login.POST(request(credentials));
  assert.equal(response.status, 200);
  assert.equal('password_hash' in (await response.json()).user, false);
  assert.match(h.db.prepare('SELECT password_hash FROM users WHERE id=?').get('login').password_hash, /^scrypt\$/);
  assert.equal((await login.POST(request(credentials))).status, 200);
  h.db.close();
});

test('database bridge protects existing Admin targets, hashes passwords, and forbids audit upsert', async () => {
  const h = await harness(); seedUser(h.db, 'admin', 'ADMIN'); seedUser(h.db, 'designer');
  h.state.user = { id: 'lead', role_name: 'TEAM_LEAD' };
  const route = h.load('src/app/api/db/route.ts');
  const patch = { table: 'users', op: 'update', values: { password_hash: 'replacement-password' }, filters: [{ type: 'eq', column: 'id', value: 'admin' }] };
  assert.equal((await route.POST(request(patch))).status, 403);
  assert.equal((await route.POST(request({ ...patch, op: 'upsert' }))).status, 403);
  assert.equal((await route.POST(request({ ...patch, filters: [] }))).status, 400);
  assert.equal((await route.POST(request({ table: 'audit_logs', op: 'upsert', values: { id: 'log', action: 'FORGED' } }))).status, 403);
  assert.equal((await route.POST(request({ ...patch, filters: [{ type: 'eq', column: 'id', value: 'designer' }] }))).status, 200);
  assert.match(h.db.prepare('SELECT password_hash FROM users WHERE id=?').get('designer').password_hash, /^scrypt\$/);
  assert.equal(h.db.prepare('SELECT password_hash FROM users WHERE id=?').get('admin').password_hash, 'legacy-test-password');
  // The general task-access behavior was explicitly excluded from this repair.
  seedTask(h.db);
  h.state.user = { id: 'other-designer', role_name: 'DESIGNER' };
  assert.equal((await route.POST(request({ table: 'tasks', op: 'update', values: { notes: 'unchanged access policy' }, filters: [{ type: 'eq', column: 'id', value: 'strategic' }] }))).status, 200);
  h.db.close();
});

test('upload deletion binds ownership to the exact URL and requires receipt for staged files', async () => {
  const h = await harness(); h.state.user = { id: 'owner', role_name: 'DESIGNER' };
  h.overrides.fs = { existsSync: () => true, unlinkSync: filename => h.state.deleted.push(filename) };
  h.overrides[key('store')] = { getTaskAttachments: () => [] };
  h.overrides[key('supabase-store')] = { getTasks: async () => [{ created_by: 'owner', attachments: [{ id: 'own-id', url: '/uploads/tasks/own.png', uploaded_by: 'owner' }] }], getMotionTasks: async () => [] };
  const route = h.load('src/app/api/upload/route.ts');
  const tokens = h.load('src/lib/action-token.ts');
  const malicious = { attachmentId: 'own-id', url: '/uploads/tasks/victim.png', uploadedBy: 'owner' };
  assert.equal((await route.DELETE(request(malicious, 'DELETE'))).status, 403);
  assert.equal(h.state.deleted.length, 0);
  assert.equal((await route.DELETE(request({ ...malicious, url: '/uploads/tasks/own.png' }, 'DELETE'))).status, 200);
  const staged = { attachmentId: 'staged-id', url: '/uploads/tasks/staged.png' };
  const deleteToken = tokens.signActionToken('upload-delete', { ...staged, userId: 'owner' }, 60);
  assert.equal((await route.DELETE(request({ ...staged, deleteToken }, 'DELETE'))).status, 200);
  assert.equal((await route.DELETE(request({ ...staged, url: '/uploads/tasks/victim.png', deleteToken }, 'DELETE'))).status, 403);
  assert.equal(tokens.verifyActionToken(tokens.signActionToken('registration', {}, -1), 'registration'), null);
  h.db.close();
});

test('Strategic approval rolls back failed child writes and retries idempotently', async () => {
  const h = await harness(); seedTask(h.db);
  const { persistStrategicApproval } = h.load('src/lib/strategic-approval.ts');
  h.db.exec(`CREATE TRIGGER fail_child BEFORE INSERT ON tasks WHEN NEW.source_strategic_task_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'injected failure'); END;`);
  await assert.rejects(persistStrategicApproval('strategic', 'actor'));
  assert.equal(h.db.prepare('SELECT status_strat FROM tasks WHERE id=?').get('strategic').status_strat, 'REVIEW');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM audit_logs').get().n, 0);
  h.db.exec('DROP TRIGGER fail_child');
  const first = await persistStrategicApproval('strategic', 'actor');
  assert.equal(first.task.spawned_design_task_id, first.spawnedTask.id);
  assert.equal(first.spawnedTask.pipeline_type, 'GD_MOCKUP');
  assert.equal(first.spawnedTask.strat_concept_link, 'https://example.invalid/deck');
  const repeated = await persistStrategicApproval('strategic', 'actor');
  assert.equal(repeated.spawnedTask.id, first.spawnedTask.id);
  assert.equal(repeated.changed, false);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM audit_logs').get().n, 1);
  const concurrent = await Promise.all([persistStrategicApproval('strategic', 'actor'), persistStrategicApproval('strategic', 'actor')]);
  assert.equal(concurrent[0].spawnedTask.id, concurrent[1].spawnedTask.id);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM tasks WHERE source_strategic_task_id=?').get('strategic').n, 1);
  seedTask(h.db, 'ecommerce', 'ECOMMERCE', 'APPROVED');
  h.db.prepare('UPDATE tasks SET spawned_design_task_id=? WHERE id=?').run('missing-child', 'ecommerce');
  const repaired = await persistStrategicApproval('ecommerce', 'actor');
  assert.equal(repaired.spawnedTask.pipeline_type, 'GD_NON_MOCKUP');
  assert.equal(repaired.spawnedTask.content_type_id, 2);
  assert.equal(repaired.task.spawned_design_task_id, repaired.spawnedTask.id);
  seedTask(h.db, 'pending', 'ORCA', 'PENDING');
  await assert.rejects(persistStrategicApproval('pending', 'actor'));
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM tasks WHERE source_strategic_task_id=?').get('pending').n, 0);
  h.db.close();
});

test('approval endpoint authenticates, validates stage, and does not duplicate follow-up on retry', async () => {
  const h = await harness(); seedTask(h.db);
  let notifications = 0, syncs = 0;
  h.overrides[key('supabase-store')] = { sendNotificationsSafe: async () => { notifications++; } };
  h.overrides[key('google-sheets-outbox')] = {
    buildTaskSyncPayload: () => ({ targetTab: 'Mockup', payload: {} }),
    enqueueGoogleSheetsSync: async () => { syncs++; },
  };
  const route = h.load('src/app/api/tasks/[id]/approve-strategic/route.ts');
  const context = { params: Promise.resolve({ id: 'strategic' }) };
  h.state.user = null;
  assert.equal((await route.POST(request({}), context)).status, 401);
  h.state.user = { id: 'other', role_name: 'DESIGNER' };
  assert.equal((await route.POST(request({}), context)).status, 403);
  h.state.user = { id: 'actor', role_name: 'ADMIN' };
  assert.equal((await route.POST(request({}), context)).status, 200);
  assert.equal((await route.POST(request({}), context)).status, 200);
  assert.equal(notifications, 1); assert.equal(syncs, 1);
  seedTask(h.db, 'pending-endpoint', 'ORCA', 'PENDING');
  assert.equal((await route.POST(request({}), { params: Promise.resolve({ id: 'pending-endpoint' }) })).status, 409);
  seedTask(h.db, 'legacy-strategic');
  h.db.prepare('UPDATE tasks SET pipeline_type=NULL, requires_strategic_concept=1 WHERE id=?').run('legacy-strategic');
  assert.equal((await route.POST(request({}), { params: Promise.resolve({ id: 'legacy-strategic' }) })).status, 200);
  h.db.close();
});

test('parent/audit write failure also rolls back child creation', async () => {
  const h = await harness(); seedTask(h.db);
  const { persistStrategicApproval } = h.load('src/lib/strategic-approval.ts');
  h.db.exec(`CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'injected failure'); END;`);
  await assert.rejects(persistStrategicApproval('strategic', 'actor'));
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM tasks').get().n, 1);
  assert.equal(h.db.prepare('SELECT status_strat FROM tasks WHERE id=?').get('strategic').status_strat, 'REVIEW');
  h.db.close();
});

test('sync rate limiter returns 429 after ten requests in a minute', async () => {
  const h = await harness(); let retries = 0;
  h.overrides[key('google-sheets-outbox')] = { retryFailedOutboxItem: async () => { retries++; } };
  h.overrides[key('google-sheets-server')] = {};
  const route = h.load('src/app/api/campaign/sync/route.ts');
  for (let i = 0; i < 10; i++) assert.equal((await route.POST(request({ action: 'RETRY_ITEM', itemId: 'test' }))).status, 200);
  assert.equal((await route.POST(request({ action: 'RETRY_ITEM', itemId: 'test' }))).status, 429);
  assert.equal(retries, 10);
  h.db.close();
});
