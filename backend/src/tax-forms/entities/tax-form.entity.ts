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
import { TaxFormLine } from "./tax-form-line.entity";

/**
 * A tax form the user reports categories on, such as "Schedule A" or
 * "T1 General" (docs/future-plans/category-tax-groups.md section 5). Users
 * build their own; a Money import creates them from the file.
 *
 * `(id, user_id)` is unique so a line or a category can reference a form of
 * its own owner only (the composite foreign keys in `database/schema.sql`);
 * declared here as well because the integration suites build tables from the
 * decorators. The case-insensitive name unique is an expression index the
 * harness carries from `schema.sql`.
 */
@Entity("tax_forms")
@Unique("uq_tax_forms_id_user", ["id", "userId"])
export class TaxForm {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "varchar", length: 255 })
  name: string;

  @Column({ type: "text", nullable: true })
  description: string | null;

  /** Free text such as "CA", "US" or "DE". */
  @Column({ type: "varchar", length: 50, nullable: true })
  jurisdiction: string | null;

  @Column({
    type: "varchar",
    length: 50,
    name: "external_ref",
    nullable: true,
  })
  externalRef: string | null;

  @OneToMany(() => TaxFormLine, (line) => line.taxForm)
  lines?: TaxFormLine[];

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
