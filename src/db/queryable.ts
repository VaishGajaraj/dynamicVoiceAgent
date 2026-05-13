/**
 * Minimal query interface satisfied by pg.Pool, pg.PoolClient, and test
 * fakes alike. Keeping DB logic against this interface makes the
 * single-commit semantics unit-testable without a live Postgres.
 */
export interface QueryResultLike<Row> {
  rows: Row[];
  rowCount: number | null;
}

export interface Queryable {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResultLike<Row>>;
}
