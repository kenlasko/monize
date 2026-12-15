import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Payee } from "../../payees/entities/payee.entity";
import { CategoryTaxLine } from "./category-tax-line.entity";

/**
 * One payee a category's tax form line counts or leaves out (issue #3044,
 * docs/specs/category-tax-groups.md section 5). A link with none counts every
 * payee; a link whose payees are all `excluded = false` counts only a row
 * whose transaction has one of them; a link whose payees are all
 * `excluded = true` counts every row but those payees' (a row with no payee
 * is counted). One list per link, written by
 * `src/categories/category-tax-lines.ts`.
 *
 * Both references are composite foreign keys on `(id, user_id)`, same-owner
 * by construction, and both cascade: a category's links are replaced
 * wholesale on every save, and a payee delete is refused while a link names
 * it (`src/payees/payee-references.ts`), so the payee cascade covers only the
 * account delete. Declared here as well as in SQL because the integration
 * suites build tables from the decorators.
 */
@Entity("category_tax_line_payees")
export class CategoryTaxLinePayee {
  @PrimaryColumn({ type: "uuid", name: "category_tax_line_id" })
  categoryTaxLineId: string;

  @PrimaryColumn({ type: "uuid", name: "payee_id" })
  payeeId: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  /** On the "all payees except" list rather than the "only these" one. */
  @Column({ type: "boolean", default: false })
  excluded: boolean;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @ManyToOne(() => CategoryTaxLine, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "category_tax_line_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_line_payees_link_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  link?: CategoryTaxLine;

  @ManyToOne(() => Payee, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "payee_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_line_payees_payee_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  payee?: Payee;
}
