// ============================================================
// CMOS - AI Assistant Shared Type Definitions
// ============================================================

export interface AiTableData {
  title?: string;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface AiQueryTrace {
  tool: string;
  label: string;
  params: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  table?: AiTableData | null;
  footnote?: string | null;
  queries?: AiQueryTrace[];
  createdAt: string;
  error?: boolean;
  model?: string;
}

export interface AiChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AiMessage[];
}

export interface AiStatusData {
  configured: boolean;
  model: string;
  provider: 'gemini';
  authError?: boolean;
  errorMessage?: string;
}

export interface AiChatResponseData {
  answer: string;
  table?: AiTableData | null;
  footnote?: string | null;
  queries: AiQueryTrace[];
  model: string;
}

export interface AiHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}
