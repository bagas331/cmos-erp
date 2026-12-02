'use client';

import React, { useState } from 'react';
import {
  Sparkles,
  Download,
  ChevronRight,
  ChevronDown,
  Database,
  Copy,
  Check,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { AiMessage } from '@/lib/ai-assistant-types';
import { exportAiTableToExcelCsv } from '@/lib/ai-export';

interface AiMessageBubbleProps {
  message: AiMessage;
  onRetry?: () => void;
}

/**
 * Safe inline markdown formatter (supports **bold** and `inline code` without dangerouslySetInnerHTML)
 */
function renderInlineTokens(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`c-${keyIdx++}`} className="ai-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

/**
 * Renders safe structured blocks (headings, paragraphs & bullet/numbered lists)
 */
function FormattedAnswer({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    if (listType === 'ol') {
      blocks.push(
        <ol key={`ol-${blockKey++}`}>
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineTokens(item)}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={`ul-${blockKey++}`}>
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineTokens(item)}</li>
          ))}
        </ul>
      );
    }
    listItems = [];
    listType = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const headingMatch = trimmed.match(/^(#{2,4})\s+(.*)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      if (level <= 3) {
        blocks.push(<h3 key={`h3-${blockKey++}`}>{renderInlineTokens(headingText)}</h3>);
      } else {
        blocks.push(<h4 key={`h4-${blockKey++}`}>{renderInlineTokens(headingText)}</h4>);
      }
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.*)$/);

    if (bulletMatch) {
      if (listType === 'ol') flushList();
      listType = 'ul';
      listItems.push(bulletMatch[1]);
    } else if (orderedMatch) {
      if (listType === 'ul') flushList();
      listType = 'ol';
      listItems.push(orderedMatch[1]);
    } else {
      flushList();
      blocks.push(<p key={`p-${blockKey++}`}>{renderInlineTokens(trimmed)}</p>);
    }
  }
  flushList();

  return <div className="ai-prose">{blocks}</div>;
}

export function AiMessageBubble({ message, onRetry }: AiMessageBubbleProps) {
  const [showQueries, setShowQueries] = useState(false);
  const [copied, setCopied] = useState(false);

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="ai-user-bubble">{message.content}</div>
      </div>
    );
  }

  const queries = message.queries || [];
  const table = message.table;
  const rowCount = table?.rows?.length ?? 0;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="flex items-start gap-3">
      {/* AI Avatar Badge */}
      <div
        className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0"
        style={{
          marginTop: '2px',
          background: message.error ? 'var(--sem-danger-bg)' : 'var(--status-submitted-bg)',
          border: `1px solid ${message.error ? 'var(--sem-danger-border)' : 'var(--border-default)'}`,
          color: message.error ? 'var(--sem-danger-text)' : 'var(--status-submitted-text)',
        }}
      >
        {message.error ? (
          <AlertCircle className="w-3.5 h-3.5" />
        ) : (
          <Sparkles className="w-3.5 h-3.5" />
        )}
      </div>

      {/* Assistant Card */}
      <div
        className="ai-assistant-card"
        style={{
          background: message.error ? 'var(--sem-danger-bg)' : 'var(--bg-card)',
          border: `1px solid ${message.error ? 'var(--sem-danger-border)' : 'var(--border-card)'}`,
        }}
      >
        {/* Main Answer */}
        <FormattedAnswer content={message.content} />

        {/* Structured Data Table */}
        {table && table.columns.length > 0 && (
          <div className="ai-table-section">
            {table.title && <div className="ai-table-title">{table.title}</div>}
            <div className="ai-table-wrap">
              <table className="ai-table">
                <thead>
                  <tr>
                    {table.columns.map((col, cIdx) => (
                      <th
                        key={cIdx}
                        style={{
                          borderRight:
                            cIdx < table.columns.length - 1
                              ? '1px solid var(--border-subtle)'
                              : undefined,
                        }}
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={table.columns.length}
                        style={{ textAlign: 'center', color: 'var(--text-muted)' }}
                      >
                        Tidak ada baris data yang cocok.
                      </td>
                    </tr>
                  ) : (
                    table.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {table.columns.map((_, cIdx) => {
                          const cellVal = row[cIdx];
                          const isNumericOrCode =
                            typeof cellVal === 'number' ||
                            (typeof cellVal === 'string' && /^(REQ-|MOT-|\d+(\.\d+)?%?)$/.test(cellVal.trim()));
                          return (
                            <td
                              key={cIdx}
                              className={isNumericOrCode ? 'font-mono text-[11.5px]' : undefined}
                              style={{
                                borderRight:
                                  cIdx < table.columns.length - 1
                                    ? '1px solid var(--border-subtle)'
                                    : undefined,
                              }}
                            >
                              {cellVal === null || cellVal === undefined || cellVal === '' ? '-' : String(cellVal)}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Footnote */}
        {message.footnote && <p className="ai-footnote">{message.footnote}</p>}

        {/* Metadata Footer (Rows returned + Export to Excel + Copy + Retry) */}
        {(table || !message.error || onRetry) && (
          <div className="ai-msg-footer">
            <div className="flex flex-wrap items-center gap-3 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              {table && (
                <>
                  <span className="font-mono">
                    {rowCount} {rowCount === 1 ? 'row' : 'rows'} returned
                  </span>
                  <button
                    type="button"
                    onClick={() => exportAiTableToExcelCsv(table, table.title)}
                    className="inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer hover:underline"
                    style={{ color: 'var(--text-secondary)' }}
                    title="Export tabel ini ke file CSV yang siap dibuka di Microsoft Excel"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export to Excel</span>
                  </button>
                </>
              )}
              {!table && !message.error && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Read-only response
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {message.error && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="btn-ghost text-[11.5px]"
                  style={{ padding: '3px 8px' }}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Coba lagi</span>
                </button>
              )}
              {!message.error && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="btn-ghost text-[11.5px]"
                  style={{ padding: '3px 8px' }}
                  title="Salin jawaban"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3" style={{ color: 'var(--sem-success-text)' }} />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Query Trace Inspector ("> N queries run") */}
        {queries.length > 0 && (
          <div className="ai-query-trace">
            <button
              type="button"
              onClick={() => setShowQueries((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              {showQueries ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>
                {queries.length} {queries.length === 1 ? 'query' : 'queries'} run
              </span>
            </button>

            {showQueries && (
              <div className="ai-trace-list">
                {queries.map((q, idx) => (
                  <div key={idx} className="ai-trace-item">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Database className="w-3 h-3 flex-shrink-0" style={{ color: 'var(--accent-focus)' }} />
                        <span className="font-mono font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {q.tool}
                        </span>
                      </div>
                      <span className="font-mono text-[10.5px] flex-shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {q.rowCount} rows · {q.durationMs}ms
                      </span>
                    </div>
                    <div style={{ marginTop: '4px', color: 'var(--text-secondary)' }}>
                      {q.label}
                    </div>
                    {q.params && Object.keys(q.params).length > 0 && (
                      <div
                        className="font-mono text-[10.5px] break-all"
                        style={{ marginTop: '4px', color: 'var(--text-muted)' }}
                      >
                        params: {JSON.stringify(q.params)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
