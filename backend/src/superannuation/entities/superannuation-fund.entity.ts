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
import { Account } from "../../accounts/entities/account.entity";
import { User } from "../../users/entities/user.entity";

/** A DATE column read as `YYYY-MM-DD` text, never as an instant. */
const dateTransformer = {
  from: (value: string | Date | null): string | null => {
    if (!value) return null;
    if (typeof value === "string") return value;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  },
  to: (value: string | Date | null): string | Date | null => value,
};

/**
 * An investment account the owner treats as an Australian superannuation fund
 * (docs/specs/superannuation.md section 2). `accountId` is the brokerage half
 * of a pair, or a standalone investment account; the linked cash half is part
 * of the same fund. Declared unique here as well as in SQL because the
 * integration suite builds tables from the decorators alone.
 */
@Entity("superannuation_funds")
@Unique("uq_superannuation_funds_account", ["accountId"])
export class SuperannuationFund {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "account_id" })
  accountId: string;

  @ManyToOne(() => Account, { onDelete: "CASCADE" })
  @JoinColumn({ name: "account_id" })
  account?: Account;

  /** When the member meets a condition of release; `null` when not said. */
  @Column({
    type: "date",
    name: "preservation_date",
    nullable: true,
    transformer: dateTransformer,
  })
  preservationDate: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
