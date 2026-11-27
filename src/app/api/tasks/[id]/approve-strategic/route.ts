import { NextResponse } from 'next/server';
import { resolveAuthenticatedUser } from '@/lib/server-auth';
import { executeTursoQuery } from '@/lib/turso';
import { persistStrategicApproval } from '@/lib/strategic-approval';
import { determineTaskPipeline } from '@/lib/pipeline-router';
import type { CreativeTask } from '@/lib/types';
import { sendNotificationsSafe } from '@/lib/supabase-store';
import { buildTaskSyncPayload, enqueueGoogleSheetsSync } from '@/lib/google-sheets-outbox';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) return NextResponse.json({ message: 'Silakan login.' }, { status: 401 });
    const { id } = await context.params;
    const result = await executeTursoQuery({ table: 'tasks', op: 'select', filters: [{ type: 'eq', column: 'id', value: id }], singleMode: 'single' });
    if (result.error || !result.data) return NextResponse.json({ message: 'Task tidak ditemukan.' }, { status: 404 });
    const task = result.data as CreativeTask;
    const allowed = ['ADMIN', 'TEAM_LEAD', 'REQUESTER', 'STRATEGIC_PIC', 'OPERATOR'].includes(user.role_name) || task.strat_pic_id === user.id || task.strat_pic_ids?.includes(user.id);
    if (!allowed) return NextResponse.json({ message: 'Akses ditolak.' }, { status: 403 });
    if (determineTaskPipeline(task) !== 'STRATEGIC' || task.is_archived || !['REVIEW', 'APPROVED'].includes(task.status_strat)) {
      return NextResponse.json({ message: 'Hanya konsep Strategic yang sudah disubmit dapat disetujui.' }, { status: 409 });
    }
    const approved = await persistStrategicApproval(id, user.id);
    if (approved.changed) {
      try {
        const { targetTab, payload } = buildTaskSyncPayload(approved.spawnedTask);
        await enqueueGoogleSheetsSync({ idempotencyKey: `CREATE_TASK_${approved.spawnedTask.id}`, eventType: 'CREATE_TASK', entityId: approved.spawnedTask.id, taskCode: approved.spawnedTask.task_code, targetTab, payload });
        const leads = await executeTursoQuery({ table: 'users', op: 'select', columns: 'id', filters: [{ type: 'in', column: 'role_name', values: ['ADMIN', 'TEAM_LEAD'] }] });
        const recipients = new Set([approved.task.created_by, approved.task.strat_pic_id, ...((leads.data || []) as { id: string }[]).map(lead => lead.id)]);
        recipients.delete(user.id);
        await sendNotificationsSafe(Array.from(recipients).filter((id): id is string => Boolean(id)), 'Strategic Concept Disetujui', `Konsep ${approved.task.task_code} disetujui. Task GD ${approved.spawnedTask.task_code} telah dibuat.`, 'success', `/dashboard/tasks?taskId=${approved.spawnedTask.id}&pipeline=${approved.spawnedTask.pipeline_type}`, id, user.id);
      } catch (error) {
        console.error('Strategic approval follow-up failed:', error);
      }
    }
    return NextResponse.json(approved);
  } catch (error) {
    console.error('Strategic approval failed:', error);
    return NextResponse.json({ message: 'Approval gagal disimpan. Silakan muat ulang dan coba lagi.' }, { status: 500 });
  }
}
