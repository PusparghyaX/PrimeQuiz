import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import { readJsonBody } from '../services/http.ts';
import { rateLimitResponse, refundRateLimits } from '../services/rateLimit.ts';
import { padNormalizedBox } from '../services/scoring.ts';
import type { OptionLetter, WorkerEnv, WorkerVariables } from '../types.ts';

export type DiagramTarget = 'question' | 'option_A' | 'option_B' | 'option_C' | 'option_D';

export interface ParsedDiagramBox {
  id: string;
  box_2d: [number, number, number, number];
  target: DiagramTarget;
  label?: string;
}

export interface ParsedOcrQuestion {
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: OptionLetter | null;
  explanation: string;
  diagrams: ParsedDiagramBox[];
  low_confidence_fields?: string[];
  confidence_notes?: string[];
}

export const ocrRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

ocrRoutes.use('*', requireTeacherAuth);

const OCR_SYSTEM_PROMPT = `You are a precision STEM exam digitizer for physics, chemistry, biology, and mathematics question papers.
Extract EVERY multiple-choice question visible on the uploaded page image or PDF.

Return strictly valid JSON with shape:
{
  "questions": [
    {
      "question_text": "Clean question stem using LaTeX ($...$ or $$...$$) for formulas, fractions, powers, vectors, Greek symbols, and units",
      "option_a": "Option A text (or brief caption if Option A is a diagram)",
      "option_b": "Option B text",
      "option_c": "Option C text",
      "option_d": "Option D text",
      "correct_option": "A" | "B" | "C" | "D",
      "explanation": "Concise step-by-step solution using LaTeX where helpful",
      "low_confidence_fields": ["question_text" | "option_a" | "option_b" | "option_c" | "option_d" | "correct_option" | "diagrams"],
      "confidence_notes": ["Short reason if anything is blurry, ambiguous, or hard to read"],
      "diagrams": [
        {
          "box_2d": [ymin, xmin, ymax, xmax],
          "target": "question" | "option_A" | "option_B" | "option_C" | "option_D"
        }
      ]
    }
  ]
}

CRITICAL RULES:
1. Extract ALL questions on the page in reading order. Strip leading question numbers (like "1.", "Q2)") from question_text and strip option prefixes ("(a)", "A.", "(1)") from option_a..option_d.
2. For EVERY figure, circuit, graph, ray diagram, free-body diagram, geometric figure, table, or chemical structure:
   - Add an entry in "diagrams" with normalized 0..1000 coordinates "box_2d": [ymin, xmin, ymax, xmax].
   - Include ALL labels, axes, arrows, tick marks, and captions belonging to the figure. Do NOT include question paragraph text or unrelated neighboring questions inside the box.
   - Set "target" accurately: "question" if it belongs to the question stem, or "option_A" / "option_B" / "option_C" / "option_D" if the options themselves are diagrams/graphs.
   - If a question has NO figure/diagram, return "diagrams": [].
3. Wrap mathematical expressions, subscripts, superscripts, Greek symbols, and scientific units in LaTeX ($...$ or $$...$$). Remember to double-escape every backslash in JSON strings (e.g. "\\\\frac{1}{2}", "\\\\theta"). Preserve Bengali/Hindi/English text faithfully if present.
4. Determine "correct_option" ("A", "B", "C", or "D"): if an answer key/tick is shown on the page use it; otherwise solve the question carefully and set "correct_option" and "explanation".
5. If any part is blurry, partially cut off, ambiguous, or low confidence, include its field name in "low_confidence_fields" and a short note in "confidence_notes". If everything is clear, return empty arrays.
6. Output ONLY valid JSON.`;

