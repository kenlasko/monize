import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { TaxForm } from "./tax-form.entity";

/**
 * One line of a tax form (docs/future-plans/category-tax-groups.md section 5).
 * A line belongs to one form of its own owner: the form reference is the
 * composite `(tax_form_id, user_id)` key, as `bank_sync_provider_requests`
 * references its credential.
 *
 * `(id, tax_form_id)` is unique because a category names its line as the
 * pair `(tax_form_line_id, tax_form_id)`, which is how a line from another
 * form is refused (CT-2). Declared here as well as in SQL because the
 * integration suites build tables from the decorators and replay that
 * foreign key on top. The unique on form, line number and name is an
 * expression index the harness carries from `schema.sql`.
 */
@Entity("tax_form_lines")
@Unique("uq_tax_form_lines_id_form", ["id", "taxFormId"])
export class TaxFormLine {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "tax_form_id" })
  taxFormId: string;

  @ManyToOne(() => TaxForm, (form) => form.lines, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "tax_form_id",
      referencedColumnName: "id",
      // The name schema.sql gives it, so a refusal reads the same in the
      // entity-built test schema as in production.
      foreignKeyConstraintName: "fk_tax_form_lines_form_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  taxForm?: TaxForm;

  /** The form's own numbering, such as "10400" or "1a"; free text. */
  @Column({
    type: "varchar",
    length: 50,
    name: "line_number",
    nullable: true,
  })
  lineNumber: string | null;

  @Column({ type: "varchar", length: 255 })
  name: string;

  /** Where an imported line came from, such as "TXF:460". */
  @Column({
    type: "varchar",
    length: 50,
    name: "external_ref",
    nullable: true,
  })
  externalRef: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
