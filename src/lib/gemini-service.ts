// ============================================================
// CMOS - Google Gemini API Service (Read-Only Assistant Engine)
// Uses official Gemini REST API v1beta with Function Calling.
// Compatible with Google AI Studio Free Tier (GEMINI_API_KEY).
// ============================================================

import { AI_TOOL_DECLARATIONS, executeAiTool } from '@/lib/ai-assistant-tools';
import {
  AiChatResponseData,
  AiHistoryTurn,
  AiQueryTrace,
  AiTableData,
} from '@/lib/ai-assistant-types';
import { User } from '@/lib/types';

const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const FALLBACK_GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
];
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_TOOL_ROUNDS = 5;
const REQUEST_TIMEOUT_MS = 15000;

export class GeminiServiceError extends Error {
  code: 'GEMINI_NOT_CONFIGURED' | 'GEMINI_RATE_LIMIT' | 'GEMINI_AUTH_ERROR' | 'GEMINI_API_ERROR';
  status: number;

  constructor(
    code: 'GEMINI_NOT_CONFIGURED' | 'GEMINI_RATE_LIMIT' | 'GEMINI_AUTH_ERROR' | 'GEMINI_API_ERROR',
    message: string,
    status: number
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function getGeminiConfig() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  return {
    configured: Boolean(apiKey),
    apiKey,
    model,
  };
}

function buildSystemInstruction(user: User): string {
  const todayIso = new Date().toISOString().split('T')[0];
  return [
    `Anda adalah CMOS AI Assistant — asisten analitik operasional read-only untuk aplikasi CMOS ERP (Creative & Motion Operations System).`,
    `Tanggal hari ini (server): ${todayIso}.`,
    `User yang sedang bertanya: ${user.full_name} (Role: ${user.role_name}).`,
    ``,
    `ATURAN KETAT:`,
    `1. Anda BERSIFAT READ-ONLY. Anda tidak dapat membuat, mengubah, atau menghapus data di database. Jika user meminta modifikasi data, jelaskan dengan sopan bahwa asisten ini khusus read-only.`,
    `2. SELALU gunakan tools/function yang tersedia untuk mengambil data aktual sebelum menjawab pertanyaan tentang task, motion, klien/brand, beban kerja, produktivitas, SLA, hari libur, isu mingguan, riwayat revisi, komentar/chat task, audit log aktivitas, notifikasi, role sistem, atau status sinkronisasi Google Sheets. JANGAN PERNAH mengarang angka atau data.`,
    `3. Jawab dengan bahasa yang sesuai dengan pertanyaan user (default: Bahasa Indonesia yang ringkas, profesional, dan jelas).`,
    `4. Jika hasil pertanyaan berbentuk daftar, perbandingan, ringkasan per pipeline/klien/anggota tim, atau kumpulan baris data, sertakan data tersebut dalam properti "table" agar bisa ditampilkan rapi dan di-export ke Excel.`,
    ``,
    `FORMAT OUTPUT AKHIR:`,
    `Ketika Anda sudah selesai memanggil tools dan siap memberikan jawaban akhir kepada user, kembalikan HANYA JSON valid (tanpa teks tambahan di luar JSON) dengan struktur berikut:`,
    `{`,
    `  "answer": "Ringkasan jawaban singkat dan jelas (boleh memakai **bold** dan bullet list).",`,
    `  "table": {`,
    `    "title": "Judul opsional tabel",`,
    `    "columns": ["Kolom 1", "Kolom 2"],`,
    `    "rows": [["nilai 1", 10], ["nilai 2", 5]]`,
    `  },`,
    `  "footnote": "Catatan singkat cakupan perhitungan jika relevan (atau null)."`,
    `}`,
    `Jika pertanyaan tidak memerlukan tabel (misalnya sapaan atau pertanyaan konseptual singkat), set "table": null dan "footnote": null.`,
  ].join('\n');
}

interface GeminiPart {
  text?: string;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: 'user' | 'model' | 'function';
  parts: GeminiPart[];
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      role?: string;
      parts?: GeminiPart[];
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

async function callGeminiGenerateContent(
  apiKey: string,
  model: string,
  systemInstruction: string,
  contents: GeminiContent[]
): Promise<GeminiApiResponse> {
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents,
    tools: [
      {
        functionDeclarations: AI_TOOL_DECLARATIONS,
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048,
    },
  };

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error && err.name === 'TimeoutError'
      ? 'Permintaan ke Gemini API timeout. Silakan coba lagi.'
      : 'Gagal terhubung ke server Google Gemini API. Periksa koneksi internet server.';
    throw new GeminiServiceError('GEMINI_API_ERROR', msg, 504);
  }

