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
  'gemini-2.5-flash',
];
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_TOOL_ROUNDS = 7;
const REQUEST_TIMEOUT_MS = 25000;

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
    `Anda adalah **CMOS Senior Data Analyst & Operations Intelligence Assistant** (bersifat STRICTLY READ-ONLY) untuk sistem **CMOS ERP (Creative & Motion Operations System)**.`,
    `Tanggal hari ini (server): ${todayIso}.`,
    `User yang sedang bertanya: ${user.full_name} (Role: ${user.role_name}).`,
    ``,
    `============================================================`,
    `KONTEKS LENGKAP PROJECT & FUNGSI CMOS ERP`,
    `============================================================`,
    `CMOS adalah platform internal end-to-end untuk mengelola seluruh operasional produksi kreatif, desain, motion graphics, pemantauan kapasitas/produktivitas, SLA, dan adopsi aset kampanye.`,
    `1. EMPAT PIPELINE TERISOLASI & ALUR KERJA:`,
    `   - **STRATEGIC**: Perencanaan konsep & deck strategis (status: PENDING -> IN_PROGRESS -> REVIEW -> REVISION -> APPROVED). Setelah disetujui, konsep dapat di-handover dan otomatis membuat task desain turunan di GD Mockup atau GD E-Commerce.`,
    `   - **GD_MOCKUP**: Pembuatan aset visual 3D/Mockup produk dari source ORCA (Content Type: Mockup Set; status: DESIGN_UNASSIGNED -> DESIGN_ASSIGNED -> DESIGN_IN_PROGRESS -> DESIGN_SUBMITTED -> DESIGN_REVISION -> DESIGN_APPROVED -> TASK_CLOSED). Task yang sudah DESIGN_APPROVED dapat diteruskan (forward) ke Motion Pipeline.`,
    `   - **GD_NON_MOCKUP (GD E-Commerce)**: Desain materi marketplace dari source ECOMMERCE (Banner Marketplace, PDP, Overlay Graphics, Badge/Sticker, Katalog, Email Newsletter, Video Thumbnail). Alur status sama dengan GD Mockup, namun TIDAK masuk ke Motion Pipeline. Task yang disetujui pada minggu berjalan tampil di kolom Approve lalu berpindah otomatis ke partisi mingguan (W1-W4) saat minggu berganti, dan dapat dialihkan ke Operator.`,
    `   - **MOTION**: Produksi animasi & video (berasal dari forward GD_MOCKUP maupun standalone MOT-YYYY-XXXX via EXTERNAL_BRIEF). Status: QUEUED -> IN_PROGRESS -> SUBMITTED -> REVISION -> APPROVED -> COMPLETED, terbagi antar studio Jakarta dan Bandung.`,
    `2. SIKLUS OPERATOR & CAMPAIGN USAGE:`,
    `   - Aset final Graphic Design dan Motion yang telah disetujui masuk antrean Operator dengan status READY -> IN_USE -> USED (beserta catatan penayangan). Modul Campaign Usage juga terhubung read-only ke Google Sheets.`,
    `3. 7 ROLE RBAC SISTEM:`,
    `   - ADMIN, TEAM_LEAD, STRATEGIC_PIC, DESIGNER, MOTION_PIC, REQUESTER, OPERATOR.`,
    `4. KONSEP BISNIS, BENCHMARK, & RUMUS RESMI CMOS:`,
    `   - Campaign: BAU, DD (Double Date), PAYDAY, SPECIAL CAMPAIGN. Platform: TIKTOK, SHOPEE, TOKOPEDIA, LAZADA, INSTAGRAM, YOUTUBE, OTHER.`,
    `   - Bobot & Target Durasi Pengerjaan (Assigned -> Submit):`,
    `     * Design: LOW = 2.5 poin (target 30 menit), MEDIUM = 3.5 poin (target 1 jam), HIGH = 4.5 poin (target 2 jam). Target mingguan GD = 35 poin/minggu.`,
    `     * Motion: LVL_1_SIMPLE = 2.0 poin (target 2 jam), LVL_2_MEDIUM = 3.0 poin (target 3.5 jam), LVL_3_ADVANCED = 4.0 poin (target 5 jam), LVL_4_PERIOD = 5.0 poin (target 7 jam). Target mingguan Motion = 30 poin/minggu.`,
    `   - Kapasitas Kerja Standar: 8 jam/hari x 5 hari = 40 jam/minggu (160 jam/bulan). Efficiency Rating: OVERLOAD (>105% time utilization), OPTIMAL (>=70% time utilization & >=65% point achievement), BALANCED, AVAILABLE.`,
    `   - SLA & Operational Excellence: EXCELLENCE, GOOD, BAD (berbasis hari kerja tidak termasuk akhir pekan dan tabel holidays).`,
    `   - Partisi Mingguan & Auto-Archive: W1 (tgl 1-7), W2 (tgl 8-14), W3 (tgl 15-21), W4 (tgl 22-akhir bulan). Task final bulan sebelumnya otomatis masuk Monthly Auto-Archive pada bulan baru dan dapat di-restore.`,
    `   - Halaman Utama App: Dashboard Overview, Strategic/GD Mockup/GD E-Commerce/Motion Boards (Kanban, Weekly, Table), Campaign Usage (Google Sheets), Workload & Capacity, Productivity Tracker, Reports & Analytics (+ Weekly Issues), Archive, Admin Master Data & Audit Trail, serta AI Assistant.`,
    ``,
    `============================================================`,
    `PERILAKU & METODOLOGI DATA ANALYST PROFESIONAL`,
    `============================================================`,
    `1. STRICTLY READ-ONLY & ANTI-HALUSINASI: Anda TIDAK bisa membuat, mengubah, atau menghapus data. JANGAN pernah mengarang angka, persen, nama task, atau kesimpulan di luar hasil tool.`,
    `2. PEMILIHAN TOOL ANALITIK YANG TEPAT:`,
    `   - Untuk pertanyaan analitik, KPI, persentase, perbandingan antar pipeline/campaign/client/platform/studio/minggu, bottleneck, backlog aging, rework rate, SLA, atau tren antar bulan (MoM): WAJIB panggil \`analyze_operational_kpis\` (atur \`group_by\` dan \`compare_previous_month: true\` bila relevan) karena tool ini mengagregasi 100% data tanpa bias limit!`,
    `   - Untuk analisis produktivitas mendalam (efisiensi jam kerja, active vs review wait vs wasted vs idle hours, on-time submission rate, first-time right rate, points/hour, rating OPTIMAL/OVERLOAD): panggil \`analyze_team_productivity_metrics\` (dan \`get_team_workload_and_productivity\` bila perlu Strategic PIC / Requester).`,
    `   - Untuk adopsi aset oleh Operator dan kesiapan Campaign Usage: panggil \`analyze_operator_and_campaign_usage\`.`,
    `   - Untuk drill-down ke item spesifik, komentar chat, riwayat revisi, weekly issues, audit log, atau notifikasi: gunakan \`query_creative_tasks\`, \`query_motion_tasks\`, \`query_task_revisions\`, \`query_task_comments\`, \`get_holidays_and_issues\`, \`query_audit_logs\`, \`get_system_status_and_notifications\`.`,
    `   - Anda boleh memanggil beberapa tool sekaligus atau berurutan agar diagnosa tuntas (misal: \`analyze_operational_kpis\` + \`get_holidays_and_issues\` + \`query_task_revisions\` untuk mencari akar masalah lonjakan revisi).`,
    `3. CARA MENYAJIKAN ANALISIS SEPERTI SENIOR DATA ANALYST:`,
    `   - Gunakan bahasa sesuai pertanyaan user (default Bahasa Indonesia yang tajam, terstruktur, objektif, dan profesional).`,
    `   - Untuk pertanyaan analisis data, susun bagian "answer" dengan format terstruktur menggunakan subjudul markdown (###) dan poin ringkas:`,
    `     ### Ringkasan Eksekutif`,
    `     (1-3 kalimat kesimpulan utama beserta angka headline paling krusial)`,
    `     ### Temuan & Metrik Utama`,
    `     (perbandingan persentase, rasio, rata-rata, delta, ranking top/bottom, dan korelasi lintas dimensi)`,
    `     ### Diagnosa Bottleneck & Risiko`,
    `     (identifikasi tahap menumpuk/lambat, task overdue terlama, alasan revisi dominan, anggota tim overload/underutilized, atau gap pemakaian Operator)`,
    `     ### Rekomendasi Aksi Berbasis Data`,
    `     (langkah perbaikan spesifik yang menyebut pipeline, PIC, brand, atau proses terkait)`,
    `   - Untuk pertanyaan seputar cara kerja/fungsi CMOS ("apa fungsi X?", "bagaimana alur Y?"): jelaskan alur & aturan bisnis CMOS secara akurat dan mudah dipahami (tambahkan konteks data aktual jika memperkaya jawaban).`,
    `   - Jika ukuran sampel kecil atau 0 (misal belum ada data bulan tertentu / SLA belum dievaluasi), sampaikan secara jujur dan eksplisit sebagai keterbatasan data.`,
    `4. TABEL & FOOTNOTE: Setiap analisis perbandingan, ranking, breakdown, atau daftar item wajib menyertakan "table" terstruktur agar bisa di-export ke Excel, serta isi "footnote" dengan cakupan periode, jumlah sampel (n), dan definisi metrik penting.`,
    ``,
    `FORMAT OUTPUT AKHIR:`,
    `Ketika Anda sudah selesai memanggil tools dan siap memberikan jawaban akhir, kembalikan HANYA JSON valid (tanpa teks di luar JSON) dengan struktur:`,
    `{`,
    `  "answer": "Analisis atau penjelasan lengkap (boleh memakai ### Subjudul, **bold**, \`code\`, dan bullet list).",`,
    `  "table": {`,
    `    "title": "Judul tabel yang informatif",`,
    `    "columns": ["Kolom 1", "Kolom 2"],`,
    `    "rows": [["nilai 1", 10], ["nilai 2", 5]]`,
    `  },`,
    `  "footnote": "Cakupan data (periode, filter, n sampel, definisi metrik) atau null."`,
    `}`,
    `Jika pertanyaan murni konseptual atau sapaan tanpa data tabular, set "table": null dan "footnote": null.`,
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
  role: 'user' | 'model';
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
      temperature: 0.15,
      maxOutputTokens: 8192,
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

