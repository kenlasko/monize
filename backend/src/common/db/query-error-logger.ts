import { AdvancedConsoleLogger, QueryRunner } from "typeorm";

/**
 * Appended to a statement whose parameters must not reach the server log.
 *
 * TypeORM's console logger writes a failed query with every parameter it was
 * sent (`-- PARAMETERS: [...]`). For an ordinary statement that is one row and
 * is what makes the failure diagnosable. For a restore's multi-row `INSERT`
 * (`backend/src/backup/restore-insert-batches.ts`) it is up to a thousand rows
 * of someone's payees, memos and amounts, so those statements carry this
 * marker and their failure is logged as the SQL and the error alone. A SQL
 * comment, so PostgreSQL ignores it and nothing else needs to know.
 */
export const PARAMETERS_NOT_LOGGED = "/* parameters not logged */";

/**
 * The application's TypeORM logger: TypeORM's default console logger, except
 * that a statement ending in `PARAMETERS_NOT_LOGGED` is logged without its
 * parameters. Every other statement is logged exactly as before.
 */
export class QueryErrorLogger extends AdvancedConsoleLogger {
  logQueryError(
    error: string,
    query: string,
    parameters?: unknown[],
    queryRunner?: QueryRunner,
  ): void {
    super.logQueryError(error, query, loggable(query, parameters), queryRunner);
  }

  logQuerySlow(
    time: number,
    query: string,
    parameters?: unknown[],
    queryRunner?: QueryRunner,
  ): void {
    super.logQuerySlow(time, query, loggable(query, parameters), queryRunner);
  }
}

function loggable(
  query: string,
  parameters: unknown[] | undefined,
): unknown[] | undefined {
  return query.endsWith(PARAMETERS_NOT_LOGGED) ? undefined : parameters;
}
