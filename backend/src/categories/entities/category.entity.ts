import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Unique,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { CategoryType } from "../category-type.util";
import type { BudgetMark, TaxTreatment } from "../category-tax.types";
import type { CategoryTaxLineRef } from "../category-tax-line.types";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

@Entity("categories")
// The target of the `(category_id, user_id)` key of `category_tax_lines`.
@Unique("uq_categories_id_user", ["id", "userId"])
export class Category {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "parent_id", nullable: true })
  parentId: string | null;

  @ManyToOne(() => Category, (category) => category.children, {
    nullable: true,
  })
  @JoinColumn({ name: "parent_id" })
  parent: Category | null;

  @OneToMany(() => Category, (category) => category.parent)
  children: Category[];

  @Column({ type: "varchar", length: 255 })
  name: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  @Column({ type: "varchar", length: 50, nullable: true })
  icon: string | null;

  @Column({ type: "varchar", length: 7, nullable: true })
  color: string | null;

  /**
   * The category's type: Income, Expense or Transfer (INV-CATEGORY-003). A
   * child has its parent's; the categories trigger gives it on insert and on a
   * move. A value built in code may leave it to the column default.
   */
  @Column({
    name: "category_type",
    type: "varchar",
    length: 10,
    default: "expense",
  })
  categoryType: CategoryType;

  @Column({ name: "auto_sign", type: "boolean", nullable: true })
  autoSign: boolean | null;

  @Column({ name: "is_system", default: false })
  isSystem: boolean;

  // Category groups, budget marks and tax reporting
  // (docs/specs/category-tax-groups.md sections 5 to 7). The group
  // reference is a plain column, not relations: each is a composite foreign
  // key in `database/schema.sql` with `ON DELETE SET NULL (column)`, which
  // TypeORM cannot declare (it would null `user_id` or `tax_form_id` too). The
  // integration harness replays them from the migration. The CHECKs and the
  // abbreviation's partial unique index are carried from `schema.sql` the
  // same way as every other.

  /** The category's own group; null means it takes its nearest ancestor's. */
  @Column({ type: "uuid", name: "category_group_id", nullable: true })
  categoryGroupId: string | null;

  /** "Mark as" for budgeting and trending; null means inherit. */
  @Column({
    type: "varchar",
    length: 20,
    name: "budget_mark",
    nullable: true,
  })
  budgetMark: BudgetMark | null;

  /** Unique per owner, case-insensitively (CT-5). */
  @Column({ type: "varchar", length: 20, nullable: true })
  abbreviation: string | null;

  /**
   * "Include on Tax Reports". Only the Tax Summary reads it; unticking keeps
   * every other tax field (CT-4).
   */
  @Column({ name: "tax_include", type: "boolean", default: false })
  taxInclude: boolean;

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

  /**
   * The tax form lines the category is reported on, in order: not a column
   * but the rows of `category_tax_lines`, attached by the reads that answer
   * a category (`loadCategoryTaxLines`). The three `tax_form_*` columns this
   * replaced stay in the table until a later release drops them; nothing
   * reads them, and `replaceCategoryTaxLines` mirrors the first link into
   * them for the previous release.
   */
  taxLines?: CategoryTaxLineRef[];

  // The superseded columns, mapped only so the entity-built test schema has
  // the columns the CHECKs carried from `schema.sql` name. Never selected,
  // inserted or updated through the entity; only the raw mirror in
  // `src/categories/category-tax-lines.ts` writes them.
  @Column({
    type: "uuid",
    name: "tax_form_id",
    nullable: true,
    select: false,
    insert: false,
    update: false,
  })
  legacyTaxFormId?: string | null;

  @Column({
    type: "uuid",
    name: "tax_form_line_id",
    nullable: true,
    select: false,
    insert: false,
    update: false,
  })
  legacyTaxFormLineId?: string | null;

  @Column({
    type: "varchar",
    length: 50,
    name: "tax_form_copy",
    nullable: true,
    select: false,
    insert: false,
    update: false,
  })
  legacyTaxFormCopy?: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;
}
