import fs from 'node:fs';
import path from 'node:path';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  R2Bucket,
  R2ObjectBody,
  R2PutOptions,
} from '../types.ts';

type TableName =
  | 'teachers'
  | 'batches'
  | 'batch_enrollments'
  | 'exams'
  | 'questions'
  | 'attempts'
  | 'rate_limits'
  | 'deleted_teachers'
  | 'student_accounts'
  | 'media_cleanup_outbox'
  | 'snapshot_media_refs'
  | 'notification_deliveries'
  | 'bot_processed_updates';
type RowRecord = Record<string, unknown>;

interface StoredR2Entry {
  key: string;
  data: Uint8Array;
  contentType: string;
  cacheControl?: string;
}

interface PersistedSnapshot {
  tables: Record<TableName, RowRecord[]>;
  media: Array<{
    key: string;
    dataBase64: string;
    contentType: string;
    cacheControl?: string;
  }>;
}

export class LocalR2Bucket implements R2Bucket {
  private store = new Map<string, StoredR2Entry>();
  private onChange?: () => void;

  setOnChange(cb: () => void) {
    this.onChange = cb;
  }

  exportAll(): PersistedSnapshot['media'] {
    const out: PersistedSnapshot['media'] = [];
    for (const entry of this.store.values()) {
      out.push({
        key: entry.key,
        dataBase64: Buffer.from(entry.data).toString('base64'),
        contentType: entry.contentType,
        cacheControl: entry.cacheControl,
      });
    }
    return out;
  }

  importAll(items: PersistedSnapshot['media']) {
    this.store.clear();
    for (const item of items || []) {
      this.store.set(item.key, {
        key: item.key,
        data: new Uint8Array(Buffer.from(item.dataBase64, 'base64')),
        contentType: item.contentType,
        cacheControl: item.cacheControl,
      });
    }
  }

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string | Blob,
    options?: R2PutOptions
  ): Promise<void> {
    let bytes: Uint8Array;
    if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else if (typeof Blob !== 'undefined' && value instanceof Blob) {
      bytes = new Uint8Array(await value.arrayBuffer());
    } else {
      const reader = (value as ReadableStream<Uint8Array>).getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        if (chunk) {
          chunks.push(chunk);
          total += chunk.byteLength;
        }
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }

    this.store.set(key, {
      key,
      data: bytes,
      contentType: options?.httpMetadata?.contentType || 'image/webp',
      cacheControl: options?.httpMetadata?.cacheControl,
    });
    this.onChange?.();
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    const copy = entry.data.slice();
    return {
      key: entry.key,
      size: copy.byteLength,
      httpMetadata: {
        contentType: entry.contentType,
        cacheControl: entry.cacheControl,
      },
      async arrayBuffer() {
        return copy.buffer;
      },
    };
  }

  async delete(key: string | string[]): Promise<void> {
    const keys = Array.isArray(key) ? key : [key];
    for (const k of keys) this.store.delete(k);
    this.onChange?.();
  }
}

// Minimal SQL WHERE evaluator for the local D1 adapter. Supports the
// expression shapes the Worker actually issues: AND/OR/NOT with
// parentheses, comparisons, IS [NOT] NULL, [NOT] IN, [NOT] LIKE ... ESCAPE,
// arithmetic, COALESCE/LOWER/UPPER/LENGTH/INSTR/SUBSTR, and correlated or
// uncorrelated EXISTS / NOT EXISTS subqueries. Parameters are consumed in
// textual order while parsing, exactly like SQLite binds them.
type WhereNode =
  | { kind: 'or' | 'and'; left: WhereNode; right: WhereNode }
  | { kind: 'not'; operand: WhereNode }
  | { kind: 'cmp'; op: string; left: WhereNode; right: WhereNode }
  | { kind: 'isNull'; negated: boolean; operand: WhereNode }
  | { kind: 'in'; negated: boolean; operand: WhereNode; values: WhereNode[] }
  | { kind: 'like'; negated: boolean; operand: WhereNode; pattern: WhereNode; escape: WhereNode | null }
  | { kind: 'exists'; table: string; alias: string | null; where: WhereNode | null }
  | { kind: 'arith'; op: string; left: WhereNode; right: WhereNode }
  | { kind: 'func'; name: string; args: WhereNode[] }
  | { kind: 'column'; qualifier: string | null; name: string }
  | { kind: 'literal'; value: unknown };

interface WhereScope {
  alias: string | null;
  row: RowRecord;
}

