import "server-only";

const IDENT = /^[a-z_][a-z0-9_]*$/;
/** One operator download, capped so a single request cannot grow without bound. */
const MAX_BACKUP_BYTES = 48 * 1024 * 1024;
const TABLE_TIMEOUT_MS = 60_000;

export class BackupTooLargeError extends Error {
  constructor() {
    super("BACKUP_TOO_LARGE");
    this.name = "BackupTooLargeError";
  }
}

type Query = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
  timeoutMs?: number,
) => Promise<T[]>;

export type BackupTableSummary = { name: string; rows: number };

export type DatabaseBackup = {
  sqlText: string;
  tables: BackupTableSummary[];
  bytes: number;
};

function quoteIdent(name: string): string {
  if (!IDENT.test(name)) throw new Error("BACKUP_UNSAFE_IDENTIFIER");
  return `"${name}"`;
}

/**
 * Parents before children so a restore into empty tables can satisfy foreign keys.
 * Cyclic leftovers are returned separately and appended after the ordered list.
 */
export function orderTablesForRestore(
  names: string[],
  edges: { child: string; parent: string }[],
): { ordered: string[]; cyclic: string[] } {
  const remaining = new Set(names);
  const parents = new Map<string, Set<string>>();
  for (const name of names) parents.set(name, new Set());
  for (const edge of edges) {
    if (edge.child === edge.parent) continue;
    if (!remaining.has(edge.child) || !remaining.has(edge.parent)) continue;
    parents.get(edge.child)?.add(edge.parent);
  }
  const ordered: string[] = [];
  let progressed = true;
  while (progressed && remaining.size > 0) {
    progressed = false;
    const ready = [...remaining]
      .filter((name) =>
        [...(parents.get(name) ?? [])].every((parent) => !remaining.has(parent)),
      )
      .sort();
    if (ready.length === 0) break;
    for (const name of ready) {
      ordered.push(name);
      remaining.delete(name);
      progressed = true;
    }
  }
  return { ordered, cyclic: [...remaining].sort() };
}

function sqlLiteralExpr(column: string, udt: string): string {
  const ident = quoteIdent(column);
  if (udt === "bytea") {
    return `case when ${ident} is null then 'NULL' else 'decode(' || quote_literal(encode(${ident}, 'hex')) || ', ''hex'')' end`;
  }
  return `quote_nullable(${ident}::text)`;
}

/**
 * SQL text of every ordinary public table. Values are escaped by Postgres
 * (quote_nullable / quote_literal), and identifiers must match a safe pattern.
 */
export async function buildDatabaseBackup(query: Query): Promise<DatabaseBackup> {
  const found = await query<{ relname: string }>(
    `select c.relname
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname ~ '^[a-z_][a-z0-9_]*$'
     order by c.relname`,
  );
  const names = found.map((row) => row.relname).filter((name) => IDENT.test(name));
  const edges = await query<{ child: string; parent: string }>(
    `select tc.table_name as child, ccu.table_name as parent
     from information_schema.table_constraints tc
     join information_schema.constraint_column_usage ccu
       on ccu.constraint_name = tc.constraint_name
      and ccu.table_schema = tc.table_schema
     where tc.constraint_type = 'FOREIGN KEY'
       and tc.table_schema = 'public'
       and ccu.table_schema = 'public'`,
  );
  const { ordered, cyclic } = orderTablesForRestore(names, edges);
  const sequence = [...ordered, ...cyclic];

  const createdAt = new Date().toISOString();
  let sqlText =
    `-- Ace McKilty Gift Registry table backup\n` +
    `-- Created: ${createdAt}\n` +
    `-- Data only. Restore into a database that already has this app's tables.\n` +
    `-- Keep this file private. It contains accounts and sign-in data.\n` +
    `BEGIN;\n`;
  if (cyclic.length > 0) {
    sqlText += `-- Tables in a foreign-key cycle (loaded after the others): ${cyclic.join(", ")}\n`;
  }

  const tables: BackupTableSummary[] = [];
  for (const name of sequence) {
    const columns = await query<{ column_name: string; udt_name: string }>(
      `select column_name, udt_name
       from information_schema.columns
       where table_schema = 'public' and table_name = $1
       order by ordinal_position`,
      [name],
    );
    if (columns.some((col) => !IDENT.test(col.column_name))) {
      throw new Error("BACKUP_UNSAFE_IDENTIFIER");
    }
    if (columns.length === 0) continue;

    const selectList = columns
      .map(
        (col) =>
          `${sqlLiteralExpr(col.column_name, col.udt_name)} as ${quoteIdent(col.column_name)}`,
      )
      .join(", ");
    const rows = await query<Record<string, string | null>>(
      `select ${selectList} from ${quoteIdent(name)}`,
      [],
      TABLE_TIMEOUT_MS,
    );
    const colList = columns.map((col) => quoteIdent(col.column_name)).join(", ");
    let section = `\n-- ${name} (${rows.length})\n`;
    for (const row of rows) {
      const values = columns
        .map((col) => {
          const literal = row[col.column_name];
          if (typeof literal !== "string" || literal.length === 0) {
            throw new Error("BACKUP_BAD_LITERAL");
          }
          return literal;
        })
        .join(", ");
      section += `INSERT INTO ${quoteIdent(name)} (${colList}) VALUES (${values});\n`;
      if (sqlText.length + section.length > MAX_BACKUP_BYTES) {
        throw new BackupTooLargeError();
      }
    }
    sqlText += section;
    tables.push({ name, rows: rows.length });
  }
  sqlText += `\nCOMMIT;\n`;
  return { sqlText, tables, bytes: Buffer.byteLength(sqlText, "utf8") };
}
