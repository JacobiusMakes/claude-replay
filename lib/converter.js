import { readFile } from 'fs/promises';
import { generateHTML } from './template.js';

// ─── HTML escaping ────────────────────────────────────────────────────────────

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Markdown → HTML (minimal, no deps) ──────────────────────────────────────

function markdownToHTML(text) {
  if (!text) return '';

  // Fenced code blocks ```lang\n...\n```
  text = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const langAttr = lang ? ` class="language-${esc(lang)}"` : '';
    return `<pre><code${langAttr}>${esc(code.replace(/\n$/, ''))}</code></pre>`;
  });

  // Inline code `...`
  text = text.replace(/`([^`\n]+)`/g, (_, code) => `<span class="inline-code">${esc(code)}</span>`);

  // Bold **text** or __text__
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__(.+?)__/g, '<strong>$1</strong>');

  // Italic *text* or _text_
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  text = text.replace(/_([^_\n]+)_/g, '<em>$1</em>');

  // Convert remaining newlines to line breaks (preserve paragraph breaks)
  const lines = text.split('\n');
  const paragraphs = [];
  let current = [];
  for (const line of lines) {
    if (line.trim() === '') {
      if (current.length) {
        paragraphs.push('<p>' + current.join('<br>') + '</p>');
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length) paragraphs.push('<p>' + current.join('<br>') + '</p>');
  return paragraphs.join('\n');
}

// ─── Tool input summariser ────────────────────────────────────────────────────

function summariseInput(toolName, input) {
  if (!input || typeof input !== 'object') return '';

  switch (toolName) {
    case 'Read':
    case 'ctx_read':
      return input.file_path ? `<code>${esc(input.file_path)}</code>` : '';

    case 'Write':
      return input.file_path ? `<code>${esc(input.file_path)}</code>` : '';

    case 'Edit':
    case 'StrReplace':
      return input.file_path ? `<code>${esc(input.file_path)}</code>` : '';

    case 'Bash':
    case 'ctx_shell': {
      const cmd = input.command ?? input.cmd ?? '';
      const short = cmd.length > 120 ? cmd.slice(0, 120) + '…' : cmd;
      return `<code>${esc(short)}</code>`;
    }

    case 'Glob':
      return input.pattern ? `<code>${esc(input.pattern)}</code>` : '';

    case 'Grep':
    case 'ctx_search':
      return input.pattern ? `pattern: <code>${esc(input.pattern)}</code>` : '';

    case 'WebFetch':
    case 'WebSearch':
      return input.url ? `<code>${esc(input.url)}</code>` : (input.query ? esc(input.query) : '');

    default: {
      // Generic: show first string value up to 100 chars
      const firstStr = Object.values(input).find(v => typeof v === 'string');
      if (firstStr) {
        const short = firstStr.length > 100 ? firstStr.slice(0, 100) + '…' : firstStr;
        return esc(short);
      }
      return '';
    }
  }
}

// ─── Tool result summariser ───────────────────────────────────────────────────

function extractResultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(c => {
        if (typeof c === 'string') return c;
        if (c?.type === 'text') return c.text ?? '';
        if (c?.type === 'tool_result') return extractResultText(c.content);
        return '';
      })
      .join('');
  }
  if (content?.text) return content.text;
  return JSON.stringify(content);
}

// ─── Timestamp formatter ──────────────────────────────────────────────────────

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function durationBetween(startMs, endMs) {
  const diff = Math.round((endMs - startMs) / 1000);
  if (diff < 60) return `${diff}s`;
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  if (m < 60) return `${m}m ${s}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ─── JSONL parser ─────────────────────────────────────────────────────────────

function parseJsonlLines(raw) {
  const records = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed));
    } catch {
      // skip malformed lines
    }
  }
  return records;
}

// ─── Message renderer ─────────────────────────────────────────────────────────

let _collapseId = 0;
function collapseId() { return `col-${++_collapseId}`; }

function renderCollapsible(label, innerHTML) {
  const id = collapseId();
  return `<div class="collapsible" id="${id}-toggle">${esc(label)}</div>
<div class="collapse-content" id="${id}-content">${innerHTML}</div>`;
}

function renderToolCall(toolName, input, ts) {
  const summary = summariseInput(toolName, input);
  const inputJSON = JSON.stringify(input, null, 2);
  const detailHTML = inputJSON.length > 300
    ? renderCollapsible('Show full input', `<pre><code>${esc(inputJSON)}</code></pre>`)
    : `<pre><code>${esc(inputJSON)}</code></pre>`;

  return `<div class="tool-call">
  <div class="role tool-role">${ts ? `<span class="timestamp">${esc(fmtTime(ts))}</span>` : ''}Tool Call</div>
  <div class="tool-name">${esc(toolName)}</div>
  ${summary ? `<div class="tool-input-summary">${summary}</div>` : ''}
  <div class="tool-input-detail">${detailHTML}</div>
</div>`;
}