function parseWhere(
  whereClause: string | undefined,
  params: unknown[],
  paramStartIdx: number,
  tables?: Record<TableName, RowRecord[]>,
  defaultAliases?: { mainAlias: string | null; joinAlias: string | null }
): { predicate: (row: RowRecord, joinRow?: RowRecord | null) => boolean; nextParamIdx: number } {
  if (!whereClause || !whereClause.trim()) {
    return { predicate: () => true, nextParamIdx: paramStartIdx };
  }

  const src = whereClause;
  let pos = 0;
  let paramIdx = paramStartIdx;

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  };
  const peekWord = (): string => {
    skipWs();
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos));
    return m ? m[0].toUpperCase() : '';
  };
  const eatWord = (word: string): boolean => {
    if (peekWord() !== word) return false;
    skipWs();
    pos += word.length;
    return true;
  };
  const expectChar = (ch: string) => {
    skipWs();
    if (src[pos] !== ch) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
    pos += 1;
  };

  function parseOr(): WhereNode {
    let left = parseAnd();
    while (eatWord('OR')) left = { kind: 'or', left, right: parseAnd() };
    return left;
  }
  function parseAnd(): WhereNode {
    let left = parseUnary();
    while (eatWord('AND')) left = { kind: 'and', left, right: parseUnary() };
    return left;
  }
  function parseUnary(): WhereNode {
    if (eatWord('NOT')) return { kind: 'not', operand: parseUnary() };
    return parseComparison();
  }
  function parseComparison(): WhereNode {
    const left = parseAdditive();
    if (eatWord('IS')) {
      const negated = eatWord('NOT');
      if (!eatWord('NULL')) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
      return { kind: 'isNull', negated, operand: left };
    }
    const negated = peekWord() === 'NOT';
    if (negated) {
      const save = pos;
      eatWord('NOT');
      if (peekWord() !== 'IN' && peekWord() !== 'LIKE') pos = save;
    }
    if (eatWord('IN')) {
      expectChar('(');
      const values: WhereNode[] = [];
      skipWs();
      if (src[pos] !== ')') {
        values.push(parseAdditive());
        while (true) {
          skipWs();
          if (src[pos] !== ',') break;
          pos += 1;
          values.push(parseAdditive());
        }
      }
      expectChar(')');
      return { kind: 'in', negated, operand: left, values };
    }
    if (eatWord('LIKE')) {
      const pattern = parseAdditive();
      const escape = eatWord('ESCAPE') ? parseAdditive() : null;
      return { kind: 'like', negated, operand: left, pattern, escape };
    }
    skipWs();
    const opMatch = /^(<>|!=|<=|>=|=|<|>)/.exec(src.slice(pos));
    if (opMatch) {
      pos += opMatch[1].length;
      return { kind: 'cmp', op: opMatch[1], left, right: parseAdditive() };
    }
    return left;
  }
  function parseAdditive(): WhereNode {
    let left = parseMultiplicative();
    while (true) {
      skipWs();
      if (src.startsWith('||', pos)) {
        pos += 2;
        left = { kind: 'arith', op: '||', left, right: parseMultiplicative() };
      } else if (src[pos] === '+' || src[pos] === '-') {
        const op = src[pos];
        pos += 1;
        left = { kind: 'arith', op, left, right: parseMultiplicative() };
      } else break;
    }
    return left;
  }
  function parseMultiplicative(): WhereNode {
    let left = parsePrimary();
    while (true) {
      skipWs();
      if (src[pos] === '*' || src[pos] === '/' || src[pos] === '%') {
        const op = src[pos];
        pos += 1;
        left = { kind: 'arith', op, left, right: parsePrimary() };
      } else break;
    }
    return left;
  }
  function parsePrimary(): WhereNode {
    skipWs();
    const ch = src[pos];
    if (ch === '(') {
      pos += 1;
      const inner = parseOr();
      expectChar(')');
      return inner;
    }
    if (ch === '?') {
      pos += 1;
      const value = params[paramIdx];
      paramIdx += 1;
      return { kind: 'literal', value: value ?? null };
    }
    if (ch === "'") {
      pos += 1;
      let value = '';
      while (pos < src.length) {
        if (src[pos] === "'") {
          if (src[pos + 1] === "'") {
            value += "'";
            pos += 2;
          } else {
            pos += 1;
            break;
          }
        } else {
          value += src[pos];
          pos += 1;
        }
      }
      return { kind: 'literal', value };
    }
    if (ch === '-' || ch === '+') {
      const sign = ch === '-' ? -1 : 1;
      pos += 1;
      const operand = parsePrimary();
      return { kind: 'arith', op: '*', left: { kind: 'literal', value: sign }, right: operand };
    }
    const numMatch = /^[0-9]+(?:\.[0-9]+)?/.exec(src.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      return { kind: 'literal', value: Number(numMatch[0]) };
    }
    const word = peekWord();
    if (!word) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
    if (word === 'NULL') {
      eatWord('NULL');
      return { kind: 'literal', value: null };
    }
    if (word === 'EXISTS') {
      eatWord('EXISTS');
      expectChar('(');
      if (!eatWord('SELECT')) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
      skipWs();
      // Skip the select list (only "1" is used) up to FROM.
      const fromIdx = src.slice(pos).search(/\bFROM\b/i);
      if (fromIdx === -1) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
      pos += fromIdx + 4;
      skipWs();
      const tableMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos));
      if (!tableMatch) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
      const table = tableMatch[0];
      pos += table.length;
      let alias: string | null = null;
      const maybeAlias = peekWord();
      if (maybeAlias && maybeAlias !== 'WHERE') {
        alias = maybeAlias.toLowerCase();
        eatWord(maybeAlias);
      }
      const where = eatWord('WHERE') ? parseOr() : null;
      expectChar(')');
      return { kind: 'exists', table, alias, where };
    }
    // Function call or column reference.
    skipWs();
    const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos));
    if (!identMatch) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
    const ident = identMatch[0];
    pos += ident.length;
    skipWs();
    if (src[pos] === '(') {
      pos += 1;
      const args: WhereNode[] = [];
      skipWs();
      if (src[pos] !== ')') {
        args.push(parseOr());
        while (true) {
          skipWs();
          if (src[pos] !== ',') break;
          pos += 1;
          args.push(parseOr());
        }
      }
      expectChar(')');
      return { kind: 'func', name: ident.toUpperCase(), args };
    }
    if (src[pos] === '.') {
      pos += 1;
      const colMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos));
      if (!colMatch) throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
      pos += colMatch[0].length;
      return { kind: 'column', qualifier: ident.toLowerCase(), name: colMatch[0] };
    }
    return { kind: 'column', qualifier: null, name: ident };
  }

  const ast = parseOr();
  skipWs();
  if (pos < src.length) {
    throw new Error(`Unsupported SQL in local D1 adapter: ${src}`);
  }

  const truthy = (v: unknown): boolean => v !== null && v !== undefined && v !== false && v !== 0;

  function evaluate(node: WhereNode, scopes: WhereScope[]): unknown {
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'column': {
        for (let i = scopes.length - 1; i >= 0; i -= 1) {
          const scope = scopes[i];
          if (node.qualifier) {
            if (scope.alias === node.qualifier) return scope.row[node.name] ?? null;
          } else if (node.name in scope.row) {
            return scope.row[node.name] ?? null;
          }
        }
        // Qualified columns whose alias is unknown here (merged JOIN rows
        // lose alias info in this adapter) fall back to the bare column.
        if (node.qualifier) {
          for (let i = scopes.length - 1; i >= 0; i -= 1) {
            if (node.name in scopes[i].row) return scopes[i].row[node.name] ?? null;
          }
        }
        // Column absent from every scope reads as NULL, matching rows that
        // simply never had the column written in this adapter.
        return null;
      }
      case 'and':
        return truthy(evaluate(node.left, scopes)) && truthy(evaluate(node.right, scopes));
      case 'or':
        return truthy(evaluate(node.left, scopes)) || truthy(evaluate(node.right, scopes));
      case 'not': {
        const v = evaluate(node.operand, scopes);
        return v === null || v === undefined ? null : !truthy(v);
      }
      case 'isNull': {
        const v = evaluate(node.operand, scopes);
        const isNull = v === null || v === undefined;
        return node.negated ? !isNull : isNull;
      }
      case 'cmp': {
        const l = evaluate(node.left, scopes);
        const r = evaluate(node.right, scopes);
        if (l === null || l === undefined || r === null || r === undefined) return null;
        switch (node.op) {
          case '=': return l === r;
          case '!=':
          case '<>': return l !== r;
          case '<': return (l as number) < (r as number);
          case '<=': return (l as number) <= (r as number);
          case '>': return (l as number) > (r as number);
          case '>=': return (l as number) >= (r as number);
          default: return null;
        }
      }
      case 'in': {
        const v = evaluate(node.operand, scopes);
        if (v === null || v === undefined) return null;
        const found = node.values.some((item) => evaluate(item, scopes) === v);
        return node.negated ? !found : found;
      }
      case 'like': {
        const v = evaluate(node.operand, scopes);
        const pattern = evaluate(node.pattern, scopes);
        if (v === null || v === undefined || pattern === null || pattern === undefined) return null;
        const esc = node.escape ? String(evaluate(node.escape, scopes) ?? '') : '';
        let regex = '^';
        const pat = String(pattern);
        for (let i = 0; i < pat.length; i += 1) {
          const c = pat[i];
          if (esc && c === esc && i + 1 < pat.length) {
            regex += pat[i + 1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            i += 1;
          } else if (c === '%') regex += '.*';
          else if (c === '_') regex += '.';
          else regex += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        regex += '$';
        const matched = new RegExp(regex, 'is').test(String(v));
        return node.negated ? !matched : matched;
      }
      case 'exists': {
        const rows = tables?.[node.table as TableName];
        if (!rows) throw new Error(`Unknown table: ${node.table}`);
        return rows.some((row) =>
          node.where
            ? truthy(evaluate(node.where, [...scopes, { alias: node.alias, row }]))
            : true
        );
      }
      case 'arith': {
        const l = evaluate(node.left, scopes);
        const r = evaluate(node.right, scopes);
        if (l === null || l === undefined || r === null || r === undefined) return null;
        if (node.op === '||') return `${l}${r}`;
        const ln = Number(l);
        const rn = Number(r);
        switch (node.op) {
          case '+': return ln + rn;
          case '-': return ln - rn;
          case '*': return ln * rn;
          case '/': return rn === 0 ? null : ln / rn;
          case '%': return rn === 0 ? null : ln % rn;
          default: return null;
        }
      }
      case 'func': {
        const args = node.args.map((a) => evaluate(a, scopes));
        switch (node.name) {
          case 'COALESCE':
            return args.find((a) => a !== null && a !== undefined) ?? null;
          case 'LOWER':
            return args[0] === null || args[0] === undefined ? null : String(args[0]).toLowerCase();
          case 'UPPER':
            return args[0] === null || args[0] === undefined ? null : String(args[0]).toUpperCase();
          case 'LENGTH':
            return args[0] === null || args[0] === undefined ? null : String(args[0]).length;
          case 'INSTR': {
            if (args[0] === null || args[0] === undefined || args[1] === null || args[1] === undefined) return null;
            return String(args[0]).indexOf(String(args[1])) + 1;
          }
          case 'SUBSTR': {
            if (args[0] === null || args[0] === undefined || args[1] === null || args[1] === undefined) return null;
            const str = String(args[0]);
            let start = Number(args[1]);
            if (start > 0) start -= 1;
            else if (start < 0) start = Math.max(0, str.length + start);
            return args[2] === null || args[2] === undefined
              ? str.slice(start)
              : str.slice(start, start + Number(args[2]));
          }
          default:
            throw new Error(`Unsupported SQL function in local D1 adapter: ${node.name}`);
        }
      }
      default:
        return null;
    }
  }

  return {
    predicate: (row, joinRow) => {
      const scopes: WhereScope[] = [
        { alias: defaultAliases?.mainAlias ?? null, row },
        ...(joinRow ? [{ alias: defaultAliases?.joinAlias ?? null, row: joinRow }] : []),
      ];
      return truthy(evaluate(ast, scopes));
    },
    nextParamIdx: paramIdx,
  };
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'") {
      if (inQuote && input[i + 1] === "'") {
        i += 1;
      } else {
        inQuote = !inQuote;
      }
      continue;
    }
    if (inQuote) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