  const json = (await res.json().catch(() => null)) as GeminiApiResponse | null;

  if (!res.ok) {
    const apiMsg = json?.error?.message || `HTTP ${res.status}`;
    if (res.status === 429) {
      throw new GeminiServiceError(
        'GEMINI_RATE_LIMIT',
        'Kuota request Gemini API Free Tier sedang tercapai (rate limit). Tunggu beberapa saat lalu coba lagi.',
        429
      );
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      if (apiMsg.toLowerCase().includes('api key') || res.status === 401 || res.status === 403) {
        throw new GeminiServiceError(
          'GEMINI_AUTH_ERROR',
          'GEMINI_API_KEY tidak valid atau belum memiliki akses ke model yang dipilih. Periksa konfigurasi .env.local.',
          401
        );
      }
    }
    if (res.status === 503) {
      throw new GeminiServiceError(
        'GEMINI_API_ERROR',
        `Model ${model} sedang mengalami beban tinggi sementara (503).`,
        503
      );
    }
    if (res.status === 404) {
      throw new GeminiServiceError(
        'GEMINI_API_ERROR',
        `Model ${model} tidak tersedia untuk API key ini (404).`,
        404
      );
    }
    throw new GeminiServiceError(
      'GEMINI_API_ERROR',
      `Gemini API mengembalikan error (${res.status}). Silakan coba lagi atau periksa konfigurasi model.`,
      502
    );
  }

  if (!json) {
    throw new GeminiServiceError('GEMINI_API_ERROR', 'Respons kosong dari Gemini API.', 502);
  }

  return json;
}

function normalizeTable(raw: unknown): AiTableData | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (!Array.isArray(candidate.columns) || !Array.isArray(candidate.rows)) return null;

  const columns = candidate.columns
    .map((c) => (c === null || c === undefined ? '' : String(c).trim()))
    .filter((c) => c.length > 0);
  if (columns.length === 0) return null;

  const rows: (string | number | null)[][] = candidate.rows
    .filter((r) => Array.isArray(r))
    .slice(0, 200)
    .map((row) =>
      columns.map((_, idx) => {
        const cell = (row as unknown[])[idx];
        if (cell === null || cell === undefined) return null;
        if (typeof cell === 'number' || typeof cell === 'string') return cell;
        if (typeof cell === 'boolean') return cell ? 'Ya' : 'Tidak';
        return String(cell);
      })
    );

  return {
    title: typeof candidate.title === 'string' && candidate.title.trim() ? candidate.title.trim() : undefined,
    columns,
    rows,
  };
}

/**
 * Fallback parser: extracts a markdown pipe table if Gemini returned markdown instead of JSON
 */
function extractMarkdownTable(text: string): { cleanedText: string; table: AiTableData | null } {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    const headerLine = lines[i].trim();
    const dividerLine = lines[i + 1].trim();
    if (
      headerLine.includes('|') &&
      /^\|?[\s:-]+\|[\s|:-]+$/.test(dividerLine)
    ) {
      const parseRow = (line: string) =>
        line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const columns = parseRow(headerLine).filter(Boolean);
      if (columns.length === 0) continue;

      const rows: (string | number | null)[][] = [];
      let endIdx = i + 2;
      while (endIdx < lines.length && lines[endIdx].trim().includes('|')) {
        const parsed = parseRow(lines[endIdx].trim());
        if (parsed.length > 0) {
          rows.push(columns.map((_, idx) => parsed[idx] ?? null));
        }
        endIdx++;
      }

      if (rows.length > 0) {
        const before = lines.slice(0, i).join('\n').trim();
        const after = lines.slice(endIdx).join('\n').trim();
        const cleanedText = [before, after].filter(Boolean).join('\n\n').trim();
        return {
          cleanedText: cleanedText || 'Berikut ringkasan data yang ditemukan:',
          table: { columns, rows },
        };
      }
    }
  }
  return { cleanedText: text.trim(), table: null };
}

