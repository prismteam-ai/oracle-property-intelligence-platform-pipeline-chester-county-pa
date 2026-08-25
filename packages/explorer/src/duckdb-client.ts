import * as duckdb from "@duckdb/duckdb-wasm";
import duckdbMvpWasm from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import mvpWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import duckdbEhWasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";

type AsyncDuckDB = duckdb.AsyncDuckDB;
type AsyncConnection = duckdb.AsyncDuckDBConnection;

let dbPromise: Promise<AsyncDuckDB> | null = null;
const aliases = new Map<string, string>();
/** Serializes alias assignment so concurrent first-time registrations cannot collide. */
let registrationTail: Promise<void> = Promise.resolve();

async function getDb(): Promise<AsyncDuckDB> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const bundles: duckdb.DuckDBBundles = {
        mvp: { mainModule: duckdbMvpWasm, mainWorker: mvpWorker },
        eh: { mainModule: duckdbEhWasm, mainWorker: ehWorker },
      };
      const bundle = await duckdb.selectBundle(bundles);
      const worker = new Worker(bundle.mainWorker!);
      const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
      const db = new duckdb.AsyncDuckDB(logger, worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      return db;
    })();
  }
  return dbPromise;
}

async function registerParquetUrl(url: string): Promise<string> {
  const cached = aliases.get(url);
  if (cached) return cached;

  const assigned = registrationTail.then(async () => {
    const again = aliases.get(url);
    if (again) return again;
    const db = await getDb();
    const alias = `parquet_${aliases.size}.parquet`;
    await db.registerFileURL(alias, url, duckdb.DuckDBDataProtocol.HTTP, false);
    aliases.set(url, alias);
    return alias;
  });

  registrationTail = assigned.then(
    () => undefined,
    () => undefined,
  );
  return assigned;
}

/** Register a remote Parquet URL once, then open a connection. */
export async function connectParquet(url: string): Promise<{
  db: AsyncDuckDB;
  conn: AsyncConnection;
  alias: string;
}> {
  const db = await getDb();
  const alias = await registerParquetUrl(url);
  const conn = await db.connect();
  return { db, conn, alias };
}

export type QueryRow = Record<string, unknown>;

export type ParquetFileRef = {
  url: string;
  /** Placeholder token in SQL, e.g. `{{properties}}`. */
  placeholder: string;
};

function rowsFromTable(table: Awaited<ReturnType<AsyncConnection["query"]>>): {
  rows: QueryRow[];
  columns: string[];
} {
  const columns = table.schema.fields.map((f: { name: string }) => f.name);
  const rows = table.toArray().map((row: Record<string, unknown>) => {
    const obj: QueryRow = {};
    for (const col of columns) {
      const v = row[col];
      obj[col] = typeof v === "bigint" ? Number(v) : v;
    }
    return obj;
  });
  return { rows, columns };
}

export function rewriteSql(sql: string, replacements: Map<string, string>): string {
  let rewritten = sql;
  const placeholders = [...replacements.keys()].sort((a, b) => b.length - a.length);
  for (const placeholder of placeholders) {
    const alias = replacements.get(placeholder);
    if (alias) rewritten = rewritten.replaceAll(placeholder, `'${alias}'`);
  }
  return rewritten;
}

/** Register multiple remote Parquet URLs on one DuckDB instance. */
export async function connectParquets(
  files: ParquetFileRef[],
): Promise<{ conn: AsyncConnection; replacements: Map<string, string> }> {
  const db = await getDb();
  const replacements = new Map<string, string>();
  for (const file of files) {
    const alias = await registerParquetUrl(file.url);
    replacements.set(file.placeholder, alias);
  }
  const conn = await db.connect();
  return { conn, replacements };
}

export async function queryParquets(
  files: ParquetFileRef[],
  sql: string,
): Promise<{ rows: QueryRow[]; columns: string[] }> {
  const { conn, replacements } = await connectParquets(files);
  try {
    const table = await conn.query(rewriteSql(sql, replacements));
    return rowsFromTable(table);
  } finally {
    await conn.close();
  }
}

/** Run several statements against the same registered Parquet files. */
export async function queryParquetsBatch(
  files: ParquetFileRef[],
  sqls: string[],
): Promise<{ rows: QueryRow[]; columns: string[] }[]> {
  const { conn, replacements } = await connectParquets(files);
  try {
    const results: { rows: QueryRow[]; columns: string[] }[] = [];
    for (const sql of sqls) {
      const table = await conn.query(rewriteSql(sql, replacements));
      results.push(rowsFromTable(table));
    }
    return results;
  } finally {
    await conn.close();
  }
}

export async function queryParquet(
  url: string,
  sql: string,
): Promise<{ rows: QueryRow[]; columns: string[] }> {
  const { conn, alias } = await connectParquet(url);
  try {
    const table = await conn.query(sql.replaceAll("{{parquet}}", `'${alias}'`));
    return rowsFromTable(table);
  } finally {
    await conn.close();
  }
}
