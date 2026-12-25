import { type LanguagePhrases, wordings } from "./language-phrases";

/** The order, and its number when it is named. */
const ORDER = ["order (#)", "package (#)", "parcel (#)"];

const PICKUP = ["pickup", "pick up", "pick-up"];

const READY_FOR_PICKUP = [
  ...wordings(
    ["ready for"],
    ["", "in-store", "in store", "curbside", "store"],
    PICKUP,
  ),
  "ready for collection",
];

const READY = [
  ...READY_FOR_PICKUP,
  "ready to be picked up",
  "ready to be collected",
];

/** After a noun only: also said of other things ("a reward ready to collect"). */
const READY_AFTER_NOUN = ["ready to pick up", "ready to collect"];

const WAITING = [
  ...wordings(["is", "is still", "are"], ["waiting to be picked up"]),
  ...wordings(ORDER, ["is waiting to be collected"]),
];

/** A store only after a noun: the new collection "has arrived in store" too. */
const AT_COUNTER = [
  ...wordings(
    ["has arrived at", "has been delivered to", "was delivered to"],
    ["a", "an", "the", "your", "your local"],
    [
      ...wordings(["pickup", "pick-up", "pick up"], ["location", "point"]),
      "collection point",
      "locker",
      "parcel locker",
      "amazon locker",
      "ups access point",
      "post office",
    ],
  ),
  ...wordings(
    ["has been delivered to", "was delivered to"],
    ["the store", "your store", "your local store"],
  ),
  ...wordings(
    ORDER,
    ["has arrived"],
    ["in store", "in-store", "at the store", "at your store"],
  ),
  ...wordings(ORDER, ["has arrived at your local store"]),
  ...wordings(ORDER, ["is waiting for you at"]),
];

const PICKED_UP_BY_YOU = wordings(
  ["you", "you've", "you have"],
  ["picked up", "collected"],
  ["your order", "your package"],
);

/** "Ready for carrier pickup". */
const FOR_CARRIER = wordings(["ready for"], ["carrier", "courier"], PICKUP);

/** A delivery that failed, or was only tried. */
const FAILED = [
  "could not be delivered",
  "couldn't be delivered",
  "was not delivered",
  "wasn't delivered",
  "has not been delivered",
  "hasn't been delivered",
  "not delivered",
  ...wordings(
    ["not", "not be", "not been", "wasn't", "couldn't be", "hasn't been"],
    ["successfully delivered"],
  ),
  "delivery attempt",
  // Told with the "when" of a condition, but it happened.
  "when we attempted delivery",
  "when we made a delivery attempt",
  "delivery attempted",
  "attempted delivery",
  "failed delivery",
  "missed delivery",
  "delivery exception",
  "unable to deliver",
  "we missed you",
  "has not arrived",
  "hasn't arrived",
];