const OCR_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          question_text: { type: 'STRING' },
          option_a: { type: 'STRING' },
          option_b: { type: 'STRING' },
          option_c: { type: 'STRING' },
          option_d: { type: 'STRING' },
          correct_option: { type: 'STRING', enum: ['A', 'B', 'C', 'D'] },
          explanation: { type: 'STRING' },
          low_confidence_fields: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          confidence_notes: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          diagrams: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                box_2d: {
                  type: 'ARRAY',
                  items: { type: 'NUMBER' },
                },
                target: {
                  type: 'STRING',
                  enum: ['question', 'option_A', 'option_B', 'option_C', 'option_D'],
                },
              },
              required: ['box_2d', 'target'],
            },
          },
        },
        required: [
          'question_text',
          'option_a',
          'option_b',
          'option_c',
          'option_d',
          'correct_option',
          'diagrams',
        ],
      },
    },
  },
  required: ['questions'],
};

const VALID_TARGETS = new Set<DiagramTarget>([
  'question',
  'option_A',
  'option_B',
  'option_C',
  'option_D',
]);

const LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D'];

/**
 * Normalizes an OCR answer to A-D. Numeric answers are 1-based
 * (1 -> A, 2 -> B, 3 -> C, 4 -> D) for both numbers and numeric strings.
 * Unknown/unrecognized answers return null instead of silently defaulting
 * to 'A', so the teacher must pick the correct option explicitly.
 */
export function normalizeOcrCorrectOption(raw: unknown): OptionLetter | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const idx = Math.trunc(raw);
    if (idx >= 1 && idx <= 4) return LETTERS[idx - 1];
    return null;
  }
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'A' || s === 'B' || s === 'C' || s === 'D') return s;
  if (/^[1-4]$/.test(s)) return LETTERS[Number(s) - 1];
  const letterMatch = /\b([A-D])\b/.exec(s);
  if (letterMatch) return letterMatch[1] as OptionLetter;
  return null;
}

/**
 * Restores LaTeX commands accidentally turned into JSON control characters
 * when an LLM emits single-escaped `\frac`, `\theta`, `\beta`, `\rho`, `\nu`, etc.
 */
export function sanitizeLatexControlChars(input: string): string {
  if (!input) return '';
  return input
    .replace(/\f(?=[a-zA-Z])/g, '\\f')
    .replace(/\t(?=(?:heta|imes|an|ext|o\b|au|riangle|ilde|op))/g, '\\t')
    .replace(/\x08(?=[a-zA-Z])/g, '\\b')
    .replace(/\r(?=(?:ho|ight|m\b|angle|ad))/g, '\\r')
    .trim();
}

/**
 * Escapes stray single backslashes inside JSON string literals (e.g. `\alpha`, `\sqrt`, `\{`)
 * while preserving valid JSON escapes (`\"`, `\\`, `\/`, `\uXXXX`, `\n`, etc.).
 */
export function repairLatexJson(raw: string): string {
  let out = '';
  let inString = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '\\') {
      const next = raw[i + 1];
      if (!next) {
        out += '\\\\';
        i += 1;
        continue;
      }
      // If it's a valid JSON escape that is NOT a LaTeX command like \frac, \theta, \beta, \rho
      const rest = raw.slice(i + 1);
      const looksLikeLatexCtrl =
        (next === 'f' && /^f(?:rac|orall|lat)/.test(rest)) ||
        (next === 't' && /^t(?:heta|imes|an|ext|au|ilde|o[^a-zA-Z]|riangle)/.test(rest)) ||
        (next === 'b' && /^b(?:eta|ar|inom|old|ig|egin|ackslash)/.test(rest)) ||
        (next === 'r' && /^r(?:ho|ight|angle|m\b|ad)/.test(rest)) ||
        (next === 'n' && /^n(?:u\b|abla|eq|eg|ot|i\b|ewline)/.test(rest));

      if (looksLikeLatexCtrl) {
        out += '\\\\' + next;
        i += 2;
        continue;
      }

      if (next === '"' || next === '\\' || next === '/' || next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
        out += '\\' + next;
        i += 2;
        continue;
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}/.test(raw.slice(i + 2, i + 6))) {
        out += raw.slice(i, i + 6);
        i += 6;
        continue;
      }

      // Invalid JSON escape such as \alpha, \sqrt, \cdot, \{, \}, \pi -> double-escape it
      out += '\\\\' + next;
      i += 2;
      continue;
    }

    // Raw unescaped newlines inside JSON strings
    if (ch === '\n') {
      out += '\\n';
      i += 1;
      continue;
    }
    if (ch === '\r') {
      out += '\\r';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

export function parseJsonRobust(rawText: string): unknown {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const tryParse = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate);
    } catch {
      return JSON.parse(repairLatexJson(candidate));
    }
  };

  try {
    return tryParse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return tryParse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket >= 0 && lastBracket > firstBracket) {
      return tryParse(cleaned.slice(firstBracket, lastBracket + 1));
    }
    throw new Error('Invalid JSON structure from OCR model');
  }
}

