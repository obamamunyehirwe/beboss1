export type ReceiptWidth = 32 | 48;

/** Wrap receipt lines to common 58 mm (32 column) and 80 mm (48 column) layouts. */
export function wrapReceiptLines(lines: string[], width: ReceiptWidth): string[] {
  const output: string[] = [];
  const limit = width === 48 ? 48 : 32;

  for (const original of lines) {
    const line = String(original ?? '').replace(/\t/g, '    ').trimEnd();
    if (!line) {
      output.push('');
      continue;
    }

    const words = line.split(/\s+/);
    let current = '';
    for (const word of words) {
      let remaining = word;
      while (remaining.length > limit) {
        if (current) {
          output.push(current);
          current = '';
        }
        output.push(remaining.slice(0, limit));
        remaining = remaining.slice(limit);
      }
      if (!remaining) continue;
      const candidate = current ? current + ' ' + remaining : remaining;
      if (candidate.length > limit) {
        if (current) output.push(current);
        current = remaining;
      } else {
        current = candidate;
      }
    }
    if (current) output.push(current);
  }

  return output;
}
