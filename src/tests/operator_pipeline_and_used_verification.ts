import assert from 'assert';
import {
  getOperatorTaskItems,
  updateOperatorTaskStatus,
  getTasks,
  getMotionTasks,
  getTaskWithRelations,
  getUsers,
  resetStore,
  createTask,
  createStandaloneMotionTask,
  updateTaskStatus,
  updateMotionStatus,
  updateTaskDueDate,
  assignOperatorToTask,
  archiveTask,
  archiveMotionTask,
  forwardTaskToMotion,
  undoMotionToMockup
} from '../lib/store';
import {
  GD_MOCKUP_KANBAN_COLUMNS,
  GD_NON_MOCKUP_KANBAN_COLUMNS,
  MOTION_KANBAN_COLUMNS
} from '../lib/constants';
import {
  canUserMarkAssetUsed,
  isAssetMarkedUsed,
  getApprovedCardKanbanBucket,
  getCalendarWeekKey,
  getCreativeTaskAeDate,
  getMotionTaskAeDate
} from '../lib/archive-engine';
import { canForwardToMotion, canUserUndoMotionToMockup, filterTasksByPipeline, validateStageTransition } from '../lib/pipeline-router';
import {
  canAccessOperatorMonitoring,
  computeOperatorMonitoringStats,
  filterOperatorMonitoringItems,
  getOperatorItemAeDateAndWeek,
  getOperatorItemPipeline,
  isOperatorItemUsed
} from '../lib/operator-monitoring';
import { packOperatorMetaIntoNotes, extractOperatorMetaFromNotes } from '../lib/supabase-store';

