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
  | 'media_cleanup_outbox';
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

  // Split into OR groups, each a list of AND conditions. Parameter order is
  // textual, so walk conditions left to right consuming params.
  let idx = paramStartIdx;
  type Check = (row: RowRecord) => boolean;
  const orGroups: Check[][] = [];

  for (const orPart of whereClause.trim().split(/\s+OR\s+/i)) {
    const checks: Check[] = [];
    for (const condRaw of orPart.split(/\s+AND\s+/i)) {
      let cond = condRaw.trim();
      if (cond.startsWith('(') && cond.endsWith(')') && !/\bIN\s*\(/i.test(cond)) {
        cond = cond.slice(1, -1).trim();
      }
      if (!cond) continue;

      const inMatch = /^([a-zA-Z0-9_.]+)\s+IN\s*\(([^)]+)\)$/i.exec(cond);
      if (inMatch) {
        const col = inMatch[1].split('.').pop() as string;
        const rawItems = inMatch[2].split(',').map((x) => x.trim()).filter(Boolean);
        const values: unknown[] = [];
        for (const item of rawItems) {
          if (item === '?') {
            values.push(params[idx]);
            idx += 1;
          } else if (item.startsWith("'") && item.endsWith("'")) {
            values.push(item.slice(1, -1));
          } else if (/^[0-9]+(?:\.[0-9]+)?$/.test(item)) {
            values.push(Number(item));
          }
        }
        checks.push((row) => values.includes(row[col]));
        continue;
      }
      const isNotNull = /^([a-zA-Z0-9_.]+)\s+IS\s+NOT\s+NULL$/i.exec(cond);
      if (isNotNull) {
        const col = isNotNull[1].split('.').pop() as string;
        checks.push((row) => row[col] !== null && row[col] !== undefined);
        continue;
      }
      const isNull = /^([a-zA-Z0-9_.]+)\s+IS\s+NULL$/i.exec(cond);
      if (isNull) {
        const col = isNull[1].split('.').pop() as string;
        checks.push((row) => row[col] === null || row[col] === undefined);
        continue;
      }
      const lowerCmp = /^lower\(\s*([a-zA-Z0-9_.]+)\s*\)\s*(=|!=|<>)\s*(\?|'[^']*')$/i.exec(cond);
      if (lowerCmp) {
        const col = lowerCmp[1].split('.').pop() as string;
        const op = lowerCmp[2];
        let expected: string;
        if (lowerCmp[3] === '?') {
          expected = String(params[idx] ?? '').toLowerCase();
          idx += 1;
        } else {
          expected = lowerCmp[3].slice(1, -1).toLowerCase();
        }
        checks.push((row) => {
          const actual = String(row[col] ?? '').toLowerCase();
          return op === '=' ? actual === expected : actual !== expected;
        });
        continue;
      }
      const cmp = /^([a-zA-Z0-9_.]+)\s*(=|!=|<>|<=|>=|<|>)\s*(\?|'[^']*'|[0-9]+)$/.exec(cond);
      if (cmp) {
        const col = cmp[1].split('.').pop() as string;
        const op = cmp[2];
        let expected: unknown;
        if (cmp[3] === '?') {
          expected = params[idx];
          idx += 1;
        } else if (cmp[3].startsWith("'")) {
          expected = cmp[3].slice(1, -1);
        } else {
          expected = Number(cmp[3]);
        }
        checks.push((row) => {
          const actual = row[col];
          switch (op) {
            case '=':
              return actual === expected;
            case '!=':
            case '<>':
              return actual !== expected;
            case '<':
              return (actual as number) < (expected as number);
            case '<=':
              return (actual as number) <= (expected as number);
            case '>':
              return (actual as number) > (expected as number);
            case '>=':
              return (actual as number) >= (expected as number);
            default:
              return false;
          }
        });
        continue;
      }
      // Unknown condition: fail closed so unsupported SQL is noticed.
      checks.push(() => false);
    }
    orGroups.push(checks);
  }

  return {
    predicate: (row) => orGroups.some((group) => group.every((check) => check(row))),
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
    rate_limits: [],
    deleted_teachers: [],
    media_cleanup_outbox: [],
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
        /^SELECT\s+(.+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+(?!WHERE\b|JOIN\b|GROUP\b|ORDER\b|LIMIT\b)(\w+))?(?:\s+JOIN\s+([a-zA-Z0-9_]+)(?:\s+(?!ON\b)(\w+))?\s+ON\s+([a-zA-Z0-9_.]+)\s*=\s*([a-zA-Z0-9_.]+))?(?:\s+WHERE\s+(.+?))?(?:\s+GROUP\s+BY\s+([a-zA-Z0-9_.]+))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?(?:\s+OFFSET\s+(\d+|\?))?$/i.exec(
          sql
        );
      if (selectMatch) {
        const [, colsRaw, tableNameRaw, aliasRaw, joinTableRaw, joinAliasRaw, joinLeft, joinRight, whereRaw, groupRaw, orderRaw, limitRaw, offsetRaw] =
          selectMatch;
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);

        let rows: RowRecord[] = table.map((r) => ({ ...r }));
        if (joinTableRaw) {
          const joinTable = db.tables[joinTableRaw as TableName];
          if (!joinTable) throw new Error(`Unknown table: ${joinTableRaw}`);
          const leftCol = (joinLeft || '').split('.').pop() as string;
          const rightCol = (joinRight || '').split('.').pop() as string;
          const leftIsMain = (joinLeft || '').startsWith(`${aliasRaw || tableNameRaw}.`);
          const mainCol = leftIsMain ? leftCol : rightCol;
          const joinCol = leftIsMain ? rightCol : leftCol;
          const joined: RowRecord[] = [];
          for (const row of rows) {
            for (const jr of joinTable) {
              if (row[mainCol] === jr[joinCol]) {
                // Main-table columns win on name collisions; join columns
                // that only exist on the joined table are merged in.
                joined.push({ ...jr, ...row });
              }
            }
          }
          rows = joined;
        }

        const { predicate, nextParamIdx } = parseWhere(whereRaw, boundParams, 0);
        let matched = applyOrderBy(rows.filter(predicate), orderRaw);

        const cols = colsRaw.trim();
        let projected: RowRecord[];
        if (groupRaw || /COUNT\(\*\)/i.test(cols)) {
          const groupCol = groupRaw ? (groupRaw.split('.').pop() as string) : null;
          const groups = new Map<unknown, RowRecord[]>();
          for (const row of matched) {
            const key = groupCol ? row[groupCol] : '__all__';
            const list = groups.get(key) || [];
            list.push(row);
            groups.set(key, list);
          }
          if (!groupRaw && groups.size === 0) groups.set('__all__', []);
          projected = [...groups.entries()].map(([key, list]) => {
            const out: RowRecord = {};
            for (const colRaw of cols.split(',').map((c) => c.trim())) {
              const countMatch = /^COUNT\(\*\)\s+AS\s+(\w+)$/i.exec(colRaw);
              if (countMatch) {
                out[countMatch[1]] = list.length;
                continue;
              }
              const aliasMatch = /^([a-zA-Z0-9_.]+)\s+AS\s+(\w+)$/i.exec(colRaw);
              if (aliasMatch) {
                const col = aliasMatch[1].split('.').pop() as string;
                out[aliasMatch[2]] = groupCol === col ? key : list[0]?.[col];
                continue;
              }
              const col = colRaw.split('.').pop() as string;
              out[col] = groupCol === col ? key : list[0]?.[col];
            }
            return out;
          });
        } else if (cols === '*') {
          projected = matched;
        } else {
          projected = matched.map((r) => {
            const out: RowRecord = {};
            for (const colRaw of cols.split(',').map((c) => c.trim())) {
              const aliasMatch = /^([a-zA-Z0-9_.]+)\s+AS\s+(\w+)$/i.exec(colRaw);
              if (aliasMatch) {
                out[aliasMatch[2]] = r[aliasMatch[1].split('.').pop() as string];
              } else {
                const col = colRaw.split('.').pop() as string;
                out[col] = r[col];
              }
            }
            return out;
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
        /^INSERT\s+INTO\s+([a-zA-Z0-9_]+)\s*\((.+?)\)\s+SELECT\s+([?,\s]+)\s+WHERE\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+([a-zA-Z0-9_]+)\s+WHERE\s+(.+)\)$/i.exec(
          sql
        );
      if (insertSelectMatch) {
        const [, tableNameRaw, colsRaw, selectRaw, existsTableRaw, existsWhereRaw] =
          insertSelectMatch;
        const table = db.tables[tableNameRaw as TableName];
        const existsTable = db.tables[existsTableRaw as TableName];
        if (!table || !existsTable) throw new Error('Unknown table in INSERT SELECT');
        const cols = colsRaw.split(',').map((c) => c.trim());
        const selectCount = selectRaw.split(',').filter((x) => x.trim() === '?').length;
        const { predicate } = parseWhere(existsWhereRaw, boundParams, selectCount);
        if (existsTable.some((row) => predicate({ ...row }))) {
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
        table.push(row);
        db.onChange?.();
        return { results: [], success: true, meta: { changes: 1 } };
      }

      const insertMatch =
        /^INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+([a-zA-Z0-9_]+)\s*\((.+?)\)\s*VALUES\s*\((.+?)\)(?:\s+ON\s+CONFLICT\(([^)]+)\)\s+DO\s+UPDATE\s+SET\s+(\w+)\s*=\s*\5\s*\+\s*1)?(?:\s+RETURNING\s+(\w+))?$/i.exec(
          sql
        );
      if (insertMatch) {
        const [, tableNameRaw, colsRaw, , conflictColsRaw, incrementCol, returningCol] =
          insertMatch;
        const orIgnoreRaw = /^INSERT\s+OR\s+IGNORE\b/i.test(sql);
        const table = db.tables[tableNameRaw as TableName];
        if (!table) throw new Error(`Unknown table: ${tableNameRaw}`);
        const cols = colsRaw.split(',').map((c) => c.trim());
        const row: RowRecord = {};
        cols.forEach((col, i) => {
          row[col] = boundParams[i] ?? null;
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
        if (tableNameRaw === 'exams' && row.question_revision === undefined) {
          row.question_revision = 1;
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
        if (tableNameRaw === 'media_cleanup_outbox') uniqueSets.push(['key']);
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
            continue;
          }
          const incrMatch = /^([a-zA-Z0-9_]+)\s*=\s*\1\s*\+\s*(\?|[0-9]+)$/.exec(assign);
          if (incrMatch) {
            const delta =
              incrMatch[2] === '?' ? Number(boundParams[pIdx++]) : Number(incrMatch[2]);
            updates.push({ col: incrMatch[1], val: { __increment: delta } });
          }
        }
        const { predicate } = parseWhere(whereRaw, boundParams, pIdx);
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
            rate_limits: Array.isArray(parsed.tables.rate_limits)
              ? parsed.tables.rate_limits
              : [],
            media_cleanup_outbox: Array.isArray(parsed.tables.media_cleanup_outbox)
              ? parsed.tables.media_cleanup_outbox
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
