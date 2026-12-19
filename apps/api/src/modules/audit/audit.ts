import { schema } from '@ct/database';
import type { Db } from '@ct/database';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Record a consequential admin action (spec §2). Call inside the action's transaction. */
export async function audit(tx: Db | Tx, adminId: string, action: string, reason: string, details: Record<string, unknown> = {}) {
  await tx.insert(schema.auditLogs).values({ adminId, action, reason, details });
}
