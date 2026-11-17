import assert from 'assert';
import {
  getOperatorTaskItems,
  updateOperatorTaskStatus,
  getTasks,
  getMotionTasks,
  getUsers,
  resetStore,
  createTask,
  createStandaloneMotionTask,
  updateTaskStatus,
  updateMotionStatus,
  updateTaskDueDate,
  assignOperatorToTask,
  archiveTask,
  archiveMotionTask
} from '../lib/store';
import { GD_NON_MOCKUP_KANBAN_COLUMNS, MOTION_KANBAN_COLUMNS } from '../lib/constants';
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

  console.log('\n[SUCCESS] Operator Pipeline, E-Commerce Weekly/Handover, & Archive Verification Passed 100%!');
}

testOperatorPipelineAndUsedVerification().catch(err => {
  console.error('[FAIL] Test failed:', err);
  process.exit(1);
});