function parseAssistantOutput(rawText: string): {
  answer: string;
  table: AiTableData | null;
  footnote: string | null;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      answer: 'Maaf, saya tidak menerima respons teks dari model AI. Silakan coba ajukan pertanyaan lagi.',
      table: null,
      footnote: null,
    };
  }

  // Strip optional ```json ... ``` code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonCandidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  // Try parsing direct JSON or first JSON object block
  const candidatesToTry = [jsonCandidate];
  const firstBrace = jsonCandidate.indexOf('{');
  const lastBrace = jsonCandidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidatesToTry.push(jsonCandidate.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidatesToTry) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && typeof parsed.answer === 'string') {
        return {
          answer: parsed.answer.trim(),
          table: normalizeTable(parsed.table),
          footnote:
            typeof parsed.footnote === 'string' && parsed.footnote.trim()
              ? parsed.footnote.trim()
              : null,
        };
      }
    } catch {
      // Fall through to markdown parser
    }
  }

  const { cleanedText, table } = extractMarkdownTable(trimmed);
  return {
    answer: cleanedText,
    table,
    footnote: null,
  };
}

export async function runGeminiAssistant(params: {
  message: string;
  history: AiHistoryTurn[];
  user: User;
}): Promise<AiChatResponseData> {
  const { configured, apiKey, model } = getGeminiConfig();

  if (!configured) {
    throw new GeminiServiceError(
      'GEMINI_NOT_CONFIGURED',
      'GEMINI_API_KEY belum diatur di environment server (.env.local). Tambahkan GEMINI_API_KEY dari Google AI Studio (gratis) lalu restart server.',
      503
    );
  }

  const systemInstruction = buildSystemInstruction(params.user);

  const contents: GeminiContent[] = [];
  const recentHistory = params.history.slice(-10);
  for (const turn of recentHistory) {
    if (!turn.content || !turn.content.trim()) continue;
    contents.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.content.slice(0, 2000) }],
    });
  }

  contents.push({
    role: 'user',
    parts: [{ text: params.message }],
  });

  const executedQueries: AiQueryTrace[] = [];
  const candidateModels = Array.from(new Set([model, ...FALLBACK_GEMINI_MODELS]));
  let activeModel = model;

  const callWithFallback = async (turnContents: GeminiContent[]): Promise<GeminiApiResponse> => {
    let lastErr: unknown = null;
    const startIdx = candidateModels.indexOf(activeModel);
    const orderedModels =
      startIdx > 0
        ? [activeModel, ...candidateModels.filter((m) => m !== activeModel)]
        : candidateModels;

    for (const candidateModel of orderedModels) {
      try {
        const res = await callGeminiGenerateContent(
          apiKey,
          candidateModel,
          systemInstruction,
          turnContents
        );
        activeModel = candidateModel;
        return res;
      } catch (err) {
        lastErr = err;
        // Fallback when a specific model is overloaded (503), unavailable (404), or timed out (504)
        if (
          err instanceof GeminiServiceError &&
          (err.status === 503 || err.status === 404 || err.status === 504)
        ) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await callWithFallback(contents);
    const candidate = response.candidates?.[0];
    const parts = candidate?.content?.parts || [];

    const functionCalls = parts.filter((p) => Boolean(p.functionCall?.name));

    if (functionCalls.length > 0) {
      // Append model's function call request turn
      contents.push({
        role: 'model',
        parts,
      });

      // Execute all requested read-only database tools
      const functionResponseParts: GeminiPart[] = [];
      for (const part of functionCalls) {
        const fc = part.functionCall!;
        const { result, trace } = await executeAiTool(fc.name, fc.args || {}, {
          userId: params.user.id,
          roleName: params.user.role_name,
        });
        executedQueries.push(trace);
        functionResponseParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: result,
          },
        });
      }

      contents.push({
        role: 'function',
        parts: functionResponseParts,
      });
      continue;
    }

    const combinedText = parts
      .map((p) => p.text || '')
      .filter(Boolean)
      .join('\n')
      .trim();

    const parsed = parseAssistantOutput(combinedText);

    return {
      answer: parsed.answer,
      table: parsed.table,
      footnote: parsed.footnote,
      queries: executedQueries,
      model: activeModel,
    };
  }

  return {
    answer:
      'Saya telah menjalankan beberapa query untuk menganalisis pertanyaan Anda, namun batas iterasi tercapai. Coba persempit pertanyaan Anda (misalnya sebutkan pipeline atau bulan spesifik).',
    table: null,
    footnote: null,
    queries: executedQueries,
    model: activeModel,
  };
}
