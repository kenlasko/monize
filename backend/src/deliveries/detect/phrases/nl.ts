import { type LanguagePhrases, wordings } from "./language-phrases";

const READY_TO_COLLECT = [
  "klaar om opgehaald te worden",
  "klaar om te worden opgehaald",
  "klaar om op te halen",
  "klaar om af te halen",
  "klaar om afgehaald te worden",
  "klaar voor afhaling",
  "klaar voor afhalen",
  "klaar voor ophalen",
];

const ORDER = ["bestelling (#)", "pakket (#)"];

/** Where a parcel is brought. */
const PICKUP_POINT = [
  "het afhaalpunt",
  "je afhaalpunt",
  "een afhaalpunt",
  "een postnl-punt",
  "het postnl-punt",
  "een pakketautomaat",
  "de pakketautomaat",
  "het postkantoor",
];

/** A store only after a noun: a new collection arrives there too. */
const AT_COUNTER = [
  ...wordings(
    ["is aangekomen", "is bezorgd", "is afgeleverd"],
    ["op", "bij", "in"],
    PICKUP_POINT,
  ),
  ...wordings(
    ORDER,
    ["is aangekomen", "is bezorgd", "is afgeleverd"],
    ["in de winkel", "bij de winkel", "in onze winkel"],
  ),
];

/**
 * "ligt klaar" is also said of an offer or an invoice, so after a noun only;
 * and "klaar voor" or "klaar om" anything but the pickup is not ready for it.
 */
const LIES_READY = wordings(
  [...ORDER, "zending (#)"],
  ["ligt", "staat"],
  ["klaar"],
);

/** A delivery that failed, or was only tried. */
const FAILED = [
  "bezorgpoging",
  "kon niet worden bezorgd",
  "niet bezorgd",
  "we hebben je gemist",
];

/** Dutch. */
export const NL: LanguagePhrases = {
  code: "nl",
  matching: "word",
  phrases: {
    order_received: [
      "bedankt voor je bestelling",
      "bedankt voor uw bestelling",
      "orderbevestiging",
      "bevestiging van je bestelling",
      "bevestiging van uw bestelling",
      "bestelling ontvangen",
      "we hebben je bestelling ontvangen",
      "bestelling bevestigd",
    ],
    ready_to_ship: [
      "wordt klaargemaakt",
      "wordt ingepakt",
      "klaar voor verzending",
      "verzendlabel aangemaakt",
      "zending is aangemeld",
      "wordt verzonden",
      ...wordings(LIES_READY, [
        "voor verzending",
        "om verzonden te worden",
        "om te worden verzonden",
      ]),
      "wacht op ophaling door de vervoerder",
    ],
    picked_up: [
      "opgehaald door de vervoerder",
      "is opgehaald",
      "overgedragen aan de vervoerder",
      "afgegeven aan de vervoerder",
      "zijn opgehaald",
      "is afgehaald",
    ],
    in_transit: [
      "is verzonden",
      "zijn verzonden",
      "is onderweg",
      "verzendbevestiging",
      ...FAILED,
    ],
    out_for_delivery: [
      "wordt vandaag bezorgd",
      "komt vandaag",
      "bezorger is onderweg",
      "chauffeur is onderweg",
      "in bezorging",
    ],
    delivered: [
      "is bezorgd",
      "zijn bezorgd",
      "is vandaag bezorgd",
      "is afgeleverd",
      "is aangekomen",
    ],
    ready_for_pickup: [
      ...wordings(LIES_READY, ["", "voor je", "voor jou", "voor u"]),
      ...wordings(ORDER, ["ligt", "staat"], ["voor je klaar", "voor u klaar"]),
      ...wordings(["is", "ligt", "staat", "liggen", "staan"], READY_TO_COLLECT),
      ...wordings(["ligt klaar"], ["op", "bij", "in"], PICKUP_POINT),
      ...wordings(ORDER, ["kan worden opgehaald", "kan opgehaald worden"]),
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["bedankt voor het ophalen van", "bedankt voor het afhalen van"],
        ["je bestelling", "uw bestelling", "je pakket", "uw pakket"],
      ),
      "je hebt je bestelling opgehaald",
      "je hebt je pakket opgehaald",
      "u hebt uw bestelling opgehaald",
      "u heeft uw bestelling opgehaald",
      "is opgehaald door de ontvanger",
      "is door de ontvanger opgehaald",
    ],
  },
  subjectStart: {
    in_transit: ["verzonden"],
    delivered: ["bezorgd", "afgeleverd"],
    ready_for_pickup: wordings(
      ["", ...ORDER, "je bestelling (#)", "uw bestelling (#)"],
      READY_TO_COLLECT,
    ),
  },
  conditional: [
    ...wordings(LIES_READY, ["voor", "om"]),
    "in de verzendbevestiging",
  ],
  context: {
    openers: [
      "zodra",
      "wanneer",
      "als",
      "indien",
      "nadat",
      "voordat",
      "totdat",
      "mocht",
      "op het moment dat",
      // Never a bare "je ontvangt": "je ontvangt je pakket vandaag, het is onderweg".
      ...wordings(
        [
          "je ontvangt",
          "u ontvangt",
          "ontvang je",
          "ontvangt u",
          "je krijgt",
          "u krijgt",
          "krijg je",
          "krijgt u",
        ],
        [
          "",
          "dan",
          "ook",
          "nog",
          "van ons",
          "van ons nog",
          "nog van ons",
          "binnenkort",
        ],
        ["een", "bericht", "het bericht", "e-mail", "de e-mail"],
      ),
      ...wordings(
        ["we sturen", "wij sturen", "sturen we", "sturen wij"],
        ["", "je", "u", "jou"],
        ["", "dan", "ook", "nog", "binnenkort"],
        ["een"],
      ),
      "wacht tot",
      // Never a bare "wacht op": "je bestelling wacht op je".
      ...wordings(["wacht op"], ["de", "een", "onze"]),
    ],
    negations: ["niet", "nooit", "wordt", "worden"],
    failed: FAILED,
    conjunctions: ["en", "maar"],
    order: ["bestelling", "pakket", "zending", "artikel"],
    message: ["e-mail", "mail", "bericht"],
    waits: [
      ...wordings(
        ["in", "in slechts", "in minder dan", "binnen", "over"],
        [
          "# uur",
          "# minuten",
          "# min",
          "een uur",
          "een paar uur",
          "enkele uren",
        ],
      ),
      "in # dagen",
      "over # dagen",
      "vanaf #",
      "vanaf morgen",
    ],
    days: ["vandaag", "nog vandaag", "dezelfde dag", "morgen"],
    places: ["in de winkel"],
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["door", "voor"], ["", "de", "een", "onze"]),
      who: [
        "vervoerder",
        "koerier",
        "koeriersdienst",
        "bezorger",
        "bezorgdienst",
        "pakketdienst",
        "chauffeur",
        "postbode",
      ],
    },
  },
  trackingLabels: [
    "trackingnummer",
    "track & trace code",
    "track en trace code",
    "zendingnummer",
    "volgnummer",
  ],
};