function normalizeBoxCoordinates(raw: unknown): [number, number, number, number] | null {
  if (Array.isArray(raw) && raw.length === 4) {
    const nums = raw.map((n) => Number(n));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    const maxVal = Math.max(...nums.map((n) => Math.abs(n)));
    const scale = maxVal > 0 && maxVal <= 1.05 ? 1000 : 1;
    const clamp = (n: number) => Math.max(0, Math.min(1000, Math.round(n * scale)));
    const [ymin, xmin, ymax, xmax] = nums.map(clamp);
    if (ymax <= ymin || xmax <= xmin) return null;
    return [ymin, xmin, ymax, xmax];
  }

  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const x = Number(o.x);
    const y = Number(o.y);
    const width = Number(o.width);
    const height = Number(o.height);
    if ([x, y, width, height].every((n) => Number.isFinite(n)) && width > 0 && height > 0) {
      const scale = Math.max(x + width, y + height) <= 1.05 ? 1000 : 1;
      const clamp = (n: number) => Math.max(0, Math.min(1000, Math.round(n * scale)));
      const box: [number, number, number, number] = [
        clamp(y),
        clamp(x),
        clamp(y + height),
        clamp(x + width),
      ];
      return box[2] > box[0] && box[3] > box[1] ? box : null;
    }
  }
  return null;
}

