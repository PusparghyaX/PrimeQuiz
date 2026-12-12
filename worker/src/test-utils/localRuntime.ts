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
  | 'attempts';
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

function parseWhere(
  whereClause: string | undefined,
  params: unknown[],
  paramStartIdx: number
): { predicate: (row: RowRecord) => boolean; nextParamIdx: number } {
  if (!whereClause || !whereClause.trim()) {
    return { predicate: () => true, nextParamIdx: paramStartIdx };
  }

  const conditions = whereClause
    .trim()
    .split(/\s+AND\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  let idx = paramStartIdx;
  const checks: Array<{ col: string; expected?: unknown; inValues?: unknown[] }> = [];

  for (const cond of conditions) {
    const inMatch = /^([a-zA-Z0-9_]+)\s+IN\s*\(([^)]+)\)$/i.exec(cond);
    if (inMatch) {
      const placeholderCount = (inMatch[2].match(/\?/g) || []).length;
      const inValues = params.slice(idx, idx + placeholderCount);
      idx += placeholderCount;
      checks.push({ col: inMatch[1], inValues });
      continue;
    }
    const eqMatch = /^([a-zA-Z0-9_]+)\s*=\s*\?$/.exec(cond);
    if (eqMatch) {
      checks.push({ col: eqMatch[1], expected: params[idx] });
      idx += 1;
      continue;
    }
    const isNullMatch = /^([a-zA-Z0-9_]+)\s+IS\s+NULL$/i.exec(cond);
    if (isNullMatch) {
      checks.push({ col: isNullMatch[1], expected: null });
    }
  }

  return {
    predicate: (row) =>
      checks.every(({ col, expected, inValues }) => {
        const actual = row[col];
        if (inValues) return inValues.includes(actual);
        if (expected === null) return actual === null || actual === undefined;
        return actual === expected;
      }),
    nextParamIdx: idx,
  };
}

function applyOrderBy(rows: RowRecord[], orderClause: string | undefined): RowRecord[] {
  if (!orderClause || !orderClause.trim()) return rows;
  const specs = orderClause
    .split(',')
    .map((part) => {
      const m = /^([a-zA-Z0-9_]+)(?:\s+(ASC|DESC))?$/i.exec(part.trim());
      return m ? { col: m[1], dir: (m[2] || 'ASC').toUpperCase() } : null;
    })
    .filter(Boolean) as Array<{ col: string; dir: string }>;

  return [...rows].sort((a, b) => {
    for (const { col, dir } of specs) {
      const av = a[col];
      const bv = b[col];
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
        /^SELECT\s+(.+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?$/i.exec(
          sql
        );
      if (selectMatch) {
        const [, colsRaw, tableNameRaw, whereRaw, orderRaw] = selectMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const { predicate } = parseWhere(whereRaw, boundParams, 0);
        const matched = applyOrderBy(table.filter(predicate), orderRaw);

        const cols = colsRaw.trim();
        const projected =
          cols === '*'
            ? matched.map((r) => ({ ...r }))
            : matched.map((r) => {
                const out: RowRecord = {};
                for (const col of cols.split(',').map((c) => c.trim())) {
                  out[col] = r[col];
                }
                return out;
              });

        return {
          results: projected as T[],
          success: true,
          meta: { changes: 0 },
        };
      }

      const insertMatch =
        /^INSERT\s+INTO\s+([a-zA-Z0-9_]+)\s*\((.+?)\)\s*VALUES\s*\((.+?)\)$/i.exec(sql);
      if (insertMatch) {
        const [, tableNameRaw, colsRaw] = insertMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const cols = colsRaw.split(',').map((c) => c.trim());
        const row: RowRecord = {};
        cols.forEach((col, i) => {
          row[col] = boundParams[i] ?? null;
        });

        // Mirror SQLite PRIMARY KEY uniqueness on `id`
        if (row.id !== undefined && row.id !== null) {
          const pkConflict = table.some((existing) => existing.id === row.id);
          if (pkConflict) {
            throw new Error(`UNIQUE constraint failed: ${tableNameRaw}.id`);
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
        const assignments = setRaw.split(',').map((s) => s.trim());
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
          }
        }
        const { predicate } = parseWhere(whereRaw, boundParams, pIdx);
        let changes = 0;
        for (const row of table) {
          if (predicate(row)) {
            for (const { col, val } of updates) {
              row[col] = val;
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
        const { predicate } = parseWhere(whereRaw, boundParams, 0);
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
    // Mirror Cloudflare D1 atomic transaction semantics: rollback all tables if any statement fails.
    const snapshot = structuredClone(this.tables);
    const prevOnChange = this.onChange;
    this.onChange = undefined;
    try {
      const out: D1Result<T>[] = [];
      for (const st of statements) {
        out.push((await st.run()) as D1Result<T>);
      }
      this.onChange = prevOnChange;
      this.onChange?.();
      return out;
    } catch (err) {
      this.tables = snapshot;
      this.onChange = prevOnChange;
      throw err;
    }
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
