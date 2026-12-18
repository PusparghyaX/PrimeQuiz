export type MathToken =
  | { type: 'text'; value: string }
  | { type: 'math'; value: string; display: boolean };

/**
 * Inline $...$ whose content looks like a currency amount in prose rather
 * than LaTeX: "$5 and $10", "$5, fee $10", a bare "$5$". Real math that
 * starts with a digit ("$2x + 3y$", "$5 + 3$") is not matched: it has no
 * trailing space before the closing $, no " and "/" or ", and is not a
 * bare amount.
 */
function isLikelyCurrency(content: string): boolean {
  const trimmed = content.trim();
  if (!/^\d/.test(trimmed)) return false;
  // Bare amount: $5$, $1,000$, $5.50$, $5k$, $50 USD$
  if (/^\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|b|lakh|lakhs|cr|crore|crores|million|billion|rs|usd|inr|eur))?$/i.test(trimmed)) {
    return true;
  }
  // Range or separated amounts: "$5-$10", "$5 - $10", "$5, $10", "$5+$10"
  if (/^\d[\d,]*(?:\.\d+)?\s*(?:[-+,;:/]\s*)+$/.test(trimmed)) {
    return true;
  }
  // "$5 and $10", "$5 to $10", "$5 per $10" without LaTeX markers
  if (
    /^\d[\d,]*(?:\.\d+)?\s+(?:and|or|to|per|for|from|at|in|by|only|each|off|plus|minus|vs)\b/i.test(
      trimmed
    ) &&
    !/[\\^_{}=<>]/.test(trimmed)
  ) {
    return true;
  }
  if (/\s(and|or|to|per)\s/i.test(content) && !/[\\^_{}=<>]/.test(content)) return true;
  // "$5, fee $10" / "$5 + $10": digit-led content ending in whitespace
  // right before the closing $ is prose between two amounts.
  if (/\s$/.test(content)) return true;
  return false;
}

/**
 * Splits mixed prose + LaTeX strings into text and math tokens.
 * Supports:
 *   - Display math: $$...$$ and \[...\]
 *   - Inline math:  $...$  and \(...\)
 * Unmatched delimiters remain plain text. Currency amounts in prose
 * ("$5 and $10") stay plain text instead of becoming math.
 */
export function tokenizeMath(input: string): MathToken[] {
  if (!input) return [];
  const regex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  const tokens: MathToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushText = (value: string) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'text') prev.value += value;
    else tokens.push({ type: 'text', value });
  };

  while ((match = regex.exec(input)) !== null) {
    // Currency guard: emit the opening $ as text and rescan from just
    // after it, so the closing $ can still open real math later
    // ("$5 and $x^2$" keeps the formula).
    if (match[4] !== undefined && isLikelyCurrency(match[4])) {
      pushText(input.slice(lastIndex, match.index + 1));
      lastIndex = match.index + 1;
      regex.lastIndex = lastIndex;
      continue;
    }
    if (match.index > lastIndex) {
      pushText(input.slice(lastIndex, match.index));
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
    pushText(input.slice(lastIndex));
  }

  return tokens;
}

export function containsMathDelimiters(input: string): boolean {
  if (!input) return false;
  return input.includes('$') || input.includes('\\(') || input.includes('\\[');
}