interface ScopedRow {
  main: RowRecord;
  join: RowRecord | null;
  mainAlias: string | null;
  joinAlias: string | null;
}

function readScopedColumn(sr: ScopedRow, rawRef: string): unknown {
  const trimmed = rawRef.trim();
  if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split('.');
  if (parts.length === 2) {
    const qualifier = parts[0].toLowerCase();
    const col = parts[1];
    if (sr.joinAlias && qualifier === sr.joinAlias) return sr.join ? (sr.join[col] ?? null) : null;
    if (sr.mainAlias && qualifier === sr.mainAlias) return sr.main[col] ?? null;
    if (col in sr.main) return sr.main[col];
    if (sr.join && col in sr.join) return sr.join[col];
    return undefined;
  }
  const col = parts[0];
  if (col in sr.main) return sr.main[col];
  if (sr.join && col in sr.join) return sr.join[col];
  return undefined;
}

function evalOrderExpr(exprRaw: string, sr: ScopedRow): unknown {
  const trimmed = exprRaw.trim();
  const coalesceMatch = /^COALESCE\((.+)\)$/i.exec(trimmed);
  if (coalesceMatch) {
    for (const arg of splitTopLevelCommas(coalesceMatch[1])) {
      if (/^[0-9]+$/.test(arg)) return Number(arg);
      const val = readScopedColumn(sr, arg);
      if (val !== null && val !== undefined) return val;
    }
    return null;
  }
  return readScopedColumn(sr, trimmed);
}

