import type { Prisma } from '../generated/prisma/client.js';
import type { Actor } from './auth.http.js';

export async function recordActivity(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  actor: Actor | undefined,
  action: string,
  objectId?: string,
  details: Prisma.InputJsonObject = {},
) {
  if (actor)
    await tx.auditLog.create({
      data: {
        accountId: actor.id,
        actorUsername: actor.username,
        action,
        objectId,
        details,
      },
    });
}
