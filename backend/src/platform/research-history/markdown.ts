/**
 * Script-free markdown and HTML readers for the G1 research workspace.
 *
 * Accepted evidence is never rendered as HTML. Markdown is converted into a small structural
 * model that the UI renders with React elements only, and any legacy HTML artifact is reduced
 * to plain text with scripts, styles, event handlers, frames and external references removed.
 */

import type { ResearchHistoryDocument, ResearchHistoryDocumentBlock } from './contracts.js';

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
  '&apos;': "'", '&nbsp;': ' ', '&hellip;': '…', '&mdash;': '—', '&ndash;': '–',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|hellip|mdash|ndash|#39);/g, (match) => HTML_ENTITIES[match] ?? match);
}

/** Removes inline HTML tags; the workspace never emits markup back to the browser. */
export function stripInlineMarkup(text: string): string {
  return decodeEntities(text.replace(/<\/?[A-Za-z][^>]*>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index];
    if (character === '\\' && trimmed[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (character === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?$/.test(trimmed);
}

/**
 * Converts accepted markdown into a structural model. No raw HTML survives; every block is
 * plain text plus explicit structure.
 */
export function parseMarkdownDocument(source: string): ResearchHistoryDocument {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ResearchHistoryDocumentBlock[] = [];
  let index = 0;

  const flushParagraph = (buffer: string[]) => {
    if (buffer.length === 0) return;
    const text = stripInlineMarkup(buffer.join(' '));
    if (text) blocks.push({ kind: 'paragraph', text });
    buffer.length = 0;
  };

  const paragraphBuffer: string[] = [];

  while (index < lines.length) {
    const line = lines[index];

    const fence = line.match(/^\s*```\s*([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      flushParagraph(paragraphBuffer);
      const language = fence[1] ? fence[1] : null;
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push({ kind: 'code', language, text: body.join('\n') });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph(paragraphBuffer);
      blocks.push({ kind: 'heading', level: heading[1].length, text: stripInlineMarkup(heading[2]) });
      index += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph(paragraphBuffer);
      blocks.push({ kind: 'rule' });
      index += 1;
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph(paragraphBuffer);
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes('|') && lines[index].trim() !== '') {
        rows.push(splitTableRow(lines[index]).map((cell) => stripInlineMarkup(cell)));
        index += 1;
      }
      blocks.push({ kind: 'table', headers: headers.map((cell) => stripInlineMarkup(cell)), rows });
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushParagraph(paragraphBuffer);
      const body: string[] = [];
      while (index < lines.length) {
        const matched = lines[index].match(/^\s*>\s?(.*)$/);
        if (!matched) break;
        body.push(matched[1]);
        index += 1;
      }
      blocks.push({ kind: 'quote', text: stripInlineMarkup(body.join(' ')) });
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (unordered || ordered) {
      flushParagraph(paragraphBuffer);
      const isOrdered = Boolean(ordered);
      const items: string[] = [];
      while (index < lines.length) {
        const current = lines[index];
        const unorderedItem = current.match(/^\s*[-*+]\s+(.*)$/);
        const orderedItem = current.match(/^\s*(\d+)[.)]\s+(.*)$/);
        if (isOrdered && orderedItem) items.push(stripInlineMarkup(orderedItem[2]));
        else if (!isOrdered && unorderedItem) items.push(stripInlineMarkup(unorderedItem[1]));
        else break;
        index += 1;
      }
      blocks.push({ kind: 'list', ordered: isOrdered, items });
      continue;
    }

    if (line.trim() === '') {
      flushParagraph(paragraphBuffer);
      index += 1;
      continue;
    }

    paragraphBuffer.push(line.trim());
    index += 1;
  }

  flushParagraph(paragraphBuffer);
  return { kind: 'doc', blocks };
}

export type HtmlSanitizationResult = {
  text: string;
  removed: {
    scriptBlocks: number;
    styleBlocks: number;
    frames: number;
    eventHandlers: number;
    externalReferences: number;
    javascriptUrls: number;
  };
};

/**
 * Reduces a legacy HTML artifact to plain text.
 *
 * The accepted 794 consolidated presentation is only ever exposed as inert text: no script,
 * no style, no frame, no inline event handler, no external reference and no `javascript:` URL
 * survives. The result is served as `text/plain` with `nosniff`.
 */
export function sanitizeHtmlToText(source: string): HtmlSanitizationResult {
  const removed = {
    scriptBlocks: 0,
    styleBlocks: 0,
    frames: 0,
    eventHandlers: 0,
    externalReferences: 0,
    javascriptUrls: 0,
  };

  let text = source;
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, () => { removed.scriptBlocks += 1; return '\n'; });
  text = text.replace(/<script\b[^>]*>[\s\S]*$/gi, () => { removed.scriptBlocks += 1; return '\n'; });
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, () => { removed.styleBlocks += 1; return '\n'; });
  text = text.replace(/<style\b[^>]*>[\s\S]*$/gi, () => { removed.styleBlocks += 1; return '\n'; });
  text = text.replace(/<(iframe|frame|frameset|object|embed|applet|portal)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, () => { removed.frames += 1; return '\n'; });
  text = text.replace(/<(iframe|frame|frameset|object|embed|applet|portal)\b[^>]*>/gi, () => { removed.frames += 1; return '\n'; });
  text = text.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, () => { removed.eventHandlers += 1; return ''; });
  text = text.replace(/\b(href|src|srcset|data|poster|action|formaction|xlink:href)\s*=\s*("javascript:[^"]*"|'javascript:[^']*'|javascript:[^\s>]+)/gi, () => { removed.javascriptUrls += 1; return ''; });
  text = text.replace(/\b(href|src|srcset|data|poster|action|formaction|xlink:href)\s*=\s*("https?:\/\/[^"]*"|'https?:\/\/[^']*'|"[^"]*\/\/[^"]*"|'[^']*\/\/[^']*')/gi, () => { removed.externalReferences += 1; return ''; });
  text = text.replace(/<link\b[^>]*>/gi, () => { removed.externalReferences += 1; return ''; });
  text = text.replace(/<meta\b[^>]*>/gi, '');
  text = text.replace(/<\/?(p|div|section|article|header|footer|main|aside|nav|tr|li|h1|h2|h3|h4|h5|h6|table|thead|tbody|tfoot|br|hr|pre|blockquote)\b[^>]*>/gi, '\n');
  text = text.replace(/<\/?(td|th)\b[^>]*>/gi, '\t');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').split('\n').map((row) => row.trim()).join('\n').trim();

  return { text, removed };
}
