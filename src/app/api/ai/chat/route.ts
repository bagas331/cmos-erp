import { NextResponse } from 'next/server';
import { resolveAuthenticatedUser } from '@/lib/server-auth';
import {
  GeminiServiceError,
  getGeminiConfig,
  runGeminiAssistant,
} from '@/lib/gemini-service';
import { AiHistoryTurn } from '@/lib/ai-assistant-types';

/**
 * GET /api/ai/chat
 * Checks whether Gemini API is configured on the server (never exposes the key).
 */
export async function GET(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Autentikasi diperlukan untuk mengakses AI Assistant.' },
        { status: 401 }
      );
    }

    const { configured, model } = getGeminiConfig();
    return NextResponse.json({
      success: true,
      message: configured ? 'AI Assistant siap digunakan.' : 'GEMINI_API_KEY belum diatur.',
      data: {
        configured,
        model,
        provider: 'gemini',
      },
    });
  } catch (err) {
    console.error('[GET /api/ai/chat] Unexpected error:', err);
    return NextResponse.json(
      { success: false, message: 'Terjadi kesalahan internal saat memeriksa status AI Assistant.' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/ai/chat
 * Answers natural language questions about CMOMS ERP data (strictly read-only)
 * using Google Gemini API + Function Calling.
 */
export async function POST(req: Request) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Autentikasi diperlukan untuk menggunakan AI Assistant.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, message: 'Format payload permintaan tidak valid.' },
        { status: 400 }
      );
    }

    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
    if (!rawMessage) {
      return NextResponse.json(
        { success: false, message: 'Pertanyaan tidak boleh kosong.' },
        { status: 422 }
      );
    }

    if (rawMessage.length > 2000) {
      return NextResponse.json(
        { success: false, message: 'Pertanyaan terlalu panjang (maksimal 2.000 karakter).' },
        { status: 422 }
      );
    }

    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const validatedHistory: AiHistoryTurn[] = rawHistory
      .filter(
        (item: unknown): item is { role: 'user' | 'assistant'; content: string } =>
          Boolean(
            item &&
              typeof item === 'object' &&
              ((item as Record<string, unknown>).role === 'user' ||
                (item as Record<string, unknown>).role === 'assistant') &&
              typeof (item as Record<string, unknown>).content === 'string'
          )
      )
      .slice(-10)
      .map((item: { role: 'user' | 'assistant'; content: string }) => ({
        role: item.role,
        content: item.content.trim().slice(0, 2000),
      }));

    const data = await runGeminiAssistant({
      message: rawMessage,
      history: validatedHistory,
      user,
    });

    return NextResponse.json({
      success: true,
      message: 'Berhasil menghasilkan jawaban.',
      data,
    });
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      return NextResponse.json(
        {
          success: false,
          code: err.code,
          message: err.message,
        },
        { status: err.status }
      );
    }

    console.error('[POST /api/ai/chat] Unexpected error:', err);
    return NextResponse.json(
      {
        success: false,
        message: 'Terjadi kesalahan saat memproses pertanyaan Anda. Silakan coba lagi.',
      },
      { status: 500 }
    );
  }
}
