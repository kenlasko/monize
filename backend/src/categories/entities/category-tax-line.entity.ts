import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { TaxForm } from "../../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../../tax-forms/entities/tax-form-line.entity";
import { Category } from "./category.entity";
import { CategoryTaxLineTag } from "./category-tax-line-tag.entity";
import type { TaxTreatment } from "../category-tax.types";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};
import { CategoryTaxLinePayee } from "./category-tax-line-payee.entity";

/**
 * One tax form line a category is reported on
 * (docs/specs/category-tax-groups.md section 5): a form, optionally one of
 * its lines, and optionally a copy. A category may have several, on one form
 * or on several (issue #3016).
 *
 * Every reference is a composite foreign key, same-owner by construction:
 * the category and the form on `(id, user_id)`, the line on
 * `(id, tax_form_id)`, so the line belongs to the link's form (CT-2). Each
 * cascades. Declared here as well as in SQL because the integration suites
 * build tables from the decorators; the unique link constraint (NULLS NOT
 * DISTINCT) is carried from `schema.sql`. Read and written only through
 * `src/categories/category-tax-lines.ts`.
 */
@Entity("category_tax_lines")
// The target of the (category_tax_line_id, user_id) key of category_tax_line_tags.
@Unique("uq_category_tax_lines_id_user", ["id", "userId"])
export class CategoryTaxLine {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "category_id" })
  categoryId: string;

  @ManyToOne(() => Category, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "category_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_lines_category_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  category?: Category;

  @Column({ type: "uuid", name: "tax_form_id" })
  taxFormId: string;

  @ManyToOne(() => TaxForm, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "tax_form_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_lines_form_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  taxForm?: TaxForm;

  /** A line of `taxFormId`, never of another form (CT-2). */
  @Column({ type: "uuid", name: "tax_form_line_id", nullable: true })
  taxFormLineId: string | null;

  @ManyToOne(() => TaxFormLine, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "tax_form_line_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_lines_line",
    },
    { name: "tax_form_id", referencedColumnName: "taxFormId" },
  ])
  taxFormLine?: TaxFormLine;

  /** Which copy of the form, such as "2" or "Rental: Main St"; free text. */
  @Column({
    type: "varchar",
    length: 50,
    name: "tax_form_copy",
    nullable: true,
  })
  taxFormCopy: string | null;

  /** The order the category's links are listed in, from 0. */
  @Column({ type: "smallint", default: 0 })
  position: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  /**
   * How the category is treated on this line (issue #3047); NULL reports it
   * under the category's own treatment and percentage.
   */
  @Column({
    type: "varchar",
    length: 20,
    name: "tax_treatment",
    nullable: true,
  })
  taxTreatment: TaxTreatment | null;

  /** The share claimable, in percent; only on DEDUCTIBLE or CREDIT (CT-3). */
  @Column({
    type: "decimal",
    precision: 5,
    scale: 2,
    name: "tax_percentage",
    nullable: true,
    transformer: numericTransformer,
  })
  taxPercentage: number | null;

  /** The tags the link requires (issue #3021); none counts every row. */
  @OneToMany(() => CategoryTaxLineTag, (tag) => tag.link)
  requiredTags?: CategoryTaxLineTag[];

  /**
   * The payees the link counts, or leaves out (issue #3044); none counts
   * every payee.
   */
  @OneToMany(() => CategoryTaxLinePayee, (payee) => payee.link)
  payees?: CategoryTaxLinePayee[];
}