function applyOrderByScoped(rows: ScopedRow[], orderClause: string | undefined): ScopedRow[] {
  if (!orderClause || !orderClause.trim()) return rows;
  const specs = splitTopLevelCommas(orderClause)
    .map((part) => {
      const m = /^(.+?)\s+(ASC|DESC)$/i.exec(part.trim());
      if (m) return { expr: m[1].trim(), dir: m[2].toUpperCase() };
      return part.trim() ? { expr: part.trim(), dir: 'ASC' } : null;
    })
    .filter(Boolean) as Array<{ expr: string; dir: string }>;

  return [...rows].sort((a, b) => {
    for (const { expr, dir } of specs) {
      const av = evalOrderExpr(expr, a);
      const bv = evalOrderExpr(expr, b);
      if (av === bv) continue;
      if (av === null || av === undefined) return dir === 'ASC' ? 1 : -1;
      if (bv === null || bv === undefined) return dir === 'ASC' ? -1 : 1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      if (cmp !== 0) return dir === 'DESC' ? -cmp : cmp;
    }
    return 0;
  });
}

export class LocalD1Database implements D1Database {
  public tables: Record<TableName, RowRecord[]> = {
    teachers: [],
    batches: [],
    batch_enrollments: [],
    exams: [],
    questions: [],
    attempts: [],
    rate_limits: [],
    deleted_teachers: [],
    student_accounts: [],
    media_cleanup_outbox: [],
    snapshot_media_refs: [],
    notification_deliveries: [],
    bot_processed_updates: [],
  };

  private onChange?: () => void;

  setOnChange(cb: () => void) {
    this.onChange = cb;
  }

