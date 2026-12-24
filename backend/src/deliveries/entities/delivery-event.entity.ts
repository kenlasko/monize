import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { EmailReceipt } from "../../email-receipts/entities/email-receipt.entity";
import { Delivery } from "./delivery.entity";
import type {
  DeliveryDetectedBy,
  DeliveryEventSource,
  DeliveryMatchKind,
  DeliveryStatus,
} from "../delivery-status";

/**
 * One observation of a delivery status at a time
 * (docs/specs/delivery-tracking.md section 3), read from a stored email
 * (`source = 'email'`) or entered by a person (`source = 'manual'`).
 *
 * An email event with no `deliveryId` is unmatched; `dismissedAt` marks one a
 * person said is not theirs to track (INV-DELIVERY-005). A manual event always
 * has a delivery (`chk_delivery_events_manual_has_delivery`, declared in SQL
 * only, as the warranty entity's cross-column rules are). Deleting the stored
 * email keeps the event (ON DELETE SET NULL); one email yields at most one
 * event (`uq_delivery_events_email_receipt`, INV-DELIVERY-002).
 *
 * The vocabulary CHECKs are copied here from database/schema.sql;
 * `delivery-status.contract.spec.ts` compares both with the constants in
 * `delivery-status.ts`.
 */
@Entity("delivery_events")
@Index("idx_delivery_events_delivery", ["deliveryId"])
// Declared here as well as in the migration, because the database-backed
// suites build their schema from the entities.
@Index("uq_delivery_events_email_receipt", ["emailReceiptId"], {
  unique: true,
  where: "email_receipt_id IS NOT NULL",
})
@Index("idx_delivery_events_unmatched", ["userId", "occurredAt"], {
  where: "delivery_id IS NULL AND dismissed_at IS NULL",
})
@Check(
  "chk_delivery_events_status",
  "status IN ('order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'ready_for_pickup', 'collected')",
)
@Check("chk_delivery_events_source", "source IN ('email', 'manual')")
@Check(
  "chk_delivery_events_detected_by",
  "detected_by IN ('rules', 'ai', 'manual')",
)
@Check(
  "chk_delivery_events_match_kind",
  "match_kind IS NULL OR match_kind IN ('tracking', 'receipt', 'reference', 'payee_domain', 'manual')",
)
export class DeliveryEvent {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "uuid", name: "delivery_id", nullable: true })
  deliveryId: string | null;

  @ManyToOne(() => Delivery, { onDelete: "CASCADE", nullable: true })
  @JoinColumn({ name: "delivery_id" })
  delivery?: Delivery | null;

  @Column({ type: "uuid", name: "email_receipt_id", nullable: true })
  emailReceiptId: string | null;

  @ManyToOne(() => EmailReceipt, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "email_receipt_id" })
  emailReceipt?: EmailReceipt | null;

  /** As read or given; what it counts as on its delivery is `countedStatuses`. */
  @Column({ type: "varchar", length: 20 })
  status: DeliveryStatus;

  /** The email's date (`original_sent_at ?? received_at`), or the time a person gave. */
  @Column({ type: "timestamptz", name: "occurred_at" })
  occurredAt: Date;

  @Column({ type: "varchar", length: 10 })
  source: DeliveryEventSource;

  @Column({ type: "varchar", length: 10, name: "detected_by" })
  detectedBy: DeliveryDetectedBy;

  /** How the delivery was found (spec section 6); `manual` for a person's link. */
  @Column({ type: "varchar", length: 20, name: "match_kind", nullable: true })
  matchKind: DeliveryMatchKind | null;

  /** As read from the email. */
  @Column({
    type: "varchar",
    length: 60,
    name: "tracking_number",
    nullable: true,
  })
  trackingNumber: string | null;

  @Column({ type: "varchar", length: 40, nullable: true })
  carrier: string | null;

  @Column({ type: "timestamptz", name: "dismissed_at", nullable: true })
  dismissedAt: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
