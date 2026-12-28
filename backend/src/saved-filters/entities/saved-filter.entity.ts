import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import {
  SAVED_FILTER_NAME_MAX_LENGTH,
  SavedFilterParams,
  SavedFilterSurface,
} from "../saved-filter.types";

/**
 * One name per person and page, ignoring case. An expression index, which
 * TypeORM has no decorator for: it is declared in `database/schema.sql`.
 */
export const SAVED_FILTER_NAME_UNIQUE_INDEX =
  "uq_saved_filters_user_surface_name";

/** The filters a person has on, on one page, under a name of their own. */
@Entity("saved_filters")
export class SavedFilter {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ type: "uuid", name: "user_id" })
  userId: string;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user?: User;

  @Column({ type: "varchar", length: 20 })
  surface: SavedFilterSurface;

  @Column({ type: "varchar", length: SAVED_FILTER_NAME_MAX_LENGTH })
  name: string;

  @Column({ type: "jsonb" })
  filters: SavedFilterParams;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;
}
