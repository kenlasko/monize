import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Unique,
  Index,
} from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { Security } from "./security.entity";

/**
 * Where a split history entry came from. `security_splits_source_check` in
 * `database/schema.sql` holds the same list
 * (`security-splits.guard.spec.ts` compares them).
 */
export enum SecuritySplitSource {
  MANUAL = "MANUAL",
  MICROSOFT_MONEY = "MICROSOFT_MONEY",
}

/** One entry per security and date (SSH-3). */
export const SECURITY_SPLIT_UNIQUE = "uq_security_splits_security_date";

const numericTransformer = {
  to: (value: number): number => value,
  from: (value: string): number => Number(value),
};

/**
 * One stock split a security had, as a record
 * (`docs/specs/security-split-history.md`).
 *
 * It changes no holding and no cost basis (SSH-1): the share counts already
 * include it. The split that multiplies a position is an investment
 * transaction with action `SPLIT`, which belongs to one account.
 */
@Entity("security_splits")
@Unique(SECURITY_SPLIT_UNIQUE, ["securityId", "splitDate"])
export class SecuritySplit {
  @ApiProperty()
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @ApiProperty()
  @Index("idx_security_splits_user")
  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ApiProperty()
  @Column({ type: "uuid", name: "security_id" })
  securityId: string;

  @ApiProperty({ example: "2022-07-18" })
  @Column({
    type: "date",
    name: "split_date",
    transformer: {
      // A DATE stays a string: a Date parsed in UTC can shift the day.
      from: (value: string | Date): string => {
        if (!value || typeof value === "string") return value as string;
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
      },
      to: (value: string | Date): string | Date => value,
    },
  })
  splitDate: string;

  /** Shares held after the split for every `oldShares` held before it. */
  @ApiProperty({ example: 3 })
  @Column({
    type: "decimal",
    precision: 20,
    scale: 8,
    name: "new_shares",
    transformer: numericTransformer,
  })
  newShares: number;

  @ApiProperty({ example: 2 })
  @Column({
    type: "decimal",
    precision: 20,
    scale: 8,
    name: "old_shares",
    transformer: numericTransformer,
  })
  oldShares: number;

  @ApiProperty({ enum: SecuritySplitSource })
  @Column({
    type: "varchar",
    length: 20,
    default: SecuritySplitSource.MANUAL,
  })
  source: SecuritySplitSource;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @ManyToOne(() => Security, { onDelete: "CASCADE" })
  @JoinColumn({ name: "security_id" })
  security: Security;
}