async function testOperatorPipelineAndUsedVerification() {
  console.log('[TEST] Starting Operator Pipeline & Used Confirmation Verification...');
  resetStore();

  const users = getUsers();
  const admin = users.find(u => u.role_name === 'ADMIN')!;
  const operator = users.find(u => u.role_name === 'OPERATOR')!;
  const designer = users.find(u => u.role_name === 'DESIGNER')!;
  const motionPic = users.find(u => u.role_name === 'MOTION_PIC')!;

  assert.ok(admin, 'Admin user must exist');
  assert.ok(operator, 'Operator user must exist');

  // 1. Setup a GD Mockup Task and advance it to DESIGN_APPROVED
  console.log('1. Setting up GD Mockup task in DESIGN_APPROVED...');
  const gdMockup = createTask({
    campaign_name: 'Super PayDay 11.11',
    client_id: 1,
    content_type_id: 1,
    platform: 'TIKTOK',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-11-01',
    due_date: '2026-11-05',
    notes: 'Banner promo diskon live tiktok'
  }, admin.id);

  // Transition through workflow to DESIGN_APPROVED
  updateTaskStatus(gdMockup.id, 'DESIGN_ASSIGNED', admin.id, designer.id);
  updateTaskStatus(gdMockup.id, 'DESIGN_IN_PROGRESS', designer.id);
  updateTaskStatus(gdMockup.id, 'DESIGN_APPROVED', admin.id);

  // 2. Setup a Standalone Motion Task and advance it to APPROVED
  console.log('2. Setting up Motion Task in APPROVED...');
  const motionTask = createStandaloneMotionTask({
    request_name: 'Motion Teaser PayDay',
    client_id: 1,
    content_type_id: 1,
    campaign_name: 'PayDay',
    output_duration_sec: 15,
    motion_difficulty: 'LVL_1_SIMPLE',
    aspect_ratio: '9:16',
    due_date: '2026-11-05',
    notes: 'Video teaser 15s'
  }, admin.id);

  updateMotionStatus(motionTask.id, 'APPROVED', admin.id);

  // 3. Verify getOperatorTaskItems aggregates both items in READY status
  console.log('3. Verifying getOperatorTaskItems aggregation & READY status...');
  const initialItems = getOperatorTaskItems();
  const foundGd = initialItems.find(i => i.id === gdMockup.id);
  const foundMotion = initialItems.find(i => i.id === motionTask.id);

  assert.ok(foundGd, 'GD Mockup task must be included in Operator items');
  assert.strictEqual(foundGd.operator_status, 'READY', 'Initial operator status must be READY');
  assert.strictEqual(foundGd.source_type, 'GRAPHIC_DESIGN');

  assert.ok(foundMotion, 'Motion task must be included in Operator items');
  assert.strictEqual(foundMotion.operator_status, 'READY', 'Initial operator status must be READY');
  assert.strictEqual(foundMotion.source_type, 'MOTION');
  console.log('[PASS] Both GD and Motion tasks aggregated in READY status');

  // 4. Test Transition to IN_USE
  console.log('4. Testing transition to IN_USE...');
  updateOperatorTaskStatus(
    gdMockup.id,
    'GRAPHIC_DESIGN',
    'IN_USE',
    operator.id,
    undefined,
    undefined,
    operator.id
  );

  const itemsAfterInUse = getOperatorTaskItems();
  const gdInUse = itemsAfterInUse.find(i => i.id === gdMockup.id)!;
  assert.strictEqual(gdInUse.operator_status, 'IN_USE', 'Status must be updated to IN_USE');
  assert.strictEqual(gdInUse.operator_id, operator.id, 'operator_id must match');
  console.log('[PASS] Transition to IN_USE verified');

  // 5. Test Confirmation to USED with metadata
  console.log('5. Testing confirmation to USED with operator, timestamp, and notes...');
  const usedTimestamp = '2026-11-04T20:00:00.000Z';
  const sessionNotes = '[Platform: TIKTOK] Live streaming sesi malam bersama Host Dina diskon 50%';

  updateOperatorTaskStatus(
    gdMockup.id,
    'GRAPHIC_DESIGN',
    'USED',
    operator.id,
    sessionNotes,
    usedTimestamp,
    operator.id
  );

  const itemsAfterUsed = getOperatorTaskItems();
  const gdUsed = itemsAfterUsed.find(i => i.id === gdMockup.id)!;
  assert.strictEqual(gdUsed.operator_status, 'USED', 'Status must be USED');
  assert.strictEqual(gdUsed.operator_id, operator.id);
  assert.strictEqual(gdUsed.used_at, usedTimestamp);
  assert.strictEqual(gdUsed.usage_notes, sessionNotes);

  // Check that the underlying task was set to TASK_CLOSED
  const rawTasks = getTasks();
  const closedTask = rawTasks.find(t => t.id === gdMockup.id)!;
  assert.strictEqual(closedTask.status_design, 'TASK_CLOSED', 'Underlying task status must be TASK_CLOSED');
  console.log('[PASS] GD Mockup successfully confirmed as USED and closed');

  // 6. Test Motion Confirmation to USED
  console.log('6. Testing Motion task confirmation to USED...');
  updateOperatorTaskStatus(
    motionTask.id,
    'MOTION',
    'USED',
    operator.id,
    'Video teaser diputar saat bumper opening live stream',
    usedTimestamp,
    operator.id
  );

  const motionAfterUsed = getOperatorTaskItems().find(i => i.id === motionTask.id)!;
  assert.strictEqual(motionAfterUsed.operator_status, 'USED', 'Motion operator_status must be USED');
  assert.strictEqual(motionAfterUsed.used_at, usedTimestamp);

  const rawMotions = getMotionTasks();
  const completedMotion = rawMotions.find(m => m.id === motionTask.id)!;
  assert.strictEqual(completedMotion.status_motion, 'COMPLETED', 'Underlying motion task status must be COMPLETED');
  console.log('[PASS] Motion task successfully confirmed as USED and COMPLETED');

  // 7. Test Rollback to READY
  console.log('7. Testing Rollback from USED to READY...');
  updateOperatorTaskStatus(
    gdMockup.id,
    'GRAPHIC_DESIGN',
    'READY',
    undefined,
    undefined,
    undefined,
    admin.id
  );

  const gdRolledBack = getOperatorTaskItems().find(i => i.id === gdMockup.id)!;
  assert.strictEqual(gdRolledBack.operator_status, 'READY', 'Status should rollback to READY');
  assert.strictEqual(gdRolledBack.used_at, null, 'used_at should be cleared');

  const rawRolledBackTask = getTasks().find(t => t.id === gdMockup.id)!;
  assert.strictEqual(rawRolledBackTask.status_design, 'DESIGN_APPROVED', 'Underlying task should restore to DESIGN_APPROVED');
  console.log('[PASS] Rollback from USED to READY verified successfully');

  // 8. Verify GD_NON_MOCKUP_KANBAN_COLUMNS Weekly (W1-W4) & updateTaskDueDate
  console.log('8. Verifying GD E-Commerce Weekly (W1-W4) columns & updateTaskDueDate...');
  const ecomWeeklyCols = GD_NON_MOCKUP_KANBAN_COLUMNS.filter(c => c.isWeekly);
  assert.strictEqual(ecomWeeklyCols.length, 4, 'GD_NON_MOCKUP_KANBAN_COLUMNS must have 4 Weekly columns (W1-W4)');
  assert.deepStrictEqual(
    ecomWeeklyCols.map(c => c.status),
    ['W1', 'W2', 'W3', 'W4'],
    'Weekly columns must be W1, W2, W3, W4'
  );
  const motionWeeklyCols = MOTION_KANBAN_COLUMNS.filter(c => c.isWeekly);
  assert.strictEqual(motionWeeklyCols.length, 4, 'MOTION_KANBAN_COLUMNS must have 4 Weekly columns');

  const ecomTask = createTask({
    campaign_name: 'PAYDAY',
    client_id: 1,
    content_type_id: 1,
    platform: 'SHOPEE',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-11-01',
    due_date: '2026-11-03',
    notes: 'Banner toko e-commerce',
    active_pipeline: 'GD_NON_MOCKUP'
  }, admin.id);
  updateTaskStatus(ecomTask.id, 'DESIGN_ASSIGNED', admin.id, designer.id);
  updateTaskStatus(ecomTask.id, 'DESIGN_IN_PROGRESS', designer.id);
  updateTaskStatus(ecomTask.id, 'DESIGN_APPROVED', admin.id);

  // Move to W2 (2026-11-11)
  updateTaskDueDate(ecomTask.id, '2026-11-11', admin.id);
  const updatedEcomTask = getTasks().find(t => t.id === ecomTask.id)!;
  assert.strictEqual(updatedEcomTask.due_date, '2026-11-11', 'due_date must be updated for Weekly column reschedule');
  console.log('[PASS] GD E-Commerce Weekly (W1-W4) columns and due_date reschedule verified');

  // 9. Verify Handover to Operator on GD E-Commerce Pipeline (assignOperatorToTask)
  console.log('9. Verifying Handover to Operator on GD E-Commerce Pipeline (assignOperatorToTask)...');
  assignOperatorToTask(ecomTask.id, operator.id, admin.id);
  const handedOverEcom = getTasks().find(t => t.id === ecomTask.id)!;
  assert.strictEqual(handedOverEcom.status_design, 'TASK_CLOSED', 'Handover must set status_design to TASK_CLOSED');
  assert.strictEqual(handedOverEcom.operator_id, operator.id, 'Handover must set operator_id');
  assert.strictEqual(handedOverEcom.operator_status, 'READY', 'Handover must initialize operator_status to READY');
  console.log('[PASS] Handover to Operator on GD E-Commerce Pipeline verified');

  // 10. Verify Manual Archive on GD E-Commerce & Motion Pipelines (archiveTask & archiveMotionTask)
  console.log('10. Verifying Manual Archive (archiveTask & archiveMotionTask)...');
  archiveTask(ecomTask.id, admin.id);
  const archivedEcom = getTasks().find(t => t.id === ecomTask.id)!;
  assert.strictEqual(archivedEcom.is_archived, true, 'archiveTask must set is_archived = true');
  assert.ok(archivedEcom.archived_at, 'archiveTask must set archived_at');
  assert.ok(archivedEcom.archive_period, 'archiveTask must set archive_period');

  archiveMotionTask(motionTask.id, admin.id);
  const archivedMotion = getMotionTasks().find(m => m.id === motionTask.id)!;
  assert.strictEqual(archivedMotion.is_archived, true, 'archiveMotionTask must set is_archived = true');
  assert.ok(archivedMotion.archived_at, 'archiveMotionTask must set archived_at');
  assert.ok(archivedMotion.archive_period, 'archiveMotionTask must set archive_period');
  console.log('[PASS] Manual Archive for GD E-Commerce and Motion Pipelines verified');

  // 11. Verify Supabase Operator Meta Packing/Unpacking in Notes (for Drag-and-Drop Persistence)
  console.log('11. Verifying Supabase Operator Meta packing/unpacking in notes...');
  const packedInUse = packOperatorMetaIntoNotes('Brief banner promo', {
    operator_status: 'IN_USE',
    operator_id: operator.id,
    used_at: null,
    used_by: null,
    usage_notes: null
  });
  const unpackedInUse = extractOperatorMetaFromNotes(packedInUse);
  assert.strictEqual(unpackedInUse.cleanNotes, 'Brief banner promo', 'cleanNotes must strip CMOMS_OP_META tag');
  assert.strictEqual(unpackedInUse.meta.operator_status, 'IN_USE', 'unpacked operator_status must be IN_USE');
  assert.strictEqual(unpackedInUse.meta.operator_id, operator.id, 'unpacked operator_id must match');
  console.log('[PASS] Supabase Operator Meta packing/unpacking verified');

  // 12. Verify Operator/Admin-only "Pakai" RBAC, AE-date Weekly Routing across Mockup, E-Commerce & Motion, and Non-Disruptive Inter-Pipeline Handovers
  console.log('12. Verifying Pakai/USED RBAC, AE-date Weekly routing (Mockup, E-Commerce, Motion), & Handover isolation...');

  // 12a. GD_MOCKUP_KANBAN_COLUMNS must also include W1-W4 weekly columns
  const mockupWeeklyCols = GD_MOCKUP_KANBAN_COLUMNS.filter(c => c.isWeekly);
  assert.strictEqual(mockupWeeklyCols.length, 4, 'GD_MOCKUP_KANBAN_COLUMNS must have 4 Weekly columns (W1-W4)');
  assert.deepStrictEqual(
    mockupWeeklyCols.map(c => c.status),
    ['W1', 'W2', 'W3', 'W4'],
    'GD Mockup Weekly columns must be W1, W2, W3, W4'
  );

  // 12b. Only OPERATOR and ADMIN can use "Pakai"
  assert.strictEqual(canUserMarkAssetUsed('OPERATOR'), true, 'OPERATOR must be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('ADMIN'), true, 'ADMIN must be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('DESIGNER'), false, 'DESIGNER must NOT be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('MOTION_PIC'), false, 'MOTION_PIC must NOT be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('REQUESTER'), false, 'REQUESTER must NOT be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('STRATEGIC_PIC'), false, 'STRATEGIC_PIC must NOT be allowed to mark USED');
  assert.strictEqual(canUserMarkAssetUsed('TEAM_LEAD'), false, 'TEAM_LEAD must NOT be allowed to mark USED');

  // 12c. Create Mockup task with AE req_date in W1 (day 4) and due_date in W4 (day 26)
  const sameDayRef = new Date('2026-12-16T10:00:00Z');
  const mockupAeW1 = createTask({
    campaign_name: 'DD',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-12-04',
    due_date: '2026-12-26',
    is_mockup: true,
    pipeline_type: 'GD_MOCKUP',
    notes: 'Mockup untuk tes Pakai & Forward Motion'
  }, admin.id);

  // Cannot mark USED before approval
  assert.throws(
    () => updateOperatorTaskStatus(mockupAeW1.id, 'GRAPHIC_DESIGN', 'USED', operator.id, undefined, undefined, operator.id),
    /Approve/,
    'Unapproved task must not be markable as USED'
  );

  updateTaskStatus(mockupAeW1.id, 'DESIGN_APPROVED', admin.id);

  // Non-operator/non-admin must be rejected by store
  assert.throws(
    () => updateOperatorTaskStatus(mockupAeW1.id, 'GRAPHIC_DESIGN', 'USED', designer.id, undefined, undefined, designer.id),
    /Hanya Operator atau Admin/,
    'Designer must be rejected when attempting to mark USED'
  );

  // Before Pakai: stays in APPROVED column
  let freshMockup = getTaskWithRelations(mockupAeW1.id)!;
  assert.strictEqual(isAssetMarkedUsed(freshMockup), false);
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', freshMockup, sameDayRef), 'APPROVED');

  // Operator clicks Pakai -> immediately moves to W1 (matching AE req_date 2026-12-04, NOT due_date 2026-12-26)
  updateOperatorTaskStatus(mockupAeW1.id, 'GRAPHIC_DESIGN', 'USED', operator.id, undefined, '2026-12-16T10:05:00.000Z', operator.id);
  freshMockup = getTaskWithRelations(mockupAeW1.id)!;
  assert.strictEqual(isAssetMarkedUsed(freshMockup), true, 'GD Mockup card must be marked USED');
  assert.strictEqual(getCreativeTaskAeDate(freshMockup), '2026-12-04');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', freshMockup, sameDayRef), 'W1', 'USED GD Mockup card must move to W1 based on AE req_date');

  // CRITICAL: Marking USED in GD Mockup must NOT block Forward to Motion!
  assert.strictEqual(canForwardToMotion(freshMockup), true, 'USED GD Mockup card must STILL be eligible for Forward to Motion');
  forwardTaskToMotion(mockupAeW1.id, designer.id);

  const spawnedMotion = getMotionTasks().find(m => m.task_id === mockupAeW1.id);
  assert.ok(spawnedMotion, 'Forward to Motion must succeed even after GD Mockup card was marked USED');
  assert.strictEqual(spawnedMotion!.status_motion, 'QUEUED', 'Forwarded motion task must start in QUEUED');
  assert.strictEqual(isAssetMarkedUsed(spawnedMotion!), false, 'Forwarded motion task must NOT inherit USED status from GD Mockup');

  // GD Mockup card remains visible in GD_MOCKUP pipeline board (in W1) while Motion runs independently
  const mockupAfterForward = getTaskWithRelations(mockupAeW1.id)!;
  assert.strictEqual(filterTasksByPipeline([mockupAfterForward], 'GD_MOCKUP').length, 1, 'USED GD Mockup card remains visible in GD_MOCKUP W1 after forwarding to Motion');
  assert.strictEqual(filterTasksByPipeline([mockupAfterForward], 'MOTION').length, 1, 'Forwarded motion task is visible in MOTION pipeline');

  // Advance spawned Motion to APPROVED, then Operator clicks Pakai -> moves to W1 matching parent AE req_date (2026-12-04)
  updateMotionStatus(spawnedMotion!.id, 'APPROVED', admin.id);
  const approvedSpawnedMotion = {
    ...getMotionTasks().find(m => m.id === spawnedMotion!.id)!,
    approved_at: '2026-12-16T11:00:00.000Z',
    parentTask: mockupAfterForward
  };
  assert.strictEqual(getApprovedCardKanbanBucket('MOTION', approvedSpawnedMotion, sameDayRef), 'APPROVED', 'Approved Motion stays in Approved before Pakai');

  updateOperatorTaskStatus(spawnedMotion!.id, 'MOTION', 'USED', operator.id, undefined, '2026-12-16T11:05:00.000Z', operator.id);
  const usedSpawnedMotion = {
    ...getMotionTasks().find(m => m.id === spawnedMotion!.id)!,
    parentTask: mockupAfterForward
  };
  assert.strictEqual(isAssetMarkedUsed(usedSpawnedMotion), true, 'Motion card must be marked USED');
  assert.strictEqual(getMotionTaskAeDate(usedSpawnedMotion), '2026-12-04', 'Motion AE date must inherit parentTask req_date');
  assert.strictEqual(getApprovedCardKanbanBucket('MOTION', usedSpawnedMotion, sameDayRef), 'W1', 'USED Motion card must move to W1 based on parent AE req_date');

  // 12d. E-Commerce card: AE req_date in W2 (day 11), due_date in W4 (day 27) -> Pakai moves immediately to W2
  const ecomAeW2 = createTask({
    campaign_name: 'PAYDAY',
    client_id: 1,
    content_type_id: 2,
    task_source: 'ECOMMERCE',
    platform: 'SHOPEE',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-12-11',
    due_date: '2026-12-27',
    is_mockup: false,
    pipeline_type: 'GD_NON_MOCKUP',
    notes: 'Banner ecommerce tes Pakai'
  }, admin.id);
  updateTaskStatus(ecomAeW2.id, 'DESIGN_APPROVED', admin.id);
  let freshEcom = { ...getTaskWithRelations(ecomAeW2.id)!, approved_at: '2026-12-16T10:00:00.000Z' };
  assert.strictEqual(getApprovedCardKanbanBucket('GD_NON_MOCKUP', freshEcom, sameDayRef), 'APPROVED', 'Approved E-Commerce card stays in Approve before Pakai');

  updateOperatorTaskStatus(ecomAeW2.id, 'GRAPHIC_DESIGN', 'USED', admin.id, undefined, '2026-12-16T10:15:00.000Z', admin.id);
  freshEcom = { ...getTaskWithRelations(ecomAeW2.id)!, approved_at: '2026-12-16T10:00:00.000Z' };
  assert.strictEqual(isAssetMarkedUsed(freshEcom), true, 'Admin must also be able to mark E-Commerce card USED');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_NON_MOCKUP', freshEcom, sameDayRef), 'W2', 'USED E-Commerce card must move immediately to W2 matching AE req_date');

  // 12e. Reverse handover order: GD Mockup forwarded to Motion FIRST (not USED), then Motion marked USED -> must NOT pollute parent GD Mockup
  const mockupForwardFirst = createTask({
    campaign_name: 'BAU',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-12-19',
    due_date: '2026-12-22',
    is_mockup: true,
    pipeline_type: 'GD_MOCKUP',
    notes: 'Mockup diteruskan ke motion dulu'
  }, admin.id);
  updateTaskStatus(mockupForwardFirst.id, 'DESIGN_APPROVED', admin.id);
  forwardTaskToMotion(mockupForwardFirst.id, designer.id);
  const motionFromForwardFirst = getMotionTasks().find(m => m.task_id === mockupForwardFirst.id)!;
  updateMotionStatus(motionFromForwardFirst.id, 'APPROVED', admin.id);
  updateOperatorTaskStatus(motionFromForwardFirst.id, 'MOTION', 'USED', operator.id, undefined, '2026-12-19T15:00:00.000Z', operator.id);

  const parentAfterMotionUsed = getTaskWithRelations(mockupForwardFirst.id)!;
  assert.strictEqual(isAssetMarkedUsed(parentAfterMotionUsed), false, 'Marking Motion USED must NOT pollute parent GD Mockup operator_status');
  assert.strictEqual(filterTasksByPipeline([parentAfterMotionUsed], 'GD_MOCKUP').length, 1, 'Un-used forwarded GD Mockup remains visible in GD_MOCKUP Approve column');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', parentAfterMotionUsed, sameDayRef), 'APPROVED', 'Un-used forwarded GD Mockup sits in Approve bucket');
  const usedMotionW3 = { ...getMotionTasks().find(m => m.id === motionFromForwardFirst.id)!, parentTask: parentAfterMotionUsed };
  assert.strictEqual(getCalendarWeekKey(getMotionTaskAeDate(usedMotionW3)), 'W3', 'AE req_date 19 maps to W3');
  assert.strictEqual(getApprovedCardKanbanBucket('MOTION', usedMotionW3, sameDayRef), 'W3', 'Motion USED moves to W3');

  // 12f. Rollback USED -> READY clears used_by & used_at and restores card back to APPROVED
  updateOperatorTaskStatus(ecomAeW2.id, 'GRAPHIC_DESIGN', 'READY', undefined, undefined, undefined, operator.id);
  const rolledBackEcom = { ...getTaskWithRelations(ecomAeW2.id)!, approved_at: '2026-12-16T10:00:00.000Z' };
  assert.strictEqual(isAssetMarkedUsed(rolledBackEcom), false, 'Rolled-back task must no longer be marked USED');
  assert.strictEqual(rolledBackEcom.used_by, null, 'Rollback must clear used_by');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_NON_MOCKUP', rolledBackEcom, sameDayRef), 'APPROVED', 'Rolled-back card returns to Approve');

  // 12g. Pipeline Undo from Weekly (W1-W4) MUST automatically reset USED status across Mockup, E-Commerce, and Motion
  console.log('13. Verifying pipeline Undo from Weekly resets USED status across Mockup, E-Commerce, and Motion...');

  // Stage transition validation must permit TASK_CLOSED -> DESIGN_APPROVED and COMPLETED -> APPROVED for authorized roles
  assert.strictEqual(
    validateStageTransition('GD_MOCKUP', 'TASK_CLOSED', 'DESIGN_APPROVED', { userRole: 'OPERATOR' }).allowed,
    true,
    'Undo from Weekly (TASK_CLOSED -> DESIGN_APPROVED) must be allowed for GD Mockup'
  );
  assert.strictEqual(
    validateStageTransition('GD_NON_MOCKUP', 'TASK_CLOSED', 'DESIGN_APPROVED', { userRole: 'TEAM_LEAD' }).allowed,
    true,
    'Undo from Weekly (TASK_CLOSED -> DESIGN_APPROVED) must be allowed for GD E-Commerce'
  );
  assert.strictEqual(
    validateStageTransition('MOTION', 'COMPLETED', 'APPROVED', { userRole: 'ADMIN' }).allowed,
    true,
    'Undo from Weekly (COMPLETED -> APPROVED) must be allowed for Motion'
  );
  assert.strictEqual(
    validateStageTransition('GD_MOCKUP', 'TASK_CLOSED', 'DESIGN_APPROVED', { userRole: 'DESIGNER' }).allowed,
    false,
    'Designer must not be allowed to undo TASK_CLOSED -> DESIGN_APPROVED'
  );

  // Undo GD Mockup card currently in W1 (USED) back to DESIGN_APPROVED -> USED must be cleared
  updateTaskStatus(mockupAeW1.id, 'DESIGN_APPROVED', admin.id);
  const undoneMockup = getTaskWithRelations(mockupAeW1.id)!;
  assert.strictEqual(undoneMockup.status_design, 'DESIGN_APPROVED', 'Mockup status must revert to DESIGN_APPROVED');
  assert.strictEqual(isAssetMarkedUsed(undoneMockup), false, 'Undoing Mockup from Weekly must clear USED status');
  assert.strictEqual(undoneMockup.operator_status, 'READY', 'Undone Mockup operator_status must reset to READY');
  assert.strictEqual(undoneMockup.used_at, null, 'Undone Mockup used_at must reset to null');
  assert.strictEqual(undoneMockup.used_by, null, 'Undone Mockup used_by must reset to null');
  assert.strictEqual(undoneMockup.operator_id, null, 'Undone Mockup operator_id must reset to null');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', undoneMockup, sameDayRef), 'APPROVED', 'Undone Mockup returns to Approve column');

  // Re-mark E-Commerce card USED in W2, then undo via pipeline status to DESIGN_SUBMITTED -> USED must also be cleared
  updateOperatorTaskStatus(ecomAeW2.id, 'GRAPHIC_DESIGN', 'USED', operator.id, undefined, '2026-12-16T12:00:00.000Z', operator.id);
  assert.strictEqual(isAssetMarkedUsed(getTaskWithRelations(ecomAeW2.id)!), true);
  updateTaskStatus(ecomAeW2.id, 'DESIGN_SUBMITTED', admin.id);
  const undoneEcomSubmitted = getTaskWithRelations(ecomAeW2.id)!;
  assert.strictEqual(undoneEcomSubmitted.status_design, 'DESIGN_SUBMITTED', 'E-Commerce status must revert to DESIGN_SUBMITTED');
  assert.strictEqual(isAssetMarkedUsed(undoneEcomSubmitted), false, 'Undoing E-Commerce from Weekly to Submitted must clear USED status');
  assert.strictEqual(undoneEcomSubmitted.operator_status, 'READY', 'Undone E-Commerce operator_status must reset to READY');
  assert.strictEqual(undoneEcomSubmitted.used_at, null, 'Undone E-Commerce used_at must reset to null');
  assert.strictEqual(undoneEcomSubmitted.used_by, null, 'Undone E-Commerce used_by must reset to null');

  // Re-approve & mark E-Commerce USED, then undo to DESIGN_APPROVED -> USED cleared & returns to Approve
  updateTaskStatus(ecomAeW2.id, 'DESIGN_APPROVED', admin.id);
  updateOperatorTaskStatus(ecomAeW2.id, 'GRAPHIC_DESIGN', 'USED', operator.id, undefined, '2026-12-16T12:05:00.000Z', operator.id);
  updateTaskStatus(ecomAeW2.id, 'DESIGN_APPROVED', operator.id);
  const undoneEcomApproved = getTaskWithRelations(ecomAeW2.id)!;
  assert.strictEqual(isAssetMarkedUsed(undoneEcomApproved), false, 'Undoing E-Commerce from Weekly to Approve must clear USED status');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_NON_MOCKUP', undoneEcomApproved, new Date()), 'APPROVED', 'Undone E-Commerce returns to Approve column');

  // Undo Motion card currently in W3 (USED / COMPLETED) back to APPROVED -> USED must be cleared & returns to Approved
  updateMotionStatus(motionFromForwardFirst.id, 'APPROVED', admin.id);
  const undoneMotion = {
    ...getMotionTasks().find(m => m.id === motionFromForwardFirst.id)!,
    parentTask: parentAfterMotionUsed
  };
  assert.strictEqual(undoneMotion.status_motion, 'APPROVED', 'Motion status must revert to APPROVED');
  assert.strictEqual(isAssetMarkedUsed(undoneMotion), false, 'Undoing Motion from Weekly must clear USED status');
  assert.strictEqual(undoneMotion.operator_status, 'READY', 'Undone Motion operator_status must reset to READY');
  assert.strictEqual(undoneMotion.used_at, null, 'Undone Motion used_at must reset to null');
  assert.strictEqual(undoneMotion.used_by, null, 'Undone Motion used_by must reset to null');
  assert.strictEqual(undoneMotion.operator_id, null, 'Undone Motion operator_id must reset to null');
  assert.strictEqual(getApprovedCardKanbanBucket('MOTION', undoneMotion, new Date()), 'APPROVED', 'Undone Motion returns to Approved column');

  // Re-mark Motion USED, then undo directly to SUBMITTED -> USED cleared & approved_at cleared
  updateOperatorTaskStatus(motionFromForwardFirst.id, 'MOTION', 'USED', operator.id, undefined, '2026-12-16T12:15:00.000Z', operator.id);
  updateMotionStatus(motionFromForwardFirst.id, 'SUBMITTED', admin.id);
  const undoneMotionSubmitted = getMotionTasks().find(m => m.id === motionFromForwardFirst.id)!;
  assert.strictEqual(undoneMotionSubmitted.status_motion, 'SUBMITTED');
  assert.strictEqual(isAssetMarkedUsed(undoneMotionSubmitted), false, 'Undoing Motion from Weekly to Submitted must clear USED status');
  assert.strictEqual(undoneMotionSubmitted.approved_at, null, 'Undoing Motion to Submitted must clear approved_at');

  console.log('[PASS] Weekly pipeline Undo automatically resets USED status across Mockup, E-Commerce, and Motion');

  // 14. Motion Pipeline Undo Back to GD Mockup & Non-USED Dual Visibility Verification
  console.log('14. Verifying Motion Undo to GD Mockup (RBAC, non-USED Approve persistence, USED preservation, & standalone guard)...');

  const teamLead = users.find(u => u.role_name === 'TEAM_LEAD') || { id: 'u-lead-test', role_name: 'TEAM_LEAD' as const };
  const stratPic = users.find(u => u.role_name === 'STRATEGIC_PIC')!;
  const requester = users.find(u => u.role_name === 'REQUESTER')!;
  const otherMotionPic = users.find(u => u.role_name === 'MOTION_PIC' && u.id !== motionPic.id);

  // 14a. Create non-USED GD Mockup (AE date W2 = day 10), approve, forward to Motion -> must exist in BOTH GD_MOCKUP Approve AND MOTION Queued
  const dualMockup = createTask({
    campaign_name: 'PAYDAY',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    output_qty: 1,
    req_date: '2026-12-10',
    due_date: '2026-12-24',
    is_mockup: true,
    pipeline_type: 'GD_MOCKUP',
    notes: 'Tes dual visibility Approve + Motion & Undo ke Mockup'
  }, requester.id);
  updateTaskStatus(dualMockup.id, 'DESIGN_APPROVED', admin.id);
  forwardTaskToMotion(dualMockup.id, designer.id);

  const dualMockupRel = getTaskWithRelations(dualMockup.id)!;
  const dualMotion = getMotionTasks().find(m => m.task_id === dualMockup.id)!;
  assert.ok(dualMotion, 'Motion subtask must be created in Motion Pipeline');
  assert.strictEqual(dualMotion.status_motion, 'QUEUED');
  assert.strictEqual(filterTasksByPipeline([dualMockupRel], 'GD_MOCKUP').length, 1, 'Non-USED forwarded Mockup must remain visible in GD_MOCKUP');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', dualMockupRel, sameDayRef), 'APPROVED', 'Non-USED forwarded Mockup must stay in Approve column');
  assert.strictEqual(filterTasksByPipeline([dualMockupRel], 'MOTION').length, 1, 'Forwarded Mockup must also appear in MOTION pipeline');

  // 14b. RBAC checks for canUserUndoMotionToMockup
  assert.strictEqual(canUserUndoMotionToMockup(admin, { ...dualMotion, parentTask: dualMockupRel }), true, 'ADMIN can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(teamLead, { ...dualMotion, parentTask: dualMockupRel }), true, 'TEAM_LEAD can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(stratPic, { ...dualMotion, parentTask: dualMockupRel }), true, 'STRATEGIC_PIC can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(operator, { ...dualMotion, parentTask: dualMockupRel }), true, 'OPERATOR can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(requester, { ...dualMotion, parentTask: dualMockupRel }), true, 'REQUESTER can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(motionPic, { ...dualMotion, parentTask: dualMockupRel }), true, 'Unassigned MOTION_PIC can undo Motion to Mockup');
  assert.strictEqual(canUserUndoMotionToMockup(designer, { ...dualMotion, parentTask: dualMockupRel }), false, 'DESIGNER must NOT be allowed to undo from Motion Pipeline');

  // Store-level RBAC rejection for DESIGNER
  assert.throws(
    () => undoMotionToMockup(dualMotion.id, designer.id),
    /tidak memiliki izin/,
    'Store must reject undoMotionToMockup by DESIGNER'
  );

  // If assigned to motionPic, another MOTION_PIC cannot undo it
  if (otherMotionPic) {
    assert.strictEqual(
      canUserUndoMotionToMockup(otherMotionPic, { ...dualMotion, motion_pic_id: motionPic.id, parentTask: dualMockupRel }),
      false,
      'Other MOTION_PIC must not undo a Motion task assigned to a different PIC'
    );
  }

  // Standalone Motion task MUST be rejected by canUserUndoMotionToMockup & undoMotionToMockup
  const standaloneForGuard = createStandaloneMotionTask({
    request_name: 'Standalone Cannot Undo To Mockup',
    client_id: 1,
    content_type_id: 1,
    campaign_name: 'BAU',
    output_duration_sec: 15,
    motion_difficulty: 'LVL_1_SIMPLE',
    aspect_ratio: '9:16',
    due_date: '2026-12-20',
    notes: 'Standalone guard test'
  }, admin.id);
  assert.strictEqual(canUserUndoMotionToMockup(admin, standaloneForGuard), false, 'Standalone Motion must NOT be eligible for Undo to Mockup');
  assert.throws(
    () => undoMotionToMockup(standaloneForGuard.id, admin.id),
    /standalone/i,
    'undoMotionToMockup must throw for standalone Motion tasks'
  );

  // Archived Motion task MUST be rejected
  assert.strictEqual(canUserUndoMotionToMockup(admin, { ...dualMotion, is_archived: true, parentTask: dualMockupRel }), false, 'Archived Motion must NOT be eligible for Undo to Mockup');

  // 14c. Undo non-USED Motion card from QUEUED back to GD Mockup
  const undoNonUsed = undoMotionToMockup(dualMotion.id, motionPic.id);
  assert.strictEqual(undoNonUsed.parentTaskId, dualMockup.id);
  assert.strictEqual(undoNonUsed.parentPreservedUsed, false);
  assert.strictEqual(getMotionTasks().some(m => m.id === dualMotion.id), false, 'Undone Motion task must be removed from Motion Pipeline');
  const dualAfterUndo = getTaskWithRelations(dualMockup.id)!;
  assert.strictEqual(dualAfterUndo.motion_readiness, 'WAITING_ASSET_GD', 'Parent motion_readiness must reset to WAITING_ASSET_GD');
  assert.strictEqual(dualAfterUndo.status_design, 'DESIGN_APPROVED', 'Parent status_design must remain DESIGN_APPROVED');
  assert.strictEqual(Boolean(dualAfterUndo.motion_task), false, 'Parent must no longer have motion_task');
  assert.strictEqual(filterTasksByPipeline([dualAfterUndo], 'GD_MOCKUP').length, 1, 'Parent stays cleanly in GD_MOCKUP Approve');
  assert.strictEqual(filterTasksByPipeline([dualAfterUndo], 'MOTION').length, 0, 'Parent no longer appears in MOTION');

  // 14d. Re-forward, then Operator marks GD Mockup USED (moves to W2) while Motion advances to IN_PROGRESS, then Admin undoes Motion -> GD Mockup USED & W2 preserved!
  forwardTaskToMotion(dualMockup.id, designer.id);
  const reForwardedMotion = getMotionTasks().find(m => m.task_id === dualMockup.id)!;
  assert.ok(reForwardedMotion, 'Re-forwarding after undo must succeed');
  updateOperatorTaskStatus(dualMockup.id, 'GRAPHIC_DESIGN', 'USED', operator.id, undefined, '2026-12-16T14:00:00.000Z', operator.id);
  updateMotionStatus(reForwardedMotion.id, 'IN_PROGRESS', admin.id);

  // Verify GD Mockup moved to W2 while Motion stays IN_PROGRESS and not USED
  const dualUsedBeforeUndo = getTaskWithRelations(dualMockup.id)!;
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', dualUsedBeforeUndo, sameDayRef), 'W2', 'Clicking USE on forwarded GD Mockup moves it to W2');
  assert.strictEqual(isAssetMarkedUsed(getMotionTasks().find(m => m.id === reForwardedMotion.id)!), false, 'Motion remains clean & un-USED');

  // Now undo Motion from IN_PROGRESS back to GD Mockup -> GD Mockup USED & W2 MUST be preserved!
  const undoUsedParent = undoMotionToMockup(reForwardedMotion.id, admin.id);
  assert.strictEqual(undoUsedParent.parentPreservedUsed, true, 'Undo must report parentPreservedUsed = true');
  assert.strictEqual(getMotionTasks().some(m => m.id === reForwardedMotion.id), false, 'In-progress Motion task must be removed after Undo ke Mockup');
  const dualAfterUsedUndo = getTaskWithRelations(dualMockup.id)!;
  assert.strictEqual(dualAfterUsedUndo.motion_readiness, 'WAITING_ASSET_GD', 'motion_readiness reset to WAITING_ASSET_GD');
  assert.strictEqual(isAssetMarkedUsed(dualAfterUsedUndo), true, 'GD Mockup Operator USED status must remain preserved');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', dualAfterUsedUndo, sameDayRef), 'W2', 'GD Mockup card remains in W2');
  assert.strictEqual(canForwardToMotion(dualAfterUsedUndo), true, 'GD Mockup card in W2 can be forwarded to Motion again if needed');

  console.log('[PASS] Motion Undo to GD Mockup & Non-USED Approve Dual Visibility verified 100%');

  // 15. Operator Monitoring Page Logic: Strict Filtering (Mockup/E-Com/Motion Approved Only), RBAC, Stats & Bidirectional Pipeline Sync
  console.log('15. Verifying Operator Monitoring (RBAC, exclusion of Strategic & unapproved tasks, stats, & bidirectional USED sync)...');

  // 15a. RBAC: strictly OPERATOR and ADMIN only
  assert.strictEqual(canAccessOperatorMonitoring('OPERATOR'), true, 'OPERATOR must access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('ADMIN'), true, 'ADMIN must access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('TEAM_LEAD'), false, 'TEAM_LEAD must NOT access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('DESIGNER'), false, 'DESIGNER must NOT access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('MOTION_PIC'), false, 'MOTION_PIC must NOT access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('REQUESTER'), false, 'REQUESTER must NOT access Operator Monitoring');
  assert.strictEqual(canAccessOperatorMonitoring('STRATEGIC_PIC'), false, 'STRATEGIC_PIC must NOT access Operator Monitoring');

  // 15b. Create clean dataset to test monitoring aggregation & exclusions:
  // - 1 unapproved GD Mockup (MUST NOT appear)
  // - 1 approved Strategic task (MUST NOT appear)
  // - 1 unapproved QUEUED Motion (MUST NOT appear)
  // - 1 approved GD Mockup (W1, unused)
  // - 1 approved GD E-Commerce (W2, unused)
  // - 1 approved Motion (W3, unused)
  resetStore();
  const monUnapprovedGd = createTask({
    campaign_name: 'BAU',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    req_date: '2026-12-03',
    due_date: '2026-12-06',
    is_mockup: true,
    pipeline_type: 'GD_MOCKUP',
    notes: 'Unapproved GD must be excluded'
  }, admin.id);
  assert.ok(monUnapprovedGd.id);

  const monApprovedStrat = createTask({
    campaign_name: 'DD',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    req_date: '2026-12-05',
    due_date: '2026-12-10',
    requires_strategic_concept: true,
    pipeline_type: 'STRATEGIC',
    strat_pic_id: stratPic.id,
    notes: 'Strategic task must be excluded even if design_approved'
  }, admin.id);
  updateTaskStatus(monApprovedStrat.id, 'DESIGN_APPROVED', admin.id);

  const monMockup = createTask({
    campaign_name: 'DD',
    client_id: 1,
    content_type_id: 1,
    task_source: 'ORCA',
    platform: 'TIKTOK',
    req_qty: 1,
    req_date: '2026-12-04',
    due_date: '2026-12-26',
    is_mockup: true,
    pipeline_type: 'GD_MOCKUP',
    notes: 'Monitoring Mockup W1'
  }, admin.id);
  updateTaskStatus(monMockup.id, 'DESIGN_APPROVED', admin.id);
  // Forward to Motion -> creates QUEUED motion (must NOT appear in Operator Monitoring until Motion itself is APPROVED!)
  forwardTaskToMotion(monMockup.id, designer.id);
  const monQueuedMotion = getMotionTasks().find(m => m.task_id === monMockup.id)!;
  assert.strictEqual(monQueuedMotion.status_motion, 'QUEUED');

  const monEcom = createTask({
    campaign_name: 'PAYDAY',
    client_id: 1,
    content_type_id: 2,
    task_source: 'ECOMMERCE',
    platform: 'SHOPEE',
    req_qty: 1,
    req_date: '2026-12-11',
    due_date: '2026-12-27',
    is_mockup: false,
    pipeline_type: 'GD_NON_MOCKUP',
    notes: 'Monitoring E-Com W2'
  }, admin.id);
  updateTaskStatus(monEcom.id, 'DESIGN_APPROVED', admin.id);

  const monApprovedMotion = createStandaloneMotionTask({
    request_name: 'Monitoring Approved Motion W3',
    client_id: 1,
    content_type_id: 1,
    campaign_name: 'BAU',
    output_duration_sec: 15,
    motion_difficulty: 'LVL_1_SIMPLE',
    aspect_ratio: '9:16',
    due_date: '2026-12-18',
    notes: 'Monitoring Motion W3'
  }, admin.id);
  updateMotionStatus(monApprovedMotion.id, 'APPROVED', admin.id);

  const monitoredItems = getOperatorTaskItems();
  assert.strictEqual(monitoredItems.some(i => i.id === monUnapprovedGd.id), false, 'Unapproved GD task must NOT appear in Operator Monitoring');
  assert.strictEqual(monitoredItems.some(i => i.id === monApprovedStrat.id), false, 'Strategic task must NOT appear in Operator Monitoring');
  assert.strictEqual(monitoredItems.some(i => i.id === monQueuedMotion.id), false, 'Unapproved QUEUED Motion task must NOT appear in Operator Monitoring');

  const monMockupItem = monitoredItems.find(i => i.id === monMockup.id && i.source_type === 'GRAPHIC_DESIGN');
  const monEcomItem = monitoredItems.find(i => i.id === monEcom.id && i.source_type === 'GRAPHIC_DESIGN');
  const monMotionItem = monitoredItems.find(i => i.id === monApprovedMotion.id && i.source_type === 'MOTION');
  assert.ok(monMockupItem && monEcomItem && monMotionItem, 'All 3 approved assets (Mockup, E-Commerce, Motion) must appear in Operator Monitoring');

  assert.strictEqual(getOperatorItemPipeline(monMockupItem!), 'GD_MOCKUP');
  assert.strictEqual(getOperatorItemPipeline(monEcomItem!), 'GD_NON_MOCKUP');
  assert.strictEqual(getOperatorItemPipeline(monMotionItem!), 'MOTION');
  assert.strictEqual(getOperatorItemAeDateAndWeek(monMockupItem!).weekKey, 'W1');
  assert.strictEqual(getOperatorItemAeDateAndWeek(monEcomItem!).weekKey, 'W2');

  const statsBefore = computeOperatorMonitoringStats(monitoredItems, false);
  assert.strictEqual(statsBefore.byPipeline.GD_MOCKUP.unused >= 1, true);
  assert.strictEqual(statsBefore.byPipeline.GD_NON_MOCKUP.unused >= 1, true);
  assert.strictEqual(statsBefore.byPipeline.MOTION.unused >= 1, true);

  // 15c. Operator marks Mockup, E-Commerce, and Motion USED from Operator Monitoring -> MUST immediately sync to each pipeline & W1-W4!
  updateOperatorTaskStatus(monMockup.id, 'GRAPHIC_DESIGN', 'USED', operator.id, 'Dipakai live sesi pagi', '2026-12-16T15:00:00.000Z', operator.id);
  updateOperatorTaskStatus(monEcom.id, 'GRAPHIC_DESIGN', 'USED', admin.id, 'Dipakai banner promo', '2026-12-16T15:05:00.000Z', admin.id);
  updateOperatorTaskStatus(monApprovedMotion.id, 'MOTION', 'USED', operator.id, 'Dipakai bumper video', '2026-12-16T15:10:00.000Z', operator.id);

  // Verify Operator Monitoring reflects USED immediately
  const monitoredAfterUse = getOperatorTaskItems();
  const usedItemsOnly = filterOperatorMonitoringItems(monitoredAfterUse, { usage: 'USED', includeArchived: false });
  assert.strictEqual(usedItemsOnly.some(i => i.id === monMockup.id), true, 'Mockup appears in USED filter');
  assert.strictEqual(usedItemsOnly.some(i => i.id === monEcom.id), true, 'E-Commerce appears in USED filter');
  assert.strictEqual(usedItemsOnly.some(i => i.id === monApprovedMotion.id), true, 'Motion appears in USED filter');
  assert.strictEqual(isOperatorItemUsed(monitoredAfterUse.find(i => i.id === monMockup.id)!), true);

  // Verify PIPELINES immediately reflect USED & AE-date Weekly bucket!
  const syncedMockupPipeline = getTaskWithRelations(monMockup.id)!;
  const syncedEcomPipeline = getTaskWithRelations(monEcom.id)!;
  const syncedMotionPipeline = getMotionTasks().find(m => m.id === monApprovedMotion.id)!;
  assert.strictEqual(isAssetMarkedUsed(syncedMockupPipeline), true, 'GD Mockup pipeline immediately reflects USED');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', syncedMockupPipeline, sameDayRef), 'W1', 'GD Mockup card moved to W1 in pipeline');
  assert.strictEqual(isAssetMarkedUsed(syncedEcomPipeline), true, 'GD E-Commerce pipeline immediately reflects USED');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_NON_MOCKUP', syncedEcomPipeline, sameDayRef), 'W2', 'GD E-Commerce card moved to W2 in pipeline');
  assert.strictEqual(isAssetMarkedUsed(syncedMotionPipeline), true, 'Motion pipeline immediately reflects USED');
  assert.strictEqual(syncedMotionPipeline.status_motion, 'COMPLETED', 'Motion pipeline status updated to COMPLETED');

  // 15d. Rollback USED from Operator Monitoring -> immediately reverts in Pipeline back to Approve!
  updateOperatorTaskStatus(monMockup.id, 'GRAPHIC_DESIGN', 'READY', undefined, undefined, undefined, operator.id);
  const rolledBackMockupPipeline = getTaskWithRelations(monMockup.id)!;
  assert.strictEqual(isAssetMarkedUsed(rolledBackMockupPipeline), false, 'Rollback from Operator Monitoring clears USED in GD Mockup pipeline');
  assert.strictEqual(getApprovedCardKanbanBucket('GD_MOCKUP', rolledBackMockupPipeline, sameDayRef), 'APPROVED', 'Rolled-back Mockup returns to Approve column in pipeline');

  console.log('[PASS] Operator Monitoring RBAC, filtering, stats, and bidirectional pipeline sync verified 100%');

  console.log('[PASS] Operator/Admin Pakai/USED, AE-date weekly routing, & inter-pipeline handover isolation verified 100%');

  console.log('\n[SUCCESS] Operator Pipeline, E-Commerce Weekly/Handover, & Archive Verification Passed 100%!');
}

testOperatorPipelineAndUsedVerification().catch(err => {
  console.error('[FAIL] Test failed:', err);
  process.exit(1);
});

