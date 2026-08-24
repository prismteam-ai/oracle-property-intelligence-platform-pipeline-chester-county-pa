import { describe, expect, it } from "vitest";
import { rewriteSql } from "./duckdb-client.ts";

describe("rewriteSql", () => {
  it("replaces longer placeholders before shorter shared prefixes", () => {
    const sql = "FROM read_parquet({{properties}}) JOIN read_parquet({{permits}})";
    const out = rewriteSql(
      sql,
      new Map([
        ["{{properties}}", "parquet_0.parquet"],
        ["{{permits}}", "parquet_1.parquet"],
      ]),
    );
    expect(out).toBe(
      "FROM read_parquet('parquet_0.parquet') JOIN read_parquet('parquet_1.parquet')",
    );
  });
});
