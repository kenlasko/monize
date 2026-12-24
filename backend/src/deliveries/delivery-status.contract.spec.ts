import { readFileSync } from "fs";
import { join } from "path";
import { getMetadataArgsStorage } from "typeorm";

import {
  DELIVERY_DETECTED_BY,
  DELIVERY_EVENT_SOURCES,
  DELIVERY_MATCH_KINDS,
  DELIVERY_STATUSES,
} from "./delivery-status";
import { Delivery } from "./entities/delivery.entity";
import { DeliveryEvent } from "./entities/delivery-event.entity";

/**
 * Each delivery vocabulary is one list, and this is where that is checked:
 * the CHECK constraints in `database/schema.sql` and their copies on the
 * entities' `@Check` are the lists the database accepts, and each is compared
 * with its constant in both directions. A value the code writes and the
 * database refuses fails the delivery pass at runtime; a value the database
 * admits and the constant does not know cannot be read or labelled.
 */

const SCHEMA_PATH = join(__dirname, "..", "..", "..", "database", "schema.sql");

interface Vocabulary {
  constraint: string;
  column: string;
  entity: typeof Delivery | typeof DeliveryEvent;
  values: readonly string[];
  /** `column IS NULL OR column IN (...)` rather than a bare `IN`. */
  nullable: boolean;
}

const VOCABULARIES: Vocabulary[] = [
  {
    constraint: "chk_deliveries_status",
    column: "status",
    entity: Delivery,
    values: DELIVERY_STATUSES,
    nullable: false,
  },
  {
    constraint: "chk_delivery_events_status",
    column: "status",
    entity: DeliveryEvent,
    values: DELIVERY_STATUSES,
    nullable: false,
  },
  {
    constraint: "chk_delivery_events_source",
    column: "source",
    entity: DeliveryEvent,
    values: DELIVERY_EVENT_SOURCES,
    nullable: false,
  },
  {
    constraint: "chk_delivery_events_detected_by",
    column: "detected_by",
    entity: DeliveryEvent,
    values: DELIVERY_DETECTED_BY,
    nullable: false,
  },
  {
    constraint: "chk_delivery_events_match_kind",
    column: "match_kind",
    entity: DeliveryEvent,
    values: DELIVERY_MATCH_KINDS,
    nullable: true,
  },
];

function valuesIn(list: string): string[] {
  return [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]).sort();
}

function checkPattern({ constraint, column, nullable }: Vocabulary): RegExp {
  const nullArm = nullable ? `${column}\\s+IS\\s+NULL\\s+OR\\s+` : "";
  return new RegExp(
    `CONSTRAINT\\s+${constraint}\\s+CHECK\\s*\\(\\s*${nullArm}${column}\\s+IN\\s*\\(([^)]*)\\)\\s*\\)`,
    "i",
  );
}

describe("delivery vocabularies", () => {
  const schema = readFileSync(SCHEMA_PATH, "utf8");

  describe.each(VOCABULARIES)("$constraint", (vocabulary) => {
    const expected = [...vocabulary.values].sort();

    it("matches the CHECK in database/schema.sql", () => {
      const match = checkPattern(vocabulary).exec(schema);
      if (!match) {
        throw new Error(
          `No \`CONSTRAINT ${vocabulary.constraint} CHECK (...${vocabulary.column} ` +
            "IN (...))` found in database/schema.sql. The constraint was renamed " +
            "or reworded; update this parser, or this guard is checking nothing.",
        );
      }
      expect(valuesIn(match[1])).toEqual(expected);
    });

    it("matches the entity's @Check", () => {
      const check = getMetadataArgsStorage().checks.find(
        (c) =>
          c.target === vocabulary.entity && c.name === vocabulary.constraint,
      );
      expect(check).toBeDefined();
      const expression = check?.expression ?? "";
      expect(expression).toMatch(
        vocabulary.nullable
          ? new RegExp(
              `^${vocabulary.column} IS NULL OR ${vocabulary.column} IN \\(`,
            )
          : new RegExp(`^${vocabulary.column} IN \\(`),
      );
      expect(valuesIn(expression)).toEqual(expected);
    });
  });

  it("orders the statuses as a package moves through them", () => {
    expect(DELIVERY_STATUSES).toEqual([
      "order_received",
      "ready_to_ship",
      "picked_up",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "ready_for_pickup",
      "collected",
    ]);
  });
});
