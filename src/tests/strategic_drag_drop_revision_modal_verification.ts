import assert from 'assert';
import { 
  createTask, 
  updateStratStatus, 
  requestRevision,
  getTaskWithRelations,
  getRevisions,
  getUsers,
  getTasks,
  resetStore
} from '../lib/store';
import { validateStageTransition } from '../lib/pipeline-router';

async function testStrategicRevisionWorkflow() {
  console.log('[TEST] Testing Strategic Revision Modal & Workflow...');
  resetStore();
  const users = getUsers();
  const requester = users.find(u => u.role_name === 'REQUESTER')!;
  const stratPic = users.find(u => u.role_name === 'STRATEGIC_PIC')!;
  const teamLead = users.find(u => u.role_name === 'TEAM_LEAD')!;

  // 1. Create a strategic task
  const task = createTask({
    client_id: 1,
    campaign_name: 'BAU',
    content_type_id: 1,
    task_source: 'ORCA',
    is_mockup: true,
    requires_strategic_concept: true,
    pipeline_type: 'STRATEGIC',
    strat_pic_ids: [stratPic.id],
    platform: 'TIKTOK',
    req_qty: 1,
    req_date: '2026-10-23',
    due_date: '2026-10-30',
    notes: 'Initial concept brief'
  }, requester.id);

  console.log('[PASS] Created strategic task:', task.task_code);

  // 2. Strategic PIC starts & submits deck
  updateStratStatus(task.id, 'IN_PROGRESS', stratPic.id);
  updateStratStatus(task.id, 'REVIEW', stratPic.id);

  const inReviewTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(inReviewTask.status_strat, 'REVIEW');
  console.log('[PASS] Task is in REVIEW stage');

  // 3. User requests revision via RevisionModal payload
  const revisionPayload = {
    stage: 'STRATEGIC' as const,
    reason_category: 'BRIEF_MISALIGNMENT' as const,
    notes: 'Mohon sesuaikan tone visual dengan guideline brand terbaru, kurangi elemen kontras tinggi.'
  };

  requestRevision(task.id, revisionPayload, requester.id);

  const revisedTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(revisedTask.status_strat, 'REVISION', 'Status should be REVISION');
  assert.strictEqual(revisedTask.strat_revision_count, 1, 'strat_revision_count should be 1');

  // 4. Check revisions history table
  const allRevisions = getRevisions().filter(r => r.task_id === task.id);
  assert.strictEqual(allRevisions.length, 1, 'Should have 1 revision history record');
  assert.strictEqual(allRevisions[0].stage, 'STRATEGIC');
  assert.strictEqual(allRevisions[0].reason_category, 'BRIEF_MISALIGNMENT');
  assert.strictEqual(allRevisions[0].notes, revisionPayload.notes);
  assert.strictEqual(allRevisions[0].requested_by, requester.id);

  console.log('[PASS] Revision recorded in task_revisions with category & detailed notes:');
  console.log('   - Reason:', allRevisions[0].reason_category);
  console.log('   - Notes:', allRevisions[0].notes);

  // 5. Test Resubmit & Approve -> Spawns GD task
  updateStratStatus(task.id, 'REVIEW', stratPic.id);
  const approveRes = updateStratStatus(task.id, 'APPROVED', requester.id);
  const approvedTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(approvedTask.status_strat, 'APPROVED', 'Task should be APPROVED');
  assert.strictEqual(approvedTask.status_design, 'DESIGN_APPROVED', 'status_design should be DESIGN_APPROVED');
  assert.ok(approvedTask.spawned_design_task_id, 'Should have spawned_design_task_id');
  const spawnedTaskId = approvedTask.spawned_design_task_id!;
  const spawnedTask = getTasks().find(t => t.id === spawnedTaskId);
  assert.ok(spawnedTask, 'Spawned GD task should exist in store');
  console.log('[PASS] 5. Task approved and spawned GD task:', spawnedTask?.task_code);

  // 6. Test Pulling from APPROVED back to REVIEW (Submit)
  const canRollbackToReview = validateStageTransition('STRATEGIC', approvedTask.status_strat, 'REVIEW', {
    hasPic: true,
    userRole: requester.role_name
  });
  assert.strictEqual(canRollbackToReview.allowed, true, 'Rollback from APPROVED to REVIEW should be allowed');

  updateStratStatus(task.id, 'REVIEW', requester.id);
  const postReviewRollbackTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(postReviewRollbackTask.status_strat, 'REVIEW', 'Status should be REVIEW');
  assert.strictEqual(postReviewRollbackTask.status_design, 'STRAT_PENDING', 'status_design should reset to STRAT_PENDING');
  assert.ok(!postReviewRollbackTask.approved_at, 'approved_at should be cleared');
  assert.ok(!postReviewRollbackTask.spawned_design_task_id, 'spawned_design_task_id should be cleared');
  const spawnedAfterReviewRollback = getTasks().find(t => t.id === spawnedTaskId);
  assert.strictEqual(spawnedAfterReviewRollback, undefined, 'Opsi A: Spawned GD task should be deleted from store');
  console.log('[PASS] 6. Rollback to REVIEW succeeded without submit modal, cleared status_design and deleted spawned GD task');

  // 7. Re-approve and test Pulling from APPROVED back to REVISION
  updateStratStatus(task.id, 'APPROVED', requester.id);
  const reApprovedTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(reApprovedTask.status_strat, 'APPROVED');
  assert.ok(reApprovedTask.spawned_design_task_id, 'New spawned GD task created on re-approval');
  const newSpawnedTaskId = reApprovedTask.spawned_design_task_id!;

  const canRollbackToRevision = validateStageTransition('STRATEGIC', reApprovedTask.status_strat, 'REVISION', {
    hasPic: true,
    userRole: requester.role_name
  });
  assert.strictEqual(canRollbackToRevision.allowed, true, 'Transition from APPROVED to REVISION must be allowed without error');

  const secondRevisionPayload = {
    stage: 'STRATEGIC' as const,
    reason_category: 'CLIENT_CHANGE' as const,
    notes: 'Klien meminta penyesuaian tagline kampanye.'
  };
  requestRevision(task.id, secondRevisionPayload, requester.id);

  const postRevisionRollbackTask = getTaskWithRelations(task.id)!;
  assert.strictEqual(postRevisionRollbackTask.status_strat, 'REVISION', 'Status should be REVISION');
  assert.strictEqual(postRevisionRollbackTask.status_design, 'STRAT_PENDING', 'status_design should reset to STRAT_PENDING');
  assert.ok(!postRevisionRollbackTask.approved_at, 'approved_at should be cleared');
  assert.ok(!postRevisionRollbackTask.spawned_design_task_id, 'spawned_design_task_id should be cleared');
  const spawnedAfterRevRollback = getTasks().find(t => t.id === newSpawnedTaskId);
  assert.strictEqual(spawnedAfterRevRollback, undefined, 'Opsi A: Spawned GD task should be deleted upon revision rollback');
  assert.strictEqual(postRevisionRollbackTask.strat_revision_count, 2, 'Revision count incremented to 2');
  console.log('[PASS] 7. Rollback from APPROVED to REVISION succeeded with RevisionModal payload and deleted spawned GD task');

  console.log('\n[SUCCESS] Strategic Revision & Approved Rollback Verification Passed 100%!');
}

testStrategicRevisionWorkflow().catch(err => {
  console.error('[FAIL] Verification failed:', err);
  process.exit(1);
});
