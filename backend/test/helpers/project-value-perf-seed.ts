import type { EntityManager } from '@mikro-orm/postgresql';
import { TEST_ADMIN_ID } from './test-actors.js';

/**
 * `specs/223-project-value-and-parties/` T052 — what the performance tests of the computed value
 * seed, at the scale of tens of thousands of rows, in plain SQL.
 *
 * A record another module owns is **cloned** from one the test made through that module's own
 * path (a submitted quote, a seeded order): every column is copied as the owner wrote it, only the
 * id, the number and the columns named in `overrides` change. Ids are derived from the row's
 * ordinal (`md5(seed || g)::uuid`), so the rows of one table can name the rows of another without
 * reading them back.
 */

/** The uuid the `g`-th clone of `seed` gets — the same expression in SQL and here. */
export const cloneIdSql = (seed: string, g = 'g'): string => `md5('${seed}' || ${g}::text)::uuid`;

async function columnsOf(em: EntityManager, table: string): Promise<string[]> {
  const rows = (await em.execute(
    `select column_name from information_schema.columns where table_schema = current_schema() and table_name = ? order by ordinal_position`,
    [table],
  )) as Array<{ column_name: string }>;
  return rows.map((row) => row.column_name);
}

/**
 * `count` copies of the row `templateId` of `table`, the `g`-th with id {@link cloneIdSql}(seed),
 * number `numberPrefix || g`, and every column of `overrides` set to its SQL expression over `g`
 * and the template row `t`.
 */
export async function cloneRows(
  em: EntityManager,
  options: {
    table: 'orders' | 'quote_requests';
    templateId: string;
    count: number;
    seed: string;
    numberPrefix: string;
    overrides?: Record<string, string>;
  },
): Promise<void> {
  const columns = await columnsOf(em, options.table);
  const set: Record<string, string> = {
    id: cloneIdSql(options.seed),
    business_id: `'${options.numberPrefix}' || g::text`,
    ...options.overrides,
  };
  await em.execute(
    `insert into "${options.table}" (${columns.map((c) => `"${c}"`).join(', ')})
     select ${columns.map((c) => set[c] ?? `t."${c}"`).join(', ')}
       from "${options.table}" t cross join generate_series(1, ?) g where t."id" = ?`,
    [options.count, options.templateId],
  );
  if (options.table === 'quote_requests') {
    const items = await columnsOf(em, 'quote_request_items');
    const itemSet: Record<string, string> = {
      id: `md5('${options.seed}-item-' || g::text || '-' || t."id"::text)::uuid`,
      quote_request_id: cloneIdSql(options.seed),
    };
    await em.execute(
      `insert into "quote_request_items" (${items.map((c) => `"${c}"`).join(', ')})
       select ${items.map((c) => itemSet[c] ?? `t."${c}"`).join(', ')}
         from "quote_request_items" t cross join generate_series(1, ?) g where t."quote_request_id" = ?`,
      [options.count, options.templateId],
    );
  }
}

/**
 * `count` open Projects numbered `numberPrefix || g`, id {@link cloneIdSql}(seed), each with
 * three Stages (the current one *Build*), open to everyone, of the Organization
 * `organizationSql` (an expression over `g`), created `g` minutes ago.
 */
export async function seedProjects(
  em: EntityManager,
  options: { count: number; seed: string; numberPrefix: string; organizationSql: string; params?: unknown[] },
): Promise<void> {
  await em.transactional(async (trx: EntityManager) => {
    await trx.execute(
      `insert into "projects" ("id", "number", "title", "visibility", "created_by_admin_user_id", "created_at")
       select ${cloneIdSql(options.seed)}, ? || g::text, 'Value perf ' || g, 'everyone', ?, now() - make_interval(mins => g)
         from generate_series(1, ?) g`,
      [options.numberPrefix, TEST_ADMIN_ID, options.count],
    );
    await trx.execute(
      `insert into "project_stages" ("project_id", "name", "color", "position")
       select ${cloneIdSql(options.seed)}, s.name, '#3b82f6', s.position
         from generate_series(1, ?) g cross join (values ('Design', 1), ('Build', 2), ('Handover', 3)) as s(name, position)`,
      [options.count],
    );
    await trx.execute(
      `update "projects" p set "current_stage_id" = s."id"
         from "project_stages" s where s."project_id" = p."id" and s."position" = 2 and p."number" like ?`,
      [`${options.numberPrefix}%`],
    );
    await trx.execute(
      `insert into "project_organizations" ("project_id", "organization_id")
       select ${cloneIdSql(options.seed)}, ${options.organizationSql} from generate_series(1, ?) g`,
      [...(options.params ?? []), options.count],
    );
  });
}

/** Delete what {@link seedProjects} and {@link cloneRows} made under these prefixes. */
export async function deleteSeeded(
  em: EntityManager,
  prefixes: { projects?: string; quotes?: string; orders?: string },
): Promise<void> {
  if (prefixes.projects) {
    // Each Stage the cascade deletes is checked against `projects."lost_stage_id"`, which has no index
    // of its own: at tens of thousands of Projects that check is quadratic, so the clean-up builds one
    // for itself and drops it again. The schema of the module is not changed.
    await em.execute(`create index if not exists "projects_perf_cleanup_lost_stage" on "projects" ("lost_stage_id")`);
    try {
      await em.execute(`delete from "projects" where "number" like ?`, [`${prefixes.projects}%`]);
    } finally {
      await em.execute(`drop index if exists "projects_perf_cleanup_lost_stage"`);
    }
  }
  if (prefixes.quotes) await em.execute(`delete from "quote_requests" where "business_id" like ?`, [`${prefixes.quotes}%`]);
  if (prefixes.orders) await em.execute(`delete from "orders" where "business_id" like ?`, [`${prefixes.orders}%`]);
}