/** English. */
export const EN: LanguagePhrases = {
  code: "en",
  matching: "word",
  phrases: {
    order_received: [
      "thanks for your order",
      "thank you for your order",
      "thanks for your purchase",
      "thank you for your purchase",
      "thanks for shopping with us",
      "order confirmation",
      "order confirmed",
      "your order is confirmed",
      "order received",
      "we received your order",
      "we've received your order",
      "we have received your order",
      "we got your order",
      "your order has been received",
      "your order has been placed",
      "order placed",
    ],
    ready_to_ship: [
      "is being prepared",
      "being prepared for shipment",
      "preparing for shipment",
      "preparing your order",
      "preparing to ship",
      "ready to ship",
      "ready for shipment",
      "ready for dispatch",
      "will be shipped",
      "will be dispatched",
      "label created",
      "shipping label created",
      "is being packed",
      ...FOR_CARRIER,
      "awaiting carrier pickup",
      "awaiting courier pickup",
      "awaiting pickup by the carrier",
    ],
    picked_up: [
      "picked up by carrier",
      "picked up by the carrier",
      "picked up by the courier",
      "has been picked up",
      "was picked up",
      "handed over to the carrier",
      "handed over to the courier",
      "handed to the carrier",
      "received by the carrier",
      "accepted by the carrier",
      "collected by the courier",
      "have been picked up",
      ...wordings(ORDER, ["has been collected", "was collected"]),
    ],
    in_transit: [
      "has shipped",
      "have shipped",
      "has been shipped",
      "have been shipped",
      "was shipped",
      "were shipped",
      "is shipped",
      "order shipped",
      "shipment confirmation",
      "shipping confirmation",
      "shipping notification",
      "is on its way",
      "are on their way",
      "on its way",
      "in transit",
      "dispatched",
      "shipment delayed",
      ...FAILED,
    ],
    out_for_delivery: [
      "out for delivery",
      "arriving today",
      ...wordings(
        ["will be", "should be"],
        ["arriving today", "out for delivery today"],
      ),
      "arrives today",
      "will be delivered today",
      "will arrive today",
    ],
    delivered: [
      "was delivered",
      "were delivered",
      "has been delivered",
      "have been delivered",
      "is delivered",
      "got delivered",
      "successfully delivered",
      "delivery complete",
      "delivery completed",
      "has arrived",
      "have arrived",
    ],
    ready_for_pickup: [
      ...wordings(
        ["is", "is now", "are", "are now", "it's", "it's now"],
        READY,
      ),
      ...wordings(ORDER, ["is", "is now"], READY_AFTER_NOUN),
      ...wordings(["items are"], READY_AFTER_NOUN),
      ...WAITING,
      ...wordings(ORDER, ["is", "is now"], ["available for"], PICKUP),
      ...wordings(["is available for"], PICKUP, [
        "at the post office",
        "at your post office",
      ]),
      ...AT_COUNTER,
      "don't forget to pick up your order",
      "don't forget to collect your order",
    ],
    collected: [
      ...wordings(
        ["thanks for", "thank you for"],
        ["picking up", "collecting"],
        ["your order", "your package", "your parcel"],
      ),
      ...PICKED_UP_BY_YOU,
      ...wordings(
        ["was", "has been"],
        ["picked up by", "collected by"],
        ["the recipient", "the customer"],
      ),
    ],
  },
  subjectStart: {
    order_received: ["ordered"],
    in_transit: ["shipped"],
    delivered: ["delivered", "arrived"],
    ready_for_pickup: [
      ...wordings(
        ["", ...ORDER, "your order (#)", "your package (#)", "shipment (#)"],
        READY_FOR_PICKUP,
      ),
    ],
  },
  conditional: [
    // Of an email still to come; "this is a shipping confirmation" is not.
    ...wordings(
      ["receive", "send you", "email you", "get", "expect"],
      ["a", "another", "a separate", "your"],
      [
        "shipping confirmation",
        "shipment confirmation",
        "shipping notification",
      ],
    ),
    ...wordings(
      [
        "not",
        "not yet",
        "not be",
        "not been",
        "not yet been",
        "isn't",
        "wasn't",
        "hasn't been",
        "haven't been",
      ],
      ["dispatched"],
    ),
    ...wordings(
      ["not", "not yet", "isn't", "isn't yet"],
      ["on its way", "in transit"],
    ),
  ],
  context: {
    openers: [
      "when",
      "whenever",
      "once",
      "as soon as",
      "until",
      "till",
      "if",
      "after",
      "before",
      "unless",
      "whether",
      "the moment",
      "the minute",
      "by the time",
      "in case",
      "have you",
      ...wordings(["should"], ["your", "the", "we"]),
      ...wordings(
        ["we'll", "we will"],
        ["send", "email", "e-mail", "text", "notify", "let you know"],
      ),
      // Never a bare "you'll receive": "you'll receive it today as it is out for delivery".
      ...wordings(
        ["you'll", "you will"],
        ["receive", "get", "also receive", "then receive"],
        [
          "a",
          "an",
          "another",
          "our",
          "email",
          "emails",
          "confirmation",
          "notification",
          "notifications",
          "updates",
        ],
      ),
      ...wordings(["wait for"], ["our", "the", "an", "your"]),
    ],
    negations: [
      "not",
      "never",
      "hasn't",
      "haven't",
      "wasn't",
      "weren't",
      "will be",
      "can be",
      "to be",
      "should be",
      "soon be",
      "shortly be",
    ],
    failed: FAILED,
    conjunctions: ["and", "but"],
    order: [
      "order",
      "orders",
      "package",
      "packages",
      "parcel",
      "parcels",
      "shipment",
      // Never a bare "delivery": "is out for delivery" has no subject of its own.
      ...wordings(["your", "the", "our"], ["delivery"]),
      "purchase",
      "item",
      "items",
      "it",
      "we",
    ],
    after: wordings(
      ["", "email", "e-mail", "notification"],
      ["will be sent", "will be emailed", "will follow"],
    ),
    message: ["email", "e-mail", "message", "text", "notification"],
    waits: [
      ...wordings(
        [
          "in",
          "in just",
          "in under",
          "in less than",
          "in about",
          "in as little as",
          "within",
        ],
        [
          "# hour",
          "# hours",
          "# hrs",
          "# h",
          "#h",
          "# minutes",
          "# mins",
          "# min",
          "an hour",
          "one hour",
          "hours",
          "minutes",
        ],
      ),
      "in # days",
      "from tomorrow",
      "starting tomorrow",
    ],
    days: ["today", "same day", "tomorrow"],
    places: ["in store", "in-store"],
    waiting: WAITING,
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["by"], ["", "the", "a", "our", "your", "their"]),
      who: [
        "carrier",
        "courier",
        "driver",
        "delivery driver",
        "delivery partner",
        "delivery company",
        "delivery service",
        "shipping company",
        "shipping partner",
        "postal service",
      ],
    },
    carrierPhrases: FOR_CARRIER,
  },
  trackingLabels: [
    "tracking number is",
    "tracking number",
    "tracking no",
    "tracking id",
    "tracking code",
    "tracking",
    "waybill number",
    "consignment number",
    "parcel number",
  ],
};
