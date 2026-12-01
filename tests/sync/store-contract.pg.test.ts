// Runs on an in-memory PGlite database (tests/setup/db.ts).
import { sql } from "drizzle-orm";
import { resetTables } from "../setup/db";
import { storeContract } from "./store-contract";

import { getDb } from "@/db";
import { ReadModel } from "@/lib/sync/read-model";
import { PostgresStore, readSnapshot } from "@/lib/sync/store-postgres";

storeContract("PostgresStore", async () => {
  await resetTables();
  return {
    store: new PostgresStore(),
    read: async () => ReadModel.fromSnapshot(await readSnapshot()),
    changes: async () =>
      (await getDb().execute(sql`SELECT i.gh_node_id AS "issueNodeId", c.field FROM issue_field_changes c JOIN issues i ON i.id = c.issue_id`)).rows as {
        issueNodeId: string;
        field: string;
      }[],
  };
});
