export type MathToken =
  | { type: 'text'; value: string }
  | { type: 'math'; value: string; display: boolean };

/**
 * Splits mixed prose + LaTeX strings into text and math tokens.
 * Supports:
 *   - Display math: $$...$$ and \[...\]
 *   - Inline math:  $...$  and \(...\)
 * Unmatched delimiters remain plain text.
 */
export function tokenizeMath(input: string): MathToken[] {
  if (!input) return [];
  const regex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  const tokens: MathToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ type: 'math', value: match[1].trim(), display: true });
    } else if (match[2] !== undefined) {
      tokens.push({ type: 'math', value: match[2].trim(), display: true });
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'math', value: match[3].trim(), display: false });
    } else if (match[4] !== undefined) {
      tokens.push({ type: 'math', value: match[4].trim(), display: false });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return tokens;
}

export function containsMathDelimiters(input: string): boolean {
  if (!input) return false;
  return input.includes('$') || input.includes('\\(') || input.includes('\\[');
}
