import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";
import { Category } from "../../categories/entities/category.entity";
import { User } from "../../users/entities/user.entity";

const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | null): number | null =>
    value === null ? null : Number(value),
};

/**
 * The owner's superannuation settings (docs/specs/superannuation.md section
 * 3): the yearly contribution caps, the currency they are in, and the
 * category that marks each kind of fund row. Every value is the owner's to
 * set; the defaults the service answers before the first save are only a
 * starting point. Declared unique here as well as in SQL because the
 * integration suite builds tables from the decorators alone.
 */
@Entity("superannuation_settings")
@Unique("uq_superannuation_settings_user", ["userId"])
export class SuperannuationSettings {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "concessional_cap",
    transformer: numericTransformer,
  })
  concessionalCap: number;

  @Column({
    type: "decimal",
    precision: 24,
    scale: 8,
    name: "non_concessional_cap",
    transformer: numericTransformer,
  })
  nonConcessionalCap: number;

  @Column({ type: "varchar", length: 3, name: "currency_code" })
  currencyCode: string;

  @Column({ type: "uuid", name: "employer_category_id", nullable: true })
  employerCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "employer_category_id" })
  employerCategory?: Category | null;

  @Column({
    type: "uuid",
    name: "salary_sacrifice_category_id",
    nullable: true,
  })
  salarySacrificeCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "salary_sacrifice_category_id" })
  salarySacrificeCategory?: Category | null;

  @Column({
    type: "uuid",
    name: "personal_concessional_category_id",
    nullable: true,
  })
  personalConcessionalCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "personal_concessional_category_id" })
  personalConcessionalCategory?: Category | null;

  @Column({
    type: "uuid",
    name: "non_concessional_category_id",
    nullable: true,
  })
  nonConcessionalCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "non_concessional_category_id" })
  nonConcessionalCategory?: Category | null;

  @Column({ type: "uuid", name: "fees_category_id", nullable: true })
  feesCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "fees_category_id" })
  feesCategory?: Category | null;

  @Column({ type: "uuid", name: "insurance_category_id", nullable: true })
  insuranceCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "insurance_category_id" })
  insuranceCategory?: Category | null;

  @Column({ type: "uuid", name: "tax_category_id", nullable: true })
  taxCategoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "tax_category_id" })
  taxCategory?: Category | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
