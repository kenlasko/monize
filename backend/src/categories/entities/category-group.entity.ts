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

/**
 * A user-defined group of categories that cuts across the parent/child tree
 * (docs/future-plans/category-tax-groups.md section 5). A category belongs to
 * at most one, and one with none of its own takes its nearest ancestor's.
 *
 * `(id, user_id)` is unique so a category can reference a group of its own
 * owner only (the composite foreign key in `database/schema.sql`); declared
 * here as well because the integration suites build tables from the
 * decorators and replay the migration's foreign keys on top. The
 * case-insensitive name unique is an expression index the harness carries
 * from `schema.sql`.
 */
@Entity("category_groups")
@Unique("uq_category_groups_id_user", ["id", "userId"])
export class CategoryGroup {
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

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