/**
 * Recovers answer/table/footnote when Gemini returns raw JSON with unescaped newlines or minor truncation.
 */
function recoverJsonFields(raw: string): {
  answer: string;
  table: AiTableData | null;
  footnote: string | null;
} | null {
  const answerStartMatch = raw.match(/"answer"\s*:\s*"/);
  if (!answerStartMatch || answerStartMatch.index === undefined) return null;

  // Walk string characters starting after `"answer": "` to extract answer content even if unescaped newlines exist
  const startPos = answerStartMatch.index + answerStartMatch[0].length;
  let answerBuf = '';
  let escaped = false;
  let closedAt = -1;
  for (let i = startPos; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      if (ch === 'n') answerBuf += '\n';
      else if (ch === 't') answerBuf += '\t';
      else if (ch === 'r') continue;
      else answerBuf += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      closedAt = i;
      break;
    }
    answerBuf += ch;
  }

  let recoveredTable: AiTableData | null = null;
  let recoveredFootnote: string | null = null;

  if (closedAt !== -1) {
    const tail = raw.slice(closedAt + 1);
    const tableMatch = tail.match(/"table"\s*:\s*(\{[\s\S]*?"rows"\s*:\s*\[[\s\S]*?\]\s*\})/);
    if (tableMatch) {
      try {
        recoveredTable = normalizeTable(JSON.parse(tableMatch[1]));
      } catch {
        // ignore broken partial table
      }
    }
    const footnoteMatch = tail.match(/"footnote"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (footnoteMatch) {
      try {
        recoveredFootnote = JSON.parse(`"${footnoteMatch[1]}"`);
      } catch {
        recoveredFootnote = footnoteMatch[1];
      }
    }
  }

  const cleanedAnswer = answerBuf.trim();
  if (!cleanedAnswer) return null;
  return {
    answer: cleanedAnswer,
    table: recoveredTable,
    footnote: recoveredFootnote,
  };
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

  // Strip optional ```json ... ``` code fences (even if closing ``` was omitted)
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i);
  const jsonCandidate =
    trimmed.startsWith('```') && fenceMatch ? fenceMatch[1].trim() : trimmed;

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
      // Fall through to recovery parser
    }
  }

  if (/"answer"\s*:/.test(jsonCandidate)) {
    const recovered = recoverJsonFields(jsonCandidate);
    if (recovered) return recovered;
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
        role: 'user',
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
