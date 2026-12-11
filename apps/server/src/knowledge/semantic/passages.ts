/*
 * The passages of a document for search by meaning: its summary and text in
 * pieces of whole paragraphs, each embedded with the document's title, so that
 * a page is found by the part that answers a question and a result can
 * show that part. Changing how documents are cut changes PASSAGES_VERSION,
 * which embeds every document again.
 */

export const PASSAGES_VERSION = 1;

/** Longest passage, in characters (about 300 tokens). */
const MAX_CHARS = 1_200;
/** Most passages of one document; the rest of a very long text is not embedded. */
const MAX_PASSAGES = 200;
/**
 * Most of the title before each passage: a passage and its title stay within
 * about 1,400 characters, well below the 2,048 tokens the embedding service
 * reads of an input (compose.semantic.yaml), so it does not cut ordinary text.
 */
const MAX_HEADING = 200;

export type PassageSource = { ref: string | null; title: string; summary: string; body: string };

/** The document's title as each passage starts, with its reference (`LB-12: …`). */
export function headingOf(document: Pick<PassageSource, "ref" | "title">): string {
  return document.ref ? `${document.ref}: ${document.title}` : document.title;
}

/** A paragraph longer than a passage, cut after sentences (or words, or anywhere). */
function cut(paragraph: string): string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > MAX_CHARS) {
    const window = rest.slice(0, MAX_CHARS);
    const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    const space = window.lastIndexOf(" ");
    const end = sentence > MAX_CHARS / 2 ? sentence + 1 : space > MAX_CHARS / 2 ? space : MAX_CHARS;
    pieces.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** The passages of a document, without the title; at least one (empty for an document with no text). */
export function passagesOf(document: PassageSource): string[] {
  const summary = document.summary.trim();
  const body = document.body.trim();
  const paragraphs = [...(summary && !body.startsWith(summary) ? [summary] : []), ...body.split(/\n\s*\n/)]
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap(cut);
  const passages: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (current && current.length + 2 + paragraph.length > MAX_CHARS) {
      passages.push(current);
      if (passages.length === MAX_PASSAGES) return passages;
      current = "";
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current || passages.length === 0) passages.push(current);
  return passages;
}

/** What the model reads of a passage: the document's title (its start), then the passage. */
export function embeddingText(document: Pick<PassageSource, "ref" | "title">, passage: string): string {
  const heading = headingOf(document).slice(0, MAX_HEADING);
  return passage ? `${heading}\n\n${passage}` : heading;
}