  prepare(query: string): D1PreparedStatement {
    const db = this;
    let boundParams: unknown[] = [];

    const execute = <T = RowRecord>(): D1Result<T> => {
      const sql = query.replace(/\s+/g, ' ').trim();

      const selectMatch =
        /^SELECT\s+(DISTINCT\s+)?(.+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+(?!WHERE\b|(?:LEFT\s+|INNER\s+)?JOIN\b|GROUP\b|ORDER\b|LIMIT\b)(\w+))?(?:\s+(LEFT\s+|INNER\s+)?JOIN\s+([a-zA-Z0-9_]+)(?:\s+(?!ON\b)(\w+))?\s+ON\s+([a-zA-Z0-9_.]+)\s*=\s*([a-zA-Z0-9_.]+))?(?:\s+WHERE\s+(.+?))?(?:\s+GROUP\s+BY\s+([a-zA-Z0-9_.]+))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?(?:\s+OFFSET\s+(\d+|\?))?$/i.exec(
          sql
        );
      if (selectMatch) {
        const [, distinctRaw, colsRaw, tableNameRaw, aliasRaw, joinKindRaw, joinTableRaw, joinAliasRaw, joinLeft, joinRight, whereRaw, groupRaw, orderRaw, limitRaw, offsetRaw] =
          selectMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);

        const mainAlias = (aliasRaw || tableNameRaw).toLowerCase();
        const joinAlias = joinTableRaw ? (joinAliasRaw || joinTableRaw).toLowerCase() : null;
        const isLeftJoin = Boolean(joinKindRaw && /^LEFT\b/i.test(joinKindRaw.trim()));

        let scopedRows: ScopedRow[] = table.map((r) => ({
          main: { ...r },
          join: null,
          mainAlias,
          joinAlias: null,
        }));
        if (joinTableRaw) {
          const joinTable = db.tables[joinTableRaw as TableName];
          if (!joinTable) throw new Error(`Unknown table: ${joinTableRaw}`);
          const leftCol = (joinLeft || '').split('.').pop() as string;
          const rightCol = (joinRight || '').split('.').pop() as string;
          const leftIsMain = (joinLeft || '').toLowerCase().startsWith(`${mainAlias}.`);
          const mainCol = leftIsMain ? leftCol : rightCol;
          const joinCol = leftIsMain ? rightCol : leftCol;
          const joined: ScopedRow[] = [];
          for (const sr of scopedRows) {
            let matchedAny = false;
            for (const jr of joinTable) {
              if (sr.main[mainCol] === jr[joinCol]) {
                matchedAny = true;
                joined.push({
                  main: sr.main,
                  join: { ...jr },
                  mainAlias,
                  joinAlias,
                });
              }
            }
            if (!matchedAny && isLeftJoin) {
              joined.push({
                main: sr.main,
                join: null,
                mainAlias,
                joinAlias,
              });
            }
          }
          scopedRows = joined;
        }

        const { predicate, nextParamIdx } = parseWhere(whereRaw, boundParams, 0, db.tables, {
          mainAlias,
          joinAlias,
        });
        const matched = applyOrderByScoped(
          scopedRows.filter((sr) => predicate(sr.main, sr.join)),
          orderRaw
        );

        const cols = colsRaw.trim();
        const hasAggregateFn = /\b(?:COUNT|AVG|MAX|MIN|SUM)\s*\(/i.test(cols);
        let projected: RowRecord[];
        if (groupRaw || hasAggregateFn) {
          const groupRef = groupRaw ? groupRaw.trim() : null;
          const groupColName = groupRef ? (groupRef.split('.').pop() as string) : null;
          const groups = new Map<unknown, ScopedRow[]>();
          for (const sr of matched) {
            const key = groupRef ? readScopedColumn(sr, groupRef) : '__all__';
            const list = groups.get(key) || [];
            list.push(sr);
            groups.set(key, list);
          }
          if (!groupRaw && groups.size === 0) groups.set('__all__', []);
          projected = [...groups.entries()].map(([key, list]) => {
            const out: RowRecord = {};
            for (const colRaw of splitTopLevelCommas(cols)) {
              const countMatch = /^COUNT\(\*\)(?:\s+AS\s+(\w+))?$/i.exec(colRaw);
              if (countMatch) {
                out[countMatch[1] || 'count'] = list.length;
                continue;
              }
              const aggMatch = /^(AVG|MAX|MIN|SUM)\(([a-zA-Z0-9_.]+)\)(?:\s+AS\s+(\w+))?$/i.exec(
                colRaw
              );
              if (aggMatch) {
                const fn = aggMatch[1].toUpperCase();
                const colRef = aggMatch[2];
                const outName = aggMatch[3] || `${fn.toLowerCase()}_${colRef.split('.').pop()}`;
                const nums = list
                  .map((sr) => readScopedColumn(sr, colRef))
                  .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
                if (nums.length === 0) {
                  out[outName] = null;
                } else if (fn === 'AVG') {
                  out[outName] = nums.reduce((acc, v) => acc + v, 0) / nums.length;
                } else if (fn === 'SUM') {
                  out[outName] = nums.reduce((acc, v) => acc + v, 0);
                } else if (fn === 'MAX') {
                  out[outName] = Math.max(...nums);
                } else {
                  out[outName] = Math.min(...nums);
                }
                continue;
              }
              const aliasMatch = /^([a-zA-Z0-9_.]+)\s+AS\s+(\w+)$/i.exec(colRaw);
              if (aliasMatch) {
                const col = aliasMatch[1].split('.').pop() as string;
                out[aliasMatch[2]] =
                  groupColName === col ? key : list[0] ? readScopedColumn(list[0], aliasMatch[1]) : undefined;
                continue;
              }
              const col = colRaw.split('.').pop() as string;
              out[col] = groupColName === col ? key : list[0] ? readScopedColumn(list[0], colRaw) : undefined;
            }
            return out;
          });
        } else if (cols === '*') {
          projected = matched.map((sr) => (sr.join ? { ...sr.join, ...sr.main } : sr.main));
        } else {
          const specs = splitTopLevelCommas(cols);
          projected = matched.map((sr) => {
            const out: RowRecord = {};
            for (const colRaw of specs) {
              const aliasMatch = /^([a-zA-Z0-9_.]+)\s+AS\s+(\w+)$/i.exec(colRaw);
              if (aliasMatch) {
                out[aliasMatch[2]] = readScopedColumn(sr, aliasMatch[1]);
              } else {
                const col = colRaw.split('.').pop() as string;
                out[col] = readScopedColumn(sr, colRaw);
              }
            }
            return out;
          });
        }

        if (distinctRaw) {
          const seen = new Set<string>();
          projected = projected.filter((r) => {
            const key = JSON.stringify(r);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }

        if (offsetRaw) {
          const offset =
            offsetRaw === '?' ? Number(boundParams[nextParamIdx + (limitRaw === '?' ? 1 : 0)]) : Number(offsetRaw);
          if (Number.isFinite(offset) && offset > 0) projected = projected.slice(offset);
        }
        if (limitRaw) {
          const limit =
            limitRaw === '?' ? Number(boundParams[nextParamIdx]) : Number(limitRaw);
          if (Number.isFinite(limit)) projected = projected.slice(0, limit);
        }

        return {
          results: projected as T[],
          success: true,
          meta: { changes: 0 },
        };
      }

      const insertSelectMatch =
        /^INSERT\s+INTO\s+([a-zA-Z0-9_]+)\s*\((.+?)\)\s+SELECT\s+([?,\s]+)\s+WHERE\s+(.+)$/i.exec(
          sql
        );
      if (insertSelectMatch) {
        const [, tableNameRaw, colsRaw, selectRaw, whereRaw] = insertSelectMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error('Unknown table in INSERT SELECT');
        const cols = colsRaw.split(',').map((c) => c.trim());
        const selectCount = selectRaw.split(',').filter((x) => x.trim() === '?').length;
        const { predicate } = parseWhere(whereRaw, boundParams, selectCount, db.tables);
        if (!predicate({})) {
          return { results: [], success: true, meta: { changes: 0 } };
        }
        const row: RowRecord = {};
        cols.forEach((col, i) => {
          row[col] = boundParams[i] ?? null;
        });
        if (tableNameRaw === 'attempts' && row.answers_seq === undefined) row.answers_seq = 0;
        // Mirror active-attempt partial unique indexes.
        if (tableNameRaw === 'attempts' && row.status === 'in_progress') {
          const conflict = table.find(
            (existing) =>
              existing.status === 'in_progress' &&
              existing.exam_id === row.exam_id &&
              ((row.student_tg_id != null && existing.student_tg_id === row.student_tg_id) ||
                (row.student_client_id != null &&
                  existing.student_client_id === row.student_client_id))
          );
          if (conflict) {
            throw new Error(
              'UNIQUE constraint failed: attempts.exam_id, attempts.student_identity (in_progress)'
            );
          }
        }
        const pkCols: Record<string, string[]> = {
          teachers: ['id', 'email'],
          batches: ['id', 'join_code'],
          exams: ['id', 'public_code'],
          questions: ['id'],
          attempts: ['id'],
          media_cleanup_outbox: ['key'],
        };
        for (const col of pkCols[tableNameRaw] ?? []) {
          if (
            row[col] !== null &&
            row[col] !== undefined &&
            table.some((existing) => existing[col] === row[col])
          ) {
            throw new Error(`UNIQUE constraint failed: ${tableNameRaw}.${col}`);
          }
        }
        table.push(row);
        db.onChange?.();
        return { results: [], success: true, meta: { changes: 1 } };
      }

      const insertMatch =
        /^INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+([a-zA-Z0-9_]+)\s*\((.+?)\)\s*VALUES\s*\((.+?)\)(?:\s+ON\s+CONFLICT\(([^)]+)\)\s+DO\s+UPDATE\s+SET\s+(\w+)\s*=\s*\5\s*\+\s*1)?(?:\s+RETURNING\s+(\w+))?$/i.exec(
          sql
        );
      if (insertMatch) {
        const [, tableNameRaw, colsRaw, valuesRaw, conflictColsRaw, incrementCol, returningCol] =
          insertMatch;
        const orIgnoreRaw = /^INSERT\s+OR\s+IGNORE\b/i.test(sql);
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const cols = colsRaw.split(',').map((c) => c.trim());
        const valTokens = splitTopLevelCommas(valuesRaw);
        const row: RowRecord = {};
        let paramIdx = 0;
        cols.forEach((col, i) => {
          const tok = (valTokens[i] ?? '?').trim();
          if (tok === '?') {
            row[col] = boundParams[paramIdx++] ?? null;
          } else if (/^NULL$/i.test(tok)) {
            row[col] = null;
          } else if (tok.startsWith("'") && tok.endsWith("'")) {
            row[col] = tok.slice(1, -1).replace(/''/g, "'");
          } else if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(tok)) {
            row[col] = Number(tok);
          } else {
            row[col] = boundParams[paramIdx++] ?? null;
          }
        });
        // Column defaults from migrations
        if (tableNameRaw === 'teachers' && row.token_version === undefined) {
          row.token_version = 0;
        }
        if (tableNameRaw === 'teachers' && row.password_hash === undefined) {
          row.password_hash = '';
        }
        if (tableNameRaw === 'teachers' && row.timezone === undefined) {
          row.timezone = 'Asia/Kolkata';
        }
        if (tableNameRaw === 'teachers' && row.photo_url === undefined) {
          row.photo_url = '';
        }
        if (tableNameRaw === 'exams' && row.question_revision === undefined) {
          row.question_revision = 1;
        }
        if (tableNameRaw === 'exams' && row.delivery_channel === undefined) {
          row.delivery_channel = 'both';
        }
        if (tableNameRaw === 'attempts' && row.answers_seq === undefined) {
          row.answers_seq = 0;
        }
        if (tableNameRaw === 'attempts' && row.question_revision === undefined) {
          row.question_revision = 1;
        }

        const uniqueViolation = (colsToCheck: string[]): boolean =>
          table.some((existing) =>
            colsToCheck.every(
              (col) => row[col] !== null && row[col] !== undefined && existing[col] === row[col]
            )
          );

        // ON CONFLICT ... DO UPDATE SET col = col + 1 (rate_limits upsert)
        if (conflictColsRaw && incrementCol) {
          const conflictCols = conflictColsRaw.split(',').map((c) => c.trim());
          const existing = table.find((r) =>
            conflictCols.every((col) => r[col] === row[col])
          );
          if (existing) {
            existing[incrementCol] = Number(existing[incrementCol] || 0) + 1;
            db.onChange?.();
            return {
              results: (returningCol
                ? [{ [returningCol]: existing[returningCol] }]
                : []) as T[],
              success: true,
              meta: { changes: 1 },
            };
          }
          table.push(row);
          db.onChange?.();
          return {
            results: (returningCol ? [{ [returningCol]: row[returningCol] }] : []) as T[],
            success: true,
            meta: { changes: 1 },
          };
        }

        // Mirror SQLite unique constraints / indexes
        const uniqueSets: string[][] = [];
        if (tableNameRaw === 'teachers') uniqueSets.push(['id'], ['email']);
        if (tableNameRaw === 'batches') uniqueSets.push(['id'], ['join_code']);
        if (tableNameRaw === 'exams') uniqueSets.push(['id'], ['public_code']);
        if (tableNameRaw === 'questions') uniqueSets.push(['id']);
        if (tableNameRaw === 'attempts') uniqueSets.push(['id']);
        if (tableNameRaw === 'batch_enrollments') {
          uniqueSets.push(['id'], ['batch_id', 'student_tg_id'], ['batch_id', 'student_client_id']);
        }
        if (tableNameRaw === 'rate_limits') uniqueSets.push(['key', 'window_start']);
        if (tableNameRaw === 'deleted_teachers') uniqueSets.push(['id']);
        if (tableNameRaw === 'student_accounts') {
          uniqueSets.push(['id'], ['firebase_uid'], ['email']);
        }
        if (tableNameRaw === 'media_cleanup_outbox') uniqueSets.push(['key']);
        if (tableNameRaw === 'snapshot_media_refs') uniqueSets.push(['attempt_id', 'media_key']);
        if (tableNameRaw === 'notification_deliveries') {
          uniqueSets.push(['exam_id', 'notification_type', 'student_tg_id']);
        }
        if (tableNameRaw === 'bot_processed_updates') uniqueSets.push(['update_id']);
        for (const colsToCheck of uniqueSets) {
          if (uniqueViolation(colsToCheck)) {
            if (orIgnoreRaw) {
              return { results: [], success: true, meta: { changes: 0 } };
            }
            throw new Error(
              `UNIQUE constraint failed: ${colsToCheck.map((c) => `${tableNameRaw}.${c}`).join(', ')}`
            );
          }
        }

        // Mirror SQLite partial unique indexes on active in-progress attempts
        if (tableNameRaw === 'attempts' && row.status === 'in_progress') {
          const conflict = table.find((existing) => {
            if (existing.status !== 'in_progress' || existing.exam_id !== row.exam_id) {
              return false;
            }
            if (row.student_tg_id != null && existing.student_tg_id === row.student_tg_id) {
              return true;
            }
            if (
              row.student_client_id != null &&
              existing.student_client_id === row.student_client_id
            ) {
              return true;
            }
            return false;
          });
          if (conflict) {
            throw new Error(
              'UNIQUE constraint failed: attempts.exam_id, attempts.student_identity (in_progress)'
            );
          }
        }

        table.push(row);
        db.onChange?.();
        return {
          results: [],
          success: true,
          meta: { changes: 1 },
        };
      }

      const updateMatch =
        /^UPDATE\s+([a-zA-Z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+?))?$/i.exec(sql);
      if (updateMatch) {
        const [, tableNameRaw, setRaw, whereRaw] = updateMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const assignments = splitTopLevelCommas(setRaw);
        let pIdx = 0;
        const updates: Array<{ col: string; val: unknown }> = [];
        for (const assign of assignments) {
          const nullMatch = /^([a-zA-Z0-9_]+)\s*=\s*NULL$/i.exec(assign);
          if (nullMatch) {
            updates.push({ col: nullMatch[1], val: null });
            continue;
          }
          const paramMatch = /^([a-zA-Z0-9_]+)\s*=\s*\?$/.exec(assign);
          if (paramMatch) {
            updates.push({ col: paramMatch[1], val: boundParams[pIdx] ?? null });
            pIdx += 1;
            continue;
          }
          const strMatch = /^([a-zA-Z0-9_]+)\s*=\s*'((?:''|[^'])*)'$/.exec(assign);
          if (strMatch) {
            updates.push({ col: strMatch[1], val: strMatch[2].replace(/''/g, "'") });
            continue;
          }
          const numMatch = /^([a-zA-Z0-9_]+)\s*=\s*(-?[0-9]+(?:\.[0-9]+)?)$/.exec(assign);
          if (numMatch) {
            updates.push({ col: numMatch[1], val: Number(numMatch[2]) });
            continue;
          }
          const incrMatch = /^([a-zA-Z0-9_]+)\s*=\s*\1\s*\+\s*(\?|[0-9]+)$/.exec(assign);
          if (incrMatch) {
            const delta =
              incrMatch[2] === '?' ? Number(boundParams[pIdx++]) : Number(incrMatch[2]);
            updates.push({ col: incrMatch[1], val: { __increment: delta } });
          }
        }
        const { predicate } = parseWhere(whereRaw, boundParams, pIdx, db.tables);
        let changes = 0;
        for (const row of table) {
          if (predicate(row)) {
            for (const { col, val } of updates) {
              if (val && typeof val === 'object' && '__increment' in val) {
                row[col] =
                  Number(row[col] || 0) +
                  Number((val as { __increment: number }).__increment);
              } else {
                row[col] = val;
              }
            }
            changes += 1;
          }
        }
        if (changes > 0) db.onChange?.();
        return {
          results: [],
          success: true,
          meta: { changes },
        };
      }

      const deleteMatch = /^DELETE\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+?))?$/i.exec(sql);
      if (deleteMatch) {
        const [, tableNameRaw, whereRaw] = deleteMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const { predicate } = parseWhere(whereRaw, boundParams, 0, db.tables);
        const before = table.length;
        db.tables[tableNameRaw as TableName] = table.filter((row) => !predicate(row));
        const changes = before - db.tables[tableNameRaw as TableName].length;
        if (changes > 0) db.onChange?.();
        return {
          results: [],
          success: true,
          meta: { changes },
        };
      }

      throw new Error(`Unsupported SQL in local D1 adapter: ${sql}`);
    };

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        boundParams = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const res = execute<Record<string, unknown>>();
        const row = res.results[0];
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return execute<T>();
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return execute<T>();
      },
    };

    return stmt;
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    // D1 batch() is transactional: roll back every table on any failure.
    const snapshot = JSON.parse(JSON.stringify(this.tables)) as Record<
      TableName,
      RowRecord[]
    >;
    const out: D1Result<T>[] = [];
    try {
      for (const st of statements) {
        out.push((await st.run()) as D1Result<T>);
      }
    } catch (err) {
      this.tables = snapshot;
      throw err;
    }
    return out;
  }
}