export function normalizeParsedQuestions(raw: unknown): ParsedOcrQuestion[] {
  const list = Array.isArray((raw as { questions?: unknown[] })?.questions)
    ? (raw as { questions: unknown[] }).questions
    : Array.isArray(raw)
      ? raw
      : [];

  return list
    .slice(0, 100)
    .map((item, qIdx) => {
      const obj = (item || {}) as Record<string, unknown>;
      const legacyOptions = Array.isArray(obj.options)
        ? obj.options.map((o) => sanitizeLatexControlChars(String(o ?? '')))
        : [];

      const questionText = sanitizeLatexControlChars(
        String(obj.question_text ?? obj.question ?? '')
      );
      const optionA = sanitizeLatexControlChars(String(obj.option_a ?? legacyOptions[0] ?? ''));
      const optionB = sanitizeLatexControlChars(String(obj.option_b ?? legacyOptions[1] ?? ''));
      const optionC = sanitizeLatexControlChars(String(obj.option_c ?? legacyOptions[2] ?? ''));
      const optionD = sanitizeLatexControlChars(String(obj.option_d ?? legacyOptions[3] ?? ''));

      const correct_option = normalizeOcrCorrectOption(obj.correct_option ?? obj.answer);

      const diagrams: ParsedDiagramBox[] = [];
      const rawDiagrams = Array.isArray(obj.diagrams) ? obj.diagrams.slice(0, 10) : [];
      rawDiagrams.forEach((d, dIdx) => {
        const dObj = (d || {}) as Record<string, unknown>;
        const coords = normalizeBoxCoordinates(dObj.box_2d ?? dObj.bbox ?? dObj);
        if (!coords) return;

        const targetRaw = String(dObj.target || 'question') as DiagramTarget;
        const target: DiagramTarget = VALID_TARGETS.has(targetRaw) ? targetRaw : 'question';

        const padded = padNormalizedBox(coords, 30);
        diagrams.push({
          id: `box-${qIdx + 1}-${dIdx + 1}-${crypto.randomUUID().slice(0, 6)}`,
          box_2d: padded,
          target,
        });
      });

      if (diagrams.length === 0 && obj.image_bbox) {
        const coords = normalizeBoxCoordinates(obj.image_bbox);
        if (coords) {
          diagrams.push({
            id: `box-${qIdx + 1}-1-${crypto.randomUUID().slice(0, 6)}`,
            box_2d: padNormalizedBox(coords, 30),
            target: 'question',
          });
        }
      }

      const explanationText = sanitizeLatexControlChars(String(obj.explanation || '')).slice(0, 10000);
      const lowFields = new Set<string>();
      const notes: string[] = [];
      const addNote = (msg: string) => {
        if (!notes.includes(msg) && notes.length < 8) notes.push(msg);
      };

      const ALLOWED_CONF_FIELDS = new Set([
        'question_text',
        'option_a',
        'option_b',
        'option_c',
        'option_d',
        'correct_option',
        'diagrams',
      ]);
      if (Array.isArray(obj.low_confidence_fields)) {
        for (const f of obj.low_confidence_fields) {
          const clean = String(f ?? '').trim();
          if (ALLOWED_CONF_FIELDS.has(clean)) lowFields.add(clean);
        }
      }
      if (Array.isArray(obj.confidence_notes)) {
        for (const n of obj.confidence_notes) {
          const clean = String(n ?? '').trim().slice(0, 160);
          if (clean) addNote(clean);
        }
      }

      const hasUnbalancedDollar = (s: string) => {
        const unescaped = s.replace(/\\\$/g, '').replace(/\$\$/g, '');
        return (unescaped.match(/\$/g) || []).length % 2 !== 0;
      };
      const hasSuspiciousText = (s: string) => /[\uFFFD]|\[?\?{3,}\]?/.test(s);

      if (hasUnbalancedDollar(questionText)) {
        lowFields.add('question_text');
        addNote('Check LaTeX math delimiters in question text');
      }
      if (hasSuspiciousText(questionText)) {
        lowFields.add('question_text');
        addNote('Unreadable characters detected in question text');
      }

      const optMap: Array<[OptionLetter, string, string]> = [
        ['A', 'option_a', optionA],
        ['B', 'option_b', optionB],
        ['C', 'option_c', optionC],
        ['D', 'option_d', optionD],
      ];
      for (const [letter, field, val] of optMap) {
        const hasDiag = diagrams.some((d) => d.target === `option_${letter}`);
        const trimmed = val.trim();
        if (!trimmed && !hasDiag) {
          lowFields.add(field);
          addNote(`Option ${letter} is empty`);
        } else if (trimmed.toLowerCase() === `option ${letter.toLowerCase()}`) {
          lowFields.add(field);
          addNote(`Option ${letter} looks like a placeholder`);
        } else if (hasUnbalancedDollar(trimmed) || hasSuspiciousText(trimmed)) {
          lowFields.add(field);
          addNote(`Review Option ${letter} text or math formatting`);
        }
      }

      if (!correct_option) {
        lowFields.add('correct_option');
        addNote('Correct answer not detected');
      }

      const seenTargets = new Set<DiagramTarget>();
      for (const d of diagrams) {
        if (seenTargets.has(d.target)) {
          lowFields.add('diagrams');
          addNote('Multiple diagram boxes share the same target');
          break;
        }
        seenTargets.add(d.target);
      }

      return {
        question_text: questionText.slice(0, 10000),
        option_a: optionA.slice(0, 2000),
        option_b: optionB.slice(0, 2000),
        option_c: optionC.slice(0, 2000),
        option_d: optionD.slice(0, 2000),
        correct_option,
        explanation: explanationText,
        diagrams,
        ...(lowFields.size > 0 ? { low_confidence_fields: Array.from(lowFields) } : {}),
        ...(notes.length > 0 ? { confidence_notes: notes } : {}),
      };
    })
    .filter((q) => q.question_text.length > 0);
}

