import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Tag } from "../../tags/entities/tag.entity";
import { CategoryTaxLine } from "./category-tax-line.entity";

/**
 * One tag a category's tax form line requires (issue #3021,
 * docs/specs/category-tax-groups.md section 5). A link with none counts every
 * row of its category; a link with some counts a row whose transaction or
 * split line carries any of them.
 *
 * Both references are composite foreign keys on `(id, user_id)`, same-owner
 * by construction, and both cascade: a category's links are replaced
 * wholesale on every save, and deleting a tag removes it from every link.
 * Declared here as well as in SQL because the integration suites build
 * tables from the decorators. Read and written only through
 * `src/categories/category-tax-lines.ts`.
 */
@Entity("category_tax_line_tags")
export class CategoryTaxLineTag {
  @PrimaryColumn({ type: "uuid", name: "category_tax_line_id" })
  categoryTaxLineId: string;

  @PrimaryColumn({ type: "uuid", name: "tag_id" })
  tagId: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @ManyToOne(() => CategoryTaxLine, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "category_tax_line_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_line_tags_link_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  link?: CategoryTaxLine;

  @ManyToOne(() => Tag, { onDelete: "CASCADE" })
  @JoinColumn([
    {
      name: "tag_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "fk_category_tax_line_tags_tag_owner",
    },
    { name: "user_id", referencedColumnName: "userId" },
  ])
  tag?: Tag;
}
