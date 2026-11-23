import { NextResponse } from 'next/server';
import { resolveAuthenticatedUser } from '@/lib/server-auth';
import {
  deleteAiChatSession,
  listAiChatSessions,
  upsertAiChatSession,
} from '@/lib/ai-history-store';
import { AiChatSession } from '@/lib/ai-assistant-types';

function isValidSession(raw: unknown): raw is AiChatSession {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    s.id.trim().length > 0 &&
    typeof s.title === 'string' &&
    typeof s.createdAt === 'string' &&
    typeof s.updatedAt === 'string' &&
    Array.isArray(s.messages)
  );
}

/**
 * GET /api/ai/history
 * Returns persisted AI chat sessions for the current user.
 */
export async function GET(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Autentikasi diperlukan untuk memuat riwayat chat.' },
        { status: 401 }
      );
    }

    const sessions = await listAiChatSessions(user.id);
    return NextResponse.json({
      success: true,
      data: sessions,
    });
  } catch (err) {
    console.error('[GET /api/ai/history] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal memuat riwayat chat.' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/ai/history
 * Saves or updates a chat session for the current user.
 */
export async function PUT(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Autentikasi diperlukan untuk menyimpan riwayat chat.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => null);
    const session = body?.session;
    if (!isValidSession(session)) {
      return NextResponse.json(
        { success: false, message: 'Format sesi chat tidak valid.' },
        { status: 422 }
      );
    }

    const saved = await upsertAiChatSession(user.id, session);
    return NextResponse.json({
      success: saved,
      message: saved ? 'Riwayat chat tersimpan.' : 'Tidak dapat menyimpan riwayat chat di server.',
    });
  } catch (err) {
    console.error('[PUT /api/ai/history] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal menyimpan riwayat chat.' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/ai/history
 * Deletes a single session (?sessionId=...) or all sessions (?all=true) for the current user.
 */
export async function DELETE(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Autentikasi diperlukan untuk menghapus riwayat chat.' },
        { status: 401 }
      );
    }

    const url = new URL(req.url);
    const sessionId = url.searchParams.get('sessionId');
    const deleteAll = url.searchParams.get('all') === 'true';

    if (!deleteAll && !sessionId) {
      return NextResponse.json(
        { success: false, message: 'Parameter sessionId atau all=true wajib disertakan.' },
        { status: 400 }
      );
    }

    const deleted = await deleteAiChatSession(user.id, deleteAll ? null : sessionId);
    return NextResponse.json({
      success: deleted,
      message: deleted ? 'Riwayat chat berhasil dihapus.' : 'Gagal menghapus riwayat chat.',
    });
  } catch (err) {
    console.error('[DELETE /api/ai/history] Error:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal menghapus riwayat chat.' },
      { status: 500 }
    );
  }
}