function renderToolResult(content, isError, ts) {
  const text = extractResultText(content);
  const THRESHOLD = 800;
  const errorClass = isError ? ' result-error' : ' result-success';

  const inner = text.length > THRESHOLD
    ? renderCollapsible(
        `Output (${text.length} chars) — click to expand`,
        `<pre><code>${esc(text)}</code></pre>`
      )
    : `<pre><code>${esc(text)}</code></pre>`;

  return `<div class="tool-result${errorClass}">
  <div class="role result-role">${ts ? `<span class="timestamp">${esc(fmtTime(ts))}</span>` : ''}Result${isError ? ' (error)' : ''}</div>
  ${inner}
</div>`;
}

function renderContentBlock(block) {
  if (typeof block === 'string') return `<div class="content">${markdownToHTML(block)}</div>`;

  switch (block.type) {
    case 'text':
      return `<div class="content">${markdownToHTML(block.text)}</div>`;

    case 'thinking':
      return `<div class="message thinking">
  <div class="role thinking-role">Thinking</div>
  <div class="content">${renderCollapsible('Show thinking', `<pre>${esc(block.thinking)}</pre>`)}</div>
</div>`;

    case 'tool_use':
      return renderToolCall(block.name, block.input, null);

    case 'tool_result':
      return renderToolResult(block.content, block.is_error, null);

    default:
      return `<pre><code>${esc(JSON.stringify(block, null, 2))}</code></pre>`;
  }
}

function renderMessage(record) {
  const { type, role, content, timestamp } = record;

  // ── assistant message ──
  if (type === 'assistant' || role === 'assistant') {
    const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
    const inner = blocks.map(renderContentBlock).join('\n');
    return `<div class="message assistant">
  <div class="role assistant-role">${timestamp ? `<span class="timestamp">${esc(fmtTime(timestamp))}</span>` : ''}Assistant</div>
  ${inner}
</div>`;
  }

  // ── user message ──
  if (type === 'user' || role === 'user') {
    const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
    // Separate tool_result blocks from human text
    const toolResults = blocks.filter(b => b?.type === 'tool_result');
    const humanBlocks = blocks.filter(b => b?.type !== 'tool_result');

    const parts = [];
    if (humanBlocks.length) {
      const inner = humanBlocks.map(renderContentBlock).join('\n');
      parts.push(`<div class="message user">
  <div class="role user-role">${timestamp ? `<span class="timestamp">${esc(fmtTime(timestamp))}</span>` : ''}User</div>
  ${inner}
</div>`);
    }
    for (const tr of toolResults) {
      parts.push(renderToolResult(tr.content, tr.is_error, timestamp));
    }
    return parts.join('\n');
  }

  // ── system message ──
  if (type === 'system') return '';

  // ── fallback ──
  return `<pre><code>${esc(JSON.stringify(record, null, 2))}</code></pre>`;
}

// ─── Stats extractor ──────────────────────────────────────────────────────────

function extractStats(records) {
  let model = null;
  let toolCalls = 0;
  let messageCount = 0;
  let firstTs = null;
  let lastTs = null;

  for (const r of records) {
    if (r.type === 'system') continue;

    const ts = r.timestamp ? new Date(r.timestamp).getTime() : null;
    if (ts) {
      if (!firstTs || ts < firstTs) firstTs = ts;
      if (!lastTs || ts > lastTs) lastTs = ts;
    }

    if (r.role === 'assistant' || r.type === 'assistant') {
      messageCount++;
      if (!model && r.model) model = r.model;
      const blocks = Array.isArray(r.content) ? r.content : [];
      for (const b of blocks) {
        if (b?.type === 'tool_use') toolCalls++;
      }
    } else if (r.role === 'user' || r.type === 'user') {
      const blocks = Array.isArray(r.content) ? r.content : [];
      const hasHuman = blocks.some(b => b?.type !== 'tool_result');
      if (hasHuman || typeof r.content === 'string') messageCount++;
    }
  }

  const duration = (firstTs && lastTs && lastTs > firstTs)
    ? durationBetween(firstTs, lastTs)
    : '—';

  return { totalMessages: messageCount, toolCalls, duration, model };
}

// ─── Main convert function ────────────────────────────────────────────────────

export async function convertFile(jsonlPath) {
  const raw = await readFile(jsonlPath, 'utf8');
  const records = parseJsonlLines(raw);

  if (!records.length) throw new Error('No valid JSON lines found in file');

  const stats = extractStats(records);

  const parts = [];
  for (const record of records) {
    const html = renderMessage(record);
    if (html.trim()) parts.push(html);
  }

  const messagesHTML = parts.join('\n');
  const basename = jsonlPath.split('/').pop().replace('.jsonl', '');
  const title = `Session: ${basename}`;

  return generateHTML(title, stats, messagesHTML);
}