export function buildModelCandidates(configured?: string): string[] {
  // Prioritize fast, reliably available vision models first
  const defaults = [
    'gemini-3-flash-preview',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-flash-latest',
  ];
  const preferred = (configured || '').trim();
  const deprecated = new Set([
    'gemini-1.5-flash',
    'gemini-1.5-pro',
    'gemini-pro',
    'gemini-2.0-flash',
    'gemini-2.0-pro',
    'gemini-2.0-flash-thinking',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-flash-latest',
  ]);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const m of [preferred && !deprecated.has(preferred) ? preferred : '', ...defaults]) {
    if (!m || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

function buildGenerationConfig(model: string): Record<string, unknown> {
  const cfg: Record<string, unknown> = {
    responseMimeType: 'application/json',
    responseSchema: OCR_RESPONSE_SCHEMA,
  };

  // Gemini 4 series forbids deprecated sampling parameters (temperature, topP, topK)
  if (model.startsWith('gemini-4-')) {
    cfg.thinkingConfig = { thinkingLevel: 'LOW' };
  } else if (model === 'gemini-3.5-flash-lite') {
    cfg.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else if (model.startsWith('gemini-3-')) {
    cfg.thinkingConfig = { thinkingLevel: 'LOW' };
  } else {
    cfg.temperature = 0.1;
  }

  return cfg;
}

function extractGeminiJsonText(data: {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}): string {
  const parts = data.candidates?.[0]?.content?.parts || [];
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const p = parts[i];
    if (!p?.thought && typeof p?.text === 'string' && p.text.trim()) {
      return p.text.trim();
    }
  }
  for (const p of parts) {
    if (typeof p?.text === 'string' && p.text.trim()) {
      return p.text.trim();
    }
  }
  return '';
}

ocrRoutes.post('/parse-page', async (c) => {
  const teacher = c.get('teacher');
  // Validate the request fully BEFORE consuming OCR quota, so malformed
  // or oversized uploads do not burn the teacher's daily allowance.
  const parsed = await readJsonBody<{
    imageBase64?: string;
    fileBase64?: string;
    mimeType?: string;
  }>(c, { maxBytes: 16 * 1024 * 1024 });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const rawBase64 =
    typeof body.imageBase64 === 'string' && body.imageBase64.trim()
      ? body.imageBase64.trim()
      : typeof body.fileBase64 === 'string'
        ? body.fileBase64.trim()
        : '';

  if (!rawBase64) {
    return c.json({ error: 'imageBase64 is required' }, 400);
  }

  const cleanedBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
  if (cleanedBase64.length > 14_000_000) {
    return c.json({ error: 'Page image exceeds 10MB limit' }, 413);
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64.replace(/\s/g, ''))) {
    return c.json({ error: 'imageBase64 is not valid base64' }, 400);
  }

  if (
    body.mimeType !== undefined &&
    (typeof body.mimeType !== 'string' ||
      !/^(image\/(png|jpeg|jpg|webp)|application\/pdf)$/i.test(body.mimeType))
  ) {
    return c.json({ error: 'Unsupported mimeType for OCR' }, 400);
  }
  const mimeType =
    typeof body.mimeType === 'string'
      ? body.mimeType.toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : body.mimeType.toLowerCase()
      : 'image/jpeg';

  // Magic-byte check on the decoded prefix so mislabeled payloads are
  // rejected before quota/upstream spend.
  try {
    const prefix = atob(cleanedBase64.slice(0, 64));
    const bytes = new Uint8Array(prefix.length);
    for (let i = 0; i < prefix.length; i += 1) bytes[i] = prefix.charCodeAt(i);
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isWebp =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    const isPdf = prefix.startsWith('%PDF');
    const matches =
      (mimeType === 'image/png' && isPng) ||
      (mimeType === 'image/jpeg' && isJpeg) ||
      (mimeType === 'image/webp' && isWebp) ||
      (mimeType === 'application/pdf' && isPdf);
    if (!matches) {
      return c.json({ error: 'File content does not match the declared image type' }, 400);
    }
  } catch {
    return c.json({ error: 'imageBase64 is not valid base64' }, 400);
  }

  const apiKey = (c.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || /^(MY_|REPLACE_WITH_|DEMO_|YOUR_)/i.test(apiKey)) {
    return c.json(
      {
        error:
          'GEMINI_API_KEY is not configured yet. Please add your Gemini API key in Settings > Secrets.',
      },
      503
    );
  }

  const ocrChecks = [
    { key: `ocr:day:${teacher.uid}`, limit: 200, windowSec: 86400 },
    { key: `ocr:hour:${teacher.uid}`, limit: 60, windowSec: 3600 },
    // Global caps protect the shared Gemini quota from many accounts.
    { key: 'ocr:global:day', limit: 2000, windowSec: 86400 },
    { key: 'ocr:global:hour', limit: 500, windowSec: 3600 },
  ];
  const quotaNow = Date.now();
  const limited = await rateLimitResponse(c.env.DB, ocrChecks, quotaNow);
  if (limited) return limited;

  const refundQuota = () => refundRateLimits(c.env.DB, ocrChecks, quotaNow);

  // Cap upstream calls per request: at most 3 model attempts within a 24s total wall-clock budget.
  const models = buildModelCandidates(c.env.GEMINI_MODEL).slice(0, 3);
  const deadline = Date.now() + 24_000;
  let lastErrorStatus = 502;
  let lastErrorText = 'Gemini Vision OCR request failed';

  for (const model of models) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 1500) break;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`;

    const generationConfig = buildGenerationConfig(model);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'aistudio-build',
          'x-goog-api-key': apiKey,
        },
        signal: AbortSignal.timeout(Math.min(12_000, remainingMs)),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: OCR_SYSTEM_PROMPT },
                {
                  inline_data: {
                    mime_type: mimeType,
                    data: cleanedBase64,
                  },
                },
              ],
            },
          ],
          generationConfig,
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(
          JSON.stringify({
            event: 'ocr_upstream_error',
            teacherId: teacher.uid,
            model,
            status: res.status,
            body: errText.slice(0, 500),
          })
        );
        lastErrorStatus = res.status;
        lastErrorText = 'OCR service request failed';
        if (res.status === 429) {
          // Quota exhausted: retrying other models only multiplies spend.
          await refundQuota();
          return c.json(
            { error: 'OCR quota exceeded. Please try again later.' },
            429
          );
        }
        if ([404, 500, 502, 503].includes(res.status)) {
          continue;
        }
        // 400 (bad image/request) will fail on every model: do not
        // multiply upstream cost by retrying it elsewhere.
        await refundQuota();
        return c.json({ error: 'Gemini Vision OCR failed. Please try again.' }, 502);
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
        }>;
      };

      const rawText = extractGeminiJsonText(data);
      if (!rawText) {
        console.error(
          JSON.stringify({
            event: 'ocr_empty_response',
            teacherId: teacher.uid,
            model,
          })
        );
        lastErrorText = 'OCR service returned an empty response';
        continue;
      }

      const parsed = parseJsonRobust(rawText);
      const questions = normalizeParsedQuestions(parsed);

      return c.json({
        questions,
        model,
        paddingAppliedPercent: 3,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'ocr_request_error',
          teacherId: teacher.uid,
          model,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      lastErrorText = 'OCR processing failed';
      continue;
    }
  }

  await refundQuota();

  console.error(
    JSON.stringify({
      event: 'ocr_all_models_failed',
      teacherId: teacher.uid,
      lastErrorStatus,
      lastErrorText,
    })
  );

  return c.json(
    {
      error: 'Gemini Vision OCR could not process this page. Please try again.',
      details: lastErrorText,
    },
    lastErrorStatus === 429 ? 429 : 502
  );
});