export async function createLocalRuntime(persistPath?: string): Promise<{
  db: LocalD1Database;
  bucket: LocalR2Bucket;
}> {
  const db = new LocalD1Database();
  const bucket = new LocalR2Bucket();

  if (persistPath) {
    try {
      if (fs.existsSync(persistPath)) {
        const raw = fs.readFileSync(persistPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedSnapshot>;
        if (parsed.tables) {
          db.tables = {
            teachers: Array.isArray(parsed.tables.teachers) ? parsed.tables.teachers : [],
            batches: Array.isArray(parsed.tables.batches) ? parsed.tables.batches : [],
            batch_enrollments: Array.isArray(parsed.tables.batch_enrollments)
              ? parsed.tables.batch_enrollments
              : [],
            exams: Array.isArray(parsed.tables.exams) ? parsed.tables.exams : [],
            questions: Array.isArray(parsed.tables.questions) ? parsed.tables.questions : [],
            attempts: Array.isArray(parsed.tables.attempts) ? parsed.tables.attempts : [],
            deleted_teachers: Array.isArray(parsed.tables.deleted_teachers)
              ? parsed.tables.deleted_teachers
              : [],
            student_accounts: Array.isArray(parsed.tables.student_accounts)
              ? parsed.tables.student_accounts
              : [],
            rate_limits: Array.isArray(parsed.tables.rate_limits)
              ? parsed.tables.rate_limits
              : [],
            media_cleanup_outbox: Array.isArray(parsed.tables.media_cleanup_outbox)
              ? parsed.tables.media_cleanup_outbox
              : [],
            snapshot_media_refs: Array.isArray(parsed.tables.snapshot_media_refs)
              ? parsed.tables.snapshot_media_refs
              : [],
            notification_deliveries: Array.isArray(parsed.tables.notification_deliveries)
              ? parsed.tables.notification_deliveries
              : [],
            bot_processed_updates: Array.isArray(parsed.tables.bot_processed_updates)
              ? parsed.tables.bot_processed_updates
              : [],
          };
        }
        if (Array.isArray(parsed.media)) {
          bucket.importAll(parsed.media);
        }
      }
    } catch {
      // Ignore corrupt local snapshot and start fresh
    }

    const flush = () => {
      try {
        fs.mkdirSync(path.dirname(persistPath), { recursive: true });
        const payload: PersistedSnapshot = {
          tables: db.tables,
          media: bucket.exportAll(),
        };
        fs.writeFileSync(persistPath, JSON.stringify(payload), 'utf-8');
      } catch {
        // Non-fatal in read-only environments
      }
    };

    db.setOnChange(flush);
    bucket.setOnChange(flush);
  }

  return { db, bucket };
}
