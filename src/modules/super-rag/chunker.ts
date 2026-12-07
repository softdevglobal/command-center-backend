// Adapted from bmspro-trade-adminpanel lib/ai/rag/chunker.ts at commit ab8124c9363f1e76cb33647d9091636bc98720de.
// Changes: strict-mode index checks, and the spreadsheet splitter is left out (knowledge entries are text).

export type TextChunk = { ordinal: number; text: string };

/** Ideal chunk size in characters for ordinary text (about 400 tokens). */
const TARGET_CHARS = 1600;
/** Hard upper limit for a single piece (about 600 tokens). */
const MAX_CHARS = 2400;
/** A last chunk shorter than this is merged into the previous one. */
const MIN_LAST_CHARS = 200;
/** Lists split much smaller, so one item matches closely instead of weakly among ten. */
const LIST_TARGET_CHARS = 450;
const LIST_MAX_ROWS = 4;

/** Cuts at the last space before `max` so a word is never split. */
function cutAtWord(text: string, max: number): [string, string] {
  if (text.length <= max) return [text, ""];
  const space = text.lastIndexOf(" ", max);
  const at = space > max * 0.6 ? space : max;
  return [text.slice(0, at).trimEnd(), text.slice(at).trimStart()];
}

/** Rows like "Starter plan $99", "Item: X | Price: 9", "- Free quotes", "Q: …". */
const ROW_LIKE = /\d|\$|\||\t|^[-•*·]\s|:\s/;

/** A block is a list when it has several short lines that mostly look like rows or items. */
export function isListBlock(lines: string[]): boolean {
  if (lines.length < 4) return false;
  const lengths = lines.map(line => line.length).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] ?? 0;
  const rowLike = lines.filter(line => ROW_LIKE.test(line)).length;
  return median <= 200 && rowLike >= lines.length * 0.6;
}

/** A short line that names what follows: "## Prices", "Our rates:". */
const isLabel = (line: string) => line.length <= 100 && (/^#{1,6}\s/.test(line) || /:$/.test(line));

/** Groups whole lines into small pieces, repeating the label on each. */
function groupLines(lines: string[], label: string, target: number): string[] {
  const pieces: string[] = [];
  let current: string[] = [];
  let size = label.length;
  const flush = () => {
    if (current.length) pieces.push([label, ...current].filter(Boolean).join("\n"));
    current = [];
    size = label.length;
  };
  for (const raw of lines) {
    let rest = raw;
    while (rest) {
      const [line, remainder] = cutAtWord(rest, MAX_CHARS);
      rest = remainder;
      if (current.length && (size + line.length + 1 > target || current.length >= LIST_MAX_ROWS)) flush();
      current.push(line);
      size += line.length + 1;
    }
  }
  flush();
  return pieces;
}

/** Splits an over-long block at line breaks, then sentences, then words, never mid-word. */
function splitLongBlock(block: string): string[] {
  const pieces: string[] = [];
  let current = "";
  const add = (part: string, joiner: string) => {
    if (current && current.length + part.length + joiner.length > TARGET_CHARS) { pieces.push(current); current = ""; }
    current = current ? `${current}${joiner}${part}` : part;
    while (current.length > MAX_CHARS) {
      const [head, tail] = cutAtWord(current, TARGET_CHARS);
      pieces.push(head);
      current = tail;
    }
  };
  for (const line of block.split("\n")) {
    if (line.length <= TARGET_CHARS) { add(line, "\n"); continue; }
    for (const sentence of line.split(/(?<=[.!?])\s+/)) add(sentence, " ");
  }
  if (current) pieces.push(current);
  return pieces;
}

/**
 * Splits an entry into topic-sized chunks. Each chunk starts with the entry title, so a passage
 * like "Yes, $90" still embeds and reads with its topic. Lists become small pieces of whole rows.
 */
export function chunkText(title: string, body: string): TextChunk[] {
  const normalized = body.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}|\n(?=#{1,6}\s)/).map(block => block.trim()).filter(Boolean);
  const chunks: { text: string; list: boolean }[] = [];
  let prose: string[] = [];
  const flushProse = () => {
    let current = "";
    for (const piece of prose) {
      if (current && current.length + piece.length + 2 > TARGET_CHARS) { chunks.push({ text: current, list: false }); current = ""; }
      current = current ? `${current}\n\n${piece}` : piece;
    }
    if (current) chunks.push({ text: current, list: false });
    prose = [];
  };

  for (const block of blocks) {
    const lines = block.split("\n").map(line => line.trim()).filter(Boolean);
    const first = lines[0] ?? "";
    let label = lines.length > 1 && isLabel(first) ? first : "";
    const rows = label ? lines.slice(1) : lines;
    if (isListBlock(rows)) {
      const previous = prose.at(-1);
      if (!label && previous && !previous.includes("\n") && previous.length <= 100) label = prose.pop() ?? "";
      flushProse();
      for (const text of groupLines(rows, label, LIST_TARGET_CHARS)) chunks.push({ text, list: true });
      continue;
    }
    if (block.length <= MAX_CHARS) prose.push(block);
    else prose.push(...splitLongBlock(block));
  }
  flushProse();

  const last = chunks.at(-1), before = chunks.at(-2);
  if (last && before && !last.list && !before.list && last.text.length < MIN_LAST_CHARS) {
    chunks.pop();
    before.text += `\n\n${last.text}`;
  }

  return chunks.map((chunk, ordinal) => ({ ordinal, text: `${title.trim()}\n${chunk.text}` }));
}
