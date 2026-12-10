/** A run of text that is the same in both, only in the old text, or only in the new one. */
export type DiffPart = { kind: "same" | "removed" | "added"; text: string };

/** Words and the white space between them, so joining the tokens gives the text back. */
function tokens(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

/** Above this many token pairs, the diff falls back to "all removed, all added". */
const MAX_CELLS = 4_000_000;

/** A word diff of two texts (longest common subsequence), with neighbouring parts of one kind merged. */
export function diffWords(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  const a = tokens(before);
  const b = tokens(after);
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], text: string) => {
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };

  // Common start and end need no table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  if (start > 0) push("same", a.slice(0, start).join(""));

  if ((middleA.length + 1) * (middleB.length + 1) > MAX_CELLS) {
    if (middleA.length) push("removed", middleA.join(""));
    if (middleB.length) push("added", middleB.join(""));
  } else {
    const rows = middleA.length + 1;
    const cols = middleB.length + 1;
    // lengths[i * cols + j]: the longest common subsequence of middleA[i..] and middleB[j..].
    const lengths = new Uint32Array(rows * cols);
    for (let i = middleA.length - 1; i >= 0; i--)
      for (let j = middleB.length - 1; j >= 0; j--)
        lengths[i * cols + j] =
          middleA[i] === middleB[j]
            ? lengths[(i + 1) * cols + j + 1]! + 1
            : Math.max(lengths[(i + 1) * cols + j]!, lengths[i * cols + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < middleA.length && j < middleB.length) {
      if (middleA[i] === middleB[j]) {
        push("same", middleA[i]!);
        i++;
        j++;
      } else if (lengths[(i + 1) * cols + j]! >= lengths[i * cols + j + 1]!) {
        push("removed", middleA[i]!);
        i++;
      } else {
        push("added", middleB[j]!);
        j++;
      }
    }
    while (i < middleA.length) push("removed", middleA[i++]!);
    while (j < middleB.length) push("added", middleB[j++]!);
  }

  if (endA < a.length) push("same", a.slice(endA).join(""));
  return parts;
}
