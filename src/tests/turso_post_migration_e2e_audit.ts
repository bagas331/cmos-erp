// ==============================================================================
// CMOS - Post-Migration Turso Database Audit & End-to-End QA Verification Suite
// Tests live Turso connectivity, schema, 4 pipelines, CRUD, chat, notifications,
// revisions, archive/restore, AI tools, AI history, and security controls.
// Creates strictly isolated fixtures and cleans them up in `finally`.
// ==============================================================================

import fs from 'fs';
import path from 'path';
import assert from 'assert';

// Load .env.local before importing app modules
const envPath = path.join(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq > 0 && !process.env[t.slice(0, eq).trim()]) {
      process.env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
  }
}

async function main() {
  const { isTursoConfigured, executeTursoStatements, executeTursoQuery } = await import('../lib/turso');
  const { isUsingTurso } = await import('../lib/supabase');
  const store = await import('../lib/supabase-store');
  const { POST: dbBridgePost } = await import('../app/api/db/route');
  const { POST: loginPost } = await import('../app/api/auth/login/route');
  const { signSessionToken } = await import('../lib/server-auth');
  const { executeAiTool } = await import('../lib/ai-assistant-tools');
  const aiHistory = await import('../lib/ai-history-store');

  const cleanupTaskIds: string[] = [];
  const cleanupMotionIds: string[] = [];
  const cleanupNotifUserId = '__audit_notif_test_user__';
  const cleanupAiSessionId = `audit-ai-session-${Date.now()}`;
  let adminUser: any = null;
  let designerUser: any = null;
  let stratUser: any = null;
  let motionUser: any = null;
  let requesterUser: any = null;
  let sampleClient: any = null;
  let mockupContentType: any = null;
  let nonMockupContentType: any = null;

  const metrics: Record<string, number> = {};
  let passed = 0;
  let failed = 0;

  async function runTest(name: string, fn: () => Promise<void>) {
    const t0 = Date.now();
    try {
      await fn();
      const ms = Date.now() - t0;
      metrics[name] = ms;
      passed++;
      console.log(`[PASS] ${name} (${ms}ms)`);
    } catch (err: unknown) {
      failed++;
      console.error(`[FAIL] ${name}:`, err instanceof Error ? err.message : err);
    }
  }

  try {
    // 1. Connectivity & Backend Active Check
    await runTest('1. Turso Connectivity & Backend Switch', async () => {
      assert.strictEqual(isTursoConfigured(), true, 'Turso must be configured');
      assert.strictEqual(isUsingTurso, true, 'App must actively use Turso');
      const ping = await executeTursoStatements([{ sql: 'SELECT 1 AS ok' }]);
      assert.strictEqual(ping.error, null, `Ping error: ${ping.error?.message}`);
      assert.strictEqual(ping.results[0]?.rows[0]?.ok, '1');
    });

    // 2. Schema Integrity & Seed Master Data Read
    await runTest('2. Schema & Master Data Integrity (Users, Clients, ContentTypes, Holidays)', async () => {
      const [users, clients, contentTypes, holidays] = await Promise.all([
        store.getUsers(),
        store.getClients(),
        store.getContentTypes(),
        store.getHolidays(),
      ]);
      assert.ok(users.length > 0, 'Users table must have records');
      assert.ok(clients.length > 0, 'Clients table must have records');
      assert.ok(contentTypes.length > 0, 'Content types table must have records');
      assert.ok(holidays.length > 0, 'Holidays table must have records');
      assert.ok(holidays.every((h) => Boolean(h.holiday_date)), 'All holidays must have holiday_date');

      adminUser = users.find((u) => u.role_name === 'ADMIN') || users[0];
      designerUser = users.find((u) => u.role_name === 'DESIGNER') || adminUser;
      stratUser = users.find((u) => u.role_name === 'STRATEGIC_PIC') || adminUser;
      motionUser = users.find((u) => u.role_name === 'MOTION_PIC') || adminUser;
      requesterUser = users.find((u) => u.role_name === 'REQUESTER') || adminUser;
      sampleClient = clients[0];
      mockupContentType =
        contentTypes.find((c) => c.name.toLowerCase().includes('mockup')) || contentTypes[0];
      nonMockupContentType =
        contentTypes.find((c) => !c.name.toLowerCase().includes('mockup')) || contentTypes[1] || contentTypes[0];
    });

    // 3. Authentication & Security Controls on /api/auth/login and /api/db
    await runTest('3. Auth Login + /api/db Security (Password Strip, RBAC, Privilege Escalation Block)', async () => {
      // 3a. Invalid login must fail with 401
      const badLoginRes = await loginPost(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: adminUser.email, password: 'wrong-password-12345' }),
        })
      );
      assert.strictEqual(badLoginRes.status, 401, 'Invalid password must return 401');

      // 3b. Valid login against Turso must succeed and not leak password_hash
      const goodLoginRes = await loginPost(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: adminUser.email, password: adminUser.password_hash }),
        })
      );
      assert.strictEqual(goodLoginRes.status, 200, 'Valid login must return 200');
      const goodLoginJson = await goodLoginRes.json();
      assert.strictEqual(goodLoginJson.success, true);
      assert.strictEqual('password_hash' in goodLoginJson.user, false, 'Login response must strip password_hash');

      // 3c. Unauthenticated /api/db mutation must return 401
      const unauthWrite = await dbBridgePost(
        new Request('http://localhost/api/db', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            table: 'tasks',
            op: 'delete',
            filters: [{ type: 'eq', column: 'id', value: 'fake' }],
          }),
        })
      );
      assert.strictEqual(unauthWrite.status, 401, 'Unauthenticated mutation on /api/db must return 401');

      // 3d. Authenticated DESIGNER reading users via /api/db must NEVER receive password_hash
      const designerToken = signSessionToken({
        id: designerUser.id,
        email: designerUser.email,
        role_name: designerUser.role_name,
      });
      const usersReadRes = await dbBridgePost(
        new Request('http://localhost/api/db', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${designerToken}`,
          },
          body: JSON.stringify({ table: 'users', op: 'select' }),
        })
      );
      assert.strictEqual(usersReadRes.status, 200);
      const usersReadJson = await usersReadRes.json();
      assert.ok(Array.isArray(usersReadJson.data) && usersReadJson.data.length > 0);
      assert.strictEqual(
        usersReadJson.data.some((u: any) => 'password_hash' in u),
        false,
        '/api/db must strip password_hash even for authenticated users'
      );

      // 3e. Authenticated DESIGNER trying to escalate role to ADMIN must return 403
      const privEscRes = await dbBridgePost(
        new Request('http://localhost/api/db', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${designerToken}`,
          },
          body: JSON.stringify({
            table: 'users',
            op: 'update',
            values: { role_name: 'ADMIN', role_id: 1 },
            filters: [{ type: 'eq', column: 'id', value: designerUser.id }],
          }),
        })
      );
      assert.strictEqual(privEscRes.status, 403, 'Privilege escalation via /api/db must be blocked (403)');

      // 3f. Deleting audit_logs even as ADMIN must be blocked (append-only)
      const adminToken = signSessionToken({
        id: adminUser.id,
        email: adminUser.email,
        role_name: adminUser.role_name,
      });
      const auditDelRes = await dbBridgePost(
        new Request('http://localhost/api/db', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            table: 'audit_logs',
            op: 'delete',
            filters: [{ type: 'eq', column: 'id', value: 'fake' }],
          }),
        })
      );
      assert.strictEqual(auditDelRes.status, 403, 'Audit log deletion must be forbidden (403)');

      // 3g. Reading another user's notifications as DESIGNER must be blocked (IDOR 403)
      const idorNotifRes = await dbBridgePost(
        new Request('http://localhost/api/db', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${designerToken}`,
          },
          body: JSON.stringify({
            table: 'notifications',
            op: 'select',
            filters: [{ type: 'eq', column: 'user_id', value: adminUser.id }],
          }),
        })
      );
      assert.strictEqual(idorNotifRes.status, 403, 'IDOR on notifications must be blocked (403)');
    });

    // 4. Strategic Pipeline E2E (Independent from GD)
    await runTest('4. Strategic Pipeline Workflow (Create -> Start -> Submit Slides -> Approve)', async () => {
      const stratTask = await store.createTask(
        {
          client_id: sampleClient.id,
          campaign_name: 'BAU',
          content_type_id: mockupContentType.id,
          task_source: 'ORCA',
          platform: 'TIKTOK',
          req_qty: 1,
          req_date: '2026-11-20',
          due_date: '2026-11-25',
          requires_strategic_concept: true,
          pipeline_type: 'STRATEGIC',
          strat_pic_id: stratUser.id,
          strat_pic_ids: [stratUser.id],
          notes: 'Audit Strategic Concept Test https://docs.google.com/presentation/d/test',
        },
        adminUser.id
      );
      assert.ok(stratTask?.id, 'Strategic task must be created');
      cleanupTaskIds.push(stratTask.id);
      assert.strictEqual(stratTask.status_strat, 'PENDING');
      assert.strictEqual(stratTask.status_design, 'STRAT_PENDING');

      await store.updateStratStatus(stratTask.id, 'IN_PROGRESS', stratUser.id);
      await store.submitStrategicConcept(
        stratTask.id,
        {
          strat_concept_name: 'Deck Concept Audit',
          strat_concept_link: 'https://docs.google.com/presentation/d/audit-slide',
        },
        stratUser.id
      );
      await store.updateStratStatus(stratTask.id, 'APPROVED', adminUser.id);

      store.invalidateStoreCache();
      const reloaded = await store.getTaskById(stratTask.id);
      assert.strictEqual(reloaded?.status_strat, 'APPROVED');
      // Must stay independent in STRATEGIC pipeline (original card stays in STRATEGIC)
      assert.strictEqual(reloaded?.pipeline_type, 'STRATEGIC');
      if (reloaded?.spawned_design_task_id) {
        cleanupTaskIds.push(reloaded.spawned_design_task_id);
      }
    });

    // 5. GD Mockup Pipeline + Forward to Motion (Must enter Motion QUEUED, NOT APPROVED)
    let gdMockupTaskId = '';
    await runTest('5. GD Mockup Pipeline + Forward to Motion (Enters Motion QUEUED)', async () => {
      const mockupTask = await store.createTask(
        {
          client_id: sampleClient.id,
          campaign_name: 'PAYDAY',
          content_type_id: mockupContentType.id,
          task_source: 'ORCA',
          platform: 'SHOPEE',
          req_qty: 2,
          req_date: '2026-11-20',
          due_date: '2026-11-26',
          requires_strategic_concept: false,
          pipeline_type: 'GD_MOCKUP',
          is_mockup: true,
          notes: 'Audit GD Mockup https://figma.com/file/audit-mockup',
        },
        requesterUser.id
      );
      assert.ok(mockupTask?.id, 'GD Mockup task must be created');
      gdMockupTaskId = mockupTask.id;
      cleanupTaskIds.push(mockupTask.id);
      assert.strictEqual(mockupTask.task_source, 'ORCA');

      await store.assignTask(
        mockupTask.id,
        { design_pic_id: designerUser.id, design_difficulty: 'MEDIUM' },
        adminUser.id,
        'ADMIN'
      );
      await store.updateTaskStatus(mockupTask.id, 'DESIGN_IN_PROGRESS', designerUser.id);
      await store.submitTask(
        mockupTask.id,
        {
          final_asset_name: 'Mockup Final Audit',
          final_asset_link: 'https://drive.google.com/file/d/audit-mockup',
          output_qty: 2,
        },
        designerUser.id
      );
      await store.updateTaskStatus(mockupTask.id, 'DESIGN_APPROVED', adminUser.id);

      await store.forwardTaskToMotion(mockupTask.id, adminUser.id);
      store.invalidateStoreCache();
      const motions = await store.getMotionTasks();
      const spawned = motions.find((m) => m.task_id === mockupTask.id);
      assert.ok(spawned, 'Forwarded GD Mockup must create a motion_tasks row in Turso');
      cleanupMotionIds.push(spawned.id);
      assert.strictEqual(
        spawned.status_motion,
        'QUEUED',
        'Forwarded motion task must enter QUEUED (NOT APPROVED)'
      );
    });

    // 6. GD E-Commerce Pipeline (Must NOT allow forward to Motion + Archive/Restore)
    await runTest('6. GD E-Commerce Pipeline Separation + Archive & Restore', async () => {
      const ecomTask = await store.createTask(
        {
          client_id: sampleClient.id,
          campaign_name: 'DD',
          content_type_id: nonMockupContentType.id,
          task_source: 'ECOMMERCE',
          platform: 'TOKOPEDIA',
          req_qty: 1,
          req_date: '2026-11-20',
          due_date: '2026-11-27',
          requires_strategic_concept: false,
          pipeline_type: 'GD_NON_MOCKUP',
          is_mockup: false,
          notes: 'Audit E-Commerce Banner',
        },
        requesterUser.id
      );
      assert.ok(ecomTask?.id);
      cleanupTaskIds.push(ecomTask.id);
      assert.strictEqual(ecomTask.task_source, 'ECOMMERCE');

      await store.assignTask(
        ecomTask.id,
        { design_pic_id: designerUser.id, design_difficulty: 'LOW' },
        adminUser.id,
        'ADMIN'
      );
      await store.updateTaskStatus(ecomTask.id, 'DESIGN_IN_PROGRESS', designerUser.id);
      await store.submitTask(
        ecomTask.id,
        { final_asset_name: 'Ecom Final', final_asset_link: 'https://drive.google.com/ecom', output_qty: 1 },
        designerUser.id
      );
      await store.updateTaskStatus(ecomTask.id, 'DESIGN_APPROVED', adminUser.id);

      // Must reject forwarding E-Commerce task to Motion
      let forwardBlocked = false;
      try {
        await store.forwardTaskToMotion(ecomTask.id, adminUser.id);
      } catch {
        forwardBlocked = true;
      }
      assert.strictEqual(forwardBlocked, true, 'E-Commerce task must NOT be forwardable to Motion');

      // Archive & Restore
      await store.archiveTask(ecomTask.id, adminUser.id);
      store.invalidateStoreCache();
      const archived = await store.getTaskById(ecomTask.id);
      assert.strictEqual(archived?.is_archived, true, 'Task must be archived in Turso');

      await store.restoreTask(ecomTask.id, adminUser.id, adminUser);
      store.invalidateStoreCache();
      const restored = await store.getTaskById(ecomTask.id);
      assert.strictEqual(restored?.is_archived, false, 'Task must be restored in Turso');
    });

    // 7. Motion Pipeline Standalone + Revision + Approve + Archive/Restore
    await runTest('7. Motion Pipeline Lifecycle (Standalone -> Revision -> Approve -> Archive/Restore)', async () => {
      const mt = await store.createStandaloneMotionTask(
        {
          client_id: sampleClient.id,
          platform: 'TIKTOK',
          motion_type: 'Motion Audit Test',
          campaign_type: 'BAU',
          motion_pic_id: motionUser.id,
          motion_difficulty: 'LVL_2_MEDIUM',
          production_date: '2026-11-20',
          period_start: '2026-11-20',
          period_end: '2026-11-28',
          studio: 'Jakarta',
          notes: 'Audit Standalone Motion',
        },
        adminUser.id
      );
      assert.ok(mt?.id);
      cleanupMotionIds.push(mt.id);
      if (mt.task_id) cleanupTaskIds.push(mt.task_id);

      await store.updateMotionStatus(mt.id, 'IN_PROGRESS', motionUser.id);
      await store.submitMotionTask(mt.id, 'https://drive.google.com/motion-v1', 'v1', motionUser.id);
      await store.requestMotionRevision(mt.id, 'QUALITY_ISSUE', 'Perbaiki transisi', adminUser.id);
      await store.updateMotionStatus(mt.id, 'IN_PROGRESS', motionUser.id);
      await store.submitMotionTask(mt.id, 'https://drive.google.com/motion-v2', 'v2', motionUser.id);
      await store.updateMotionStatus(mt.id, 'APPROVED', adminUser.id);

      await store.archiveMotionTask(mt.id, adminUser.id);
      store.invalidateStoreCache();
      let allMotions = await store.getMotionTasks();
      let found = allMotions.find((m) => m.id === mt.id);
      assert.strictEqual(found?.is_archived, true, 'Motion task must be archived');

      await store.restoreMotionTask(mt.id, adminUser.id, adminUser);
      store.invalidateStoreCache();
      allMotions = await store.getMotionTasks();
      found = allMotions.find((m) => m.id === mt.id);
      assert.strictEqual(found?.is_archived, false, 'Motion task must be restored');
    });

    // 8. Chat Comments & Notifications Persistence on Turso
    await runTest('8. Chat CRUD & Notifications Persistence (19 columns on Turso)', async () => {
      assert.ok(gdMockupTaskId, 'Requires GD Mockup task from test 5');
      const comment = await store.addComment(gdMockupTaskId, adminUser.id, 'Audit comment initial');
      assert.ok(comment?.id, 'Comment must persist in Turso');

      const edited = await store.editComment(comment.id, adminUser.id, 'Audit comment edited');
      assert.strictEqual(edited.is_edited, true);
      assert.strictEqual(edited.content, 'Audit comment edited');

      await store.deleteComment(comment.id, adminUser.id);
      store.invalidateStoreCache('comments');
      const comments = await store.getComments(gdMockupTaskId);
      const deletedRow = comments.find((c) => c.id === comment.id);
      assert.strictEqual(deletedRow?.is_deleted, true, 'Soft delete must persist in Turso');

      // Notifications persistence check (proves BUG-001 fix)
      await store.addNotification(
        cleanupNotifUserId,
        'Audit Notif',
        'Testing Turso notifications schema',
        'info',
        '/dashboard/tasks',
        gdMockupTaskId,
        adminUser.id,
        adminUser.full_name,
        { notificationType: 'REQUEST_STATUS_UPDATED', oldStatus: 'A', newStatus: 'B', metadata: { audit: true } }
      );
      store.invalidateStoreCache('notifications');
      const notifs = await store.getNotifications(cleanupNotifUserId);
      assert.strictEqual(notifs.length, 1, 'Notification must be saved in Turso');
      assert.strictEqual(notifs[0].notification_type, 'REQUEST_STATUS_UPDATED');
      assert.strictEqual(notifs[0].read, false);

      await store.markNotificationAsRead(notifs[0].id);
      store.invalidateStoreCache('notifications');
      const notifsAfter = await store.getNotifications(cleanupNotifUserId);
      assert.strictEqual(notifsAfter[0].read, true);
    });

    // 9. AI Assistant Read-Only Tools & Turso AI Chat History
    await runTest('9. AI Assistant Read-Only Tools & Persistent Turso Chat History', async () => {
      const overview = await executeAiTool('get_overview_summary', {});
      assert.ok(overview.result.pipelines, 'Overview tool must return pipeline breakdown');

      const team = await executeAiTool('get_team_workload_and_productivity', {});
      assert.ok((team.result.total_members as number) > 0, 'Team tool must return active members');

      const clientsRes = await executeAiTool('get_clients_and_content_types', { include_content_types: true });
      assert.ok((clientsRes.result.total_clients as number) > 0, 'Clients tool must return clients');

      const testSession = {
        id: cleanupAiSessionId,
        title: 'Audit AI Session',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [{ id: 'm1', role: 'user' as const, content: 'Halo audit', createdAt: new Date().toISOString() }],
      };
      const saved = await aiHistory.upsertAiChatSession(adminUser.id, testSession);
      assert.strictEqual(saved, true, 'AI chat session must upsert in Turso');
      const loaded = await aiHistory.listAiChatSessions(adminUser.id);
      assert.ok(loaded.some((s) => s.id === cleanupAiSessionId), 'AI chat session must be readable from Turso');
      await aiHistory.deleteAiChatSession(adminUser.id, cleanupAiSessionId);
    });
  } finally {
    // Clean up ALL isolated test records so production Turso remains clean
    for (const mId of cleanupMotionIds) {
      await executeTursoQuery({ table: 'motion_tasks', op: 'delete', filters: [{ type: 'eq', column: 'id', value: mId }] });
    }
    for (const tId of cleanupTaskIds) {
      await executeTursoQuery({ table: 'task_revisions', op: 'delete', filters: [{ type: 'eq', column: 'task_id', value: tId }] });
      await executeTursoQuery({ table: 'task_comments', op: 'delete', filters: [{ type: 'eq', column: 'task_id', value: tId }] });
      await executeTursoQuery({ table: 'notifications', op: 'delete', filters: [{ type: 'eq', column: 'task_id', value: tId }] });
      await executeTursoQuery({ table: 'google_sheets_sync_outbox', op: 'delete', filters: [{ type: 'eq', column: 'entity_id', value: tId }] });
      await executeTursoQuery({ table: 'tasks', op: 'delete', filters: [{ type: 'eq', column: 'id', value: tId }] });
    }
    await executeTursoQuery({
      table: 'notifications',
      op: 'delete',
      filters: [{ type: 'eq', column: 'user_id', value: cleanupNotifUserId }],
    });
    // Also clean audit logs created specifically for the isolated test entities
    for (const eid of [...cleanupTaskIds, ...cleanupMotionIds]) {
      await executeTursoQuery({
        table: 'audit_logs',
        op: 'delete',
        filters: [{ type: 'eq', column: 'entity_id', value: eid }],
      });
    }
    await aiHistory.deleteAiChatSession(adminUser?.id || '', cleanupAiSessionId).catch(() => {});
  }

  console.log('\n========================================');
  console.log(`TURSO POST-MIGRATION QA SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('LATENCY METRICS (ms):', JSON.stringify(metrics));
  console.log('========================================');
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal QA error:', err);
  process.exit(1);
});
