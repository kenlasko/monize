import { NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { categoryNotFound } from "../categories/category-fit";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { Security } from "../securities/entities/security.entity";
import { tr } from "../i18n/translate";

/**
 * Refuse a stored id that is not the user's own row: the foreign key accepts
 * another user's id, so ownership is checked in the writing transaction, before
 * the write. A null or undefined id is nothing to check.
 */
export async function assertPayeeOwned(
  m: EntityManager,
  userId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  if ((await m.getRepository(Payee).count({ where: { id, userId } })) === 0) {
    throw new NotFoundException(
      tr("errors.payees.notFound", `Payee with ID ${id} not found`, { id }),
    );
  }
}

export async function assertSecurityOwned(
  m: EntityManager,
  userId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  if (
    (await m.getRepository(Security).count({ where: { id, userId } })) === 0
  ) {
    throw new NotFoundException(
      tr("errors.securities.notFoundById", `Security with ID ${id} not found`, {
        id,
      }),
    );
  }
}

export async function assertCategoryOwned(
  m: EntityManager,
  userId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  if (
    (await m.getRepository(Category).count({ where: { id, userId } })) === 0
  ) {
    throw categoryNotFound();
  }
}
