import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  SharedEntryCandidatesDto,
  SharedTransactionCandidatesDto,
} from "./dto/shared-transaction-link.dto";
import { assertSharedPrincipal } from "./shared-db";
import {
  readEntryCandidates,
  readTransactionCandidates,
} from "./shared-link-candidates";
import {
  linkSharedTransaction,
  readEntryLinks,
  readTransactionLink,
  requireLinkEntry,
  requireLinkTransaction,
  unlinkSharedTransaction,
} from "./shared-transaction-links";

/** One transaction per call; every rule is in shared-transaction-links.ts. */
@Injectable()
export class SharedTransactionLinksService {
  constructor(private readonly dataSource: DataSource) {}

  link(
    userId: string,
    groupId: string,
    entryId: string,
    transactionId: string,
  ) {
    return this.asOwner(userId, (m) =>
      linkSharedTransaction(m, userId, { groupId, entryId }, transactionId),
    );
  }

  unlink(userId: string, linkId: string) {
    return this.asOwner(userId, async (m) => {
      await unlinkSharedTransaction(m, userId, linkId);
      return { id: linkId };
    });
  }

  /** The reader's own side of an entry and the transactions linked to it. */
  entryLinks(userId: string, groupId: string, entryId: string) {
    return this.asOwner(userId, async (m) => {
      const entry = await requireLinkEntry(m, userId, groupId, entryId);
      return {
        ownAmount: entry.ownAmount,
        currencyCode: entry.currencyCode,
        items: await readEntryLinks(m, userId, entryId),
      };
    });
  }

  /** Wrapped, because a bare `null` reaches the client as an empty body. */
  transactionLink(userId: string, transactionId: string) {
    return this.asOwner(userId, async (m) => {
      await requireLinkTransaction(m, userId, transactionId);
      return { link: await readTransactionLink(m, userId, transactionId) };
    });
  }

  transactionCandidates(
    userId: string,
    groupId: string,
    entryId: string,
    query: SharedTransactionCandidatesDto,
  ) {
    return this.asOwner(userId, (m) =>
      readTransactionCandidates(m, userId, { groupId, entryId }, query),
    );
  }

  entryCandidates(
    userId: string,
    transactionId: string,
    query: SharedEntryCandidatesDto,
  ) {
    return this.asOwner(userId, (m) =>
      readEntryCandidates(m, userId, transactionId, query),
    );
  }

  /** A link is private to the person: somebody acting for them is refused. */
  private async asOwner<T>(
    userId: string,
    run: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    assertSharedPrincipal(userId);
    return withScopedDb(this.dataSource, run);
  }
}
