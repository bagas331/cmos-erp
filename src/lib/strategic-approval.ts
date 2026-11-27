import { randomUUID } from 'crypto';
import { deserializeRowForTable, executeTursoTransaction } from './turso';
import type { CreativeTask } from './types';

/** Child creation, parent approval and audit are committed together; retries reuse the child. */
export async function persistStrategicApproval(taskId: string, actorId: string) {
  const timestamp = new Date().toISOString();
  const results = await executeTursoTransaction([
    {
      sql: `INSERT INTO tasks (
        id, task_code, client_id, campaign_name, content_type_id, task_source, platform,
        req_qty, output_qty, req_date, due_date, requires_strategic_concept, strat_pic_id, strat_pic_ids,
        status_strat, status_design, motion_readiness, pipeline_type, is_mockup,
        strat_concept_name, strat_concept_link, strat_submitted_at, notes, attachments,
        source_strategic_task_id, created_by, created_at, updated_at
      ) SELECT ?, 'REQ-' || strftime('%Y', ?) || '-' || printf('%04d',
        COALESCE((SELECT MAX(CAST(substr(task_code, 10) AS INTEGER)) FROM tasks WHERE task_code LIKE 'REQ-' || strftime('%Y', ?) || '-%'), 0) + 1),
        p.client_id, p.campaign_name,
        CASE WHEN p.task_source = 'ECOMMERCE' THEN CASE WHEN p.content_type_id = 1 THEN 2 ELSE p.content_type_id END
          ELSE CASE WHEN p.content_type_id = 1 OR p.is_mockup = 1 THEN p.content_type_id ELSE 1 END END,
        CASE WHEN p.task_source = 'ECOMMERCE' THEN 'ECOMMERCE' ELSE 'ORCA' END, p.platform,
        COALESCE(NULLIF(p.req_qty, 0), 1), COALESCE(NULLIF(p.output_qty, 0), NULLIF(p.req_qty, 0), 1),
        substr(?, 1, 10), COALESCE(p.due_date, substr(?, 1, 10)), 0, p.strat_pic_id, p.strat_pic_ids,
        'NOT_REQUIRED', 'DESIGN_UNASSIGNED',
        CASE WHEN p.task_source = 'ECOMMERCE' THEN 'NOT_APPLICABLE' ELSE 'WAITING_ASSET_GD' END,
        CASE WHEN p.task_source = 'ECOMMERCE' THEN 'GD_NON_MOCKUP' ELSE 'GD_MOCKUP' END,
        CASE WHEN p.task_source = 'ECOMMERCE' THEN 0 ELSE 1 END,
        p.strat_concept_name, COALESCE(p.strat_concept_link, p.final_asset_link), p.strat_submitted_at,
        '[Berasal dari Konsep Strategic ' || p.task_code || ']' || char(10) || COALESCE(p.notes, ''), p.attachments,
        p.id, p.created_by, ?, ?
      FROM tasks p WHERE p.id = ? AND (p.pipeline_type = 'STRATEGIC' OR p.requires_strategic_concept = 1) AND COALESCE(p.is_archived, 0) = 0 AND p.status_strat IN ('REVIEW', 'APPROVED')
        AND NOT EXISTS (SELECT 1 FROM tasks child WHERE child.source_strategic_task_id = p.id)`,
      args: [randomUUID(), timestamp, timestamp, timestamp, timestamp, timestamp, timestamp, taskId],
    },
    {
      sql: `UPDATE tasks SET status_strat = 'APPROVED', status_design = 'DESIGN_APPROVED',
        approved_at = COALESCE(approved_at, ?), updated_at = ?, requires_strategic_concept = 1,
        spawned_design_task_id = (SELECT id FROM tasks child WHERE child.source_strategic_task_id = tasks.id ORDER BY child.created_at, child.id LIMIT 1)
        WHERE id = ? AND (pipeline_type = 'STRATEGIC' OR requires_strategic_concept = 1) AND COALESCE(is_archived, 0) = 0 AND status_strat IN ('REVIEW', 'APPROVED')
        AND EXISTS (SELECT 1 FROM tasks child WHERE child.source_strategic_task_id = tasks.id)
        AND (status_strat != 'APPROVED' OR spawned_design_task_id IS NULL OR NOT EXISTS
          (SELECT 1 FROM tasks child WHERE child.id = tasks.spawned_design_task_id AND child.source_strategic_task_id = tasks.id))`,
      args: [timestamp, timestamp, taskId],
    },
    {
      sql: `INSERT INTO audit_logs (id, entity_name, entity_id, action, performed_by, after_state, timestamp)
        SELECT ?, 'creative_tasks', ?, 'APPROVE', ?, ?, ? WHERE changes() > 0`,
      args: [randomUUID(), taskId, actorId, JSON.stringify({ status_strat: 'APPROVED' }), timestamp],
    },
    { sql: 'SELECT * FROM tasks WHERE id = ?', args: [taskId] },
    { sql: 'SELECT * FROM tasks WHERE source_strategic_task_id = ? ORDER BY created_at, id LIMIT 1', args: [taskId] },
  ]);
  const task = results[3].rows[0] && deserializeRowForTable('tasks', results[3].rows[0]) as unknown as CreativeTask;
  const spawnedTask = results[4].rows[0] && deserializeRowForTable('tasks', results[4].rows[0]) as unknown as CreativeTask;
  if (!task || task.status_strat !== 'APPROVED' || !spawnedTask || task.spawned_design_task_id !== spawnedTask.id) {
    throw new Error('Status task berubah. Muat ulang sebelum menyetujui kembali.');
  }
  return { success: true, task, spawnedTask, changed: results[1].affectedRowCount > 0 };
}
