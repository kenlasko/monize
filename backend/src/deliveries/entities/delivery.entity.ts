import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { Transaction } from "../../transactions/entities/transaction.entity";
import type { DeliveryStatus } from "../delivery-status";

/**
 * One package of one transaction (docs/specs/delivery-tracking.md section 3).
 * A delivery never moves money and never changes its transaction; it is
 * deleted with it (ON DELETE CASCADE).
 *
 * `status` is the furthest of what the delivery's events count as
 * (`countedStatuses`) and `statusAt` the earliest time an event counted as it
 * (INV-DELIVERY-001). `trackingNumber` is normalized (upper case, no spaces).
 *
 * `uq_deliveries_transaction_tracking` (UNIQUE NULLS NOT DISTINCT
 * (transaction_id, tracking_number)) is declared in SQL only: TypeORM cannot
 * express NULLS NOT DISTINCT, and the database-backed suites carry it over
 * from database/schema.sql (test/helpers/schema-constraints.ts). The status
 * CHECK is copied here from the schema; `delivery-status.contract.spec.ts`
 * compares both with `DELIVERY_STATUSES`.
 */
@Entity("deliveries")
@Index("idx_deliveries_user", ["userId"])
@Check(
  "chk_deliveries_status",
  "status IN ('order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'ready_for_pickup', 'collected')",
)
export class Delivery {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "transaction_id" })
  transactionId: string;

  @ManyToOne(() => Transaction, { onDelete: "CASCADE" })
  @JoinColumn({ name: "transaction_id" })
  transaction?: Transaction;

  @Column({
    type: "varchar",
    length: 60,
    name: "tracking_number",
    nullable: true,
  })
  trackingNumber: string | null;

  /** A display label, e.g. "UPS". */
  @Column({ type: "varchar", length: 40, nullable: true })
  carrier: string | null;

  @Column({ type: "varchar", length: 20 })
  status: DeliveryStatus;

  @Column({ type: "timestamptz", name: "status_at" })
  statusAt: Date;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
