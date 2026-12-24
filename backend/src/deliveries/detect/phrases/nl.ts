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

const IN_STORE = ["", "in de winkel"];

/**
 * "ligt klaar" is also said of an offer or an invoice, so after a noun only;
 * and "klaar voor" or "klaar om" anything but the pickup is not ready for it.
 */
const LIES_READY = wordings(
  ["bestelling", "pakket", "zending"],
  ["ligt", "staat"],
  ["klaar"],
);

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
      ...wordings(
        ["klaar om opgehaald te worden"],
        ["door de vervoerder", "door de koerier"],
      ),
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
      "bezorgpoging",
      "kon niet worden bezorgd",
      "niet bezorgd",
      "we hebben je gemist",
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
      ...wordings(
        ["bestelling", "pakket"],
        ["ligt", "staat"],
        ["voor je klaar", "voor u klaar"],
      ),
      ...wordings(["is", "ligt", "staat", "liggen", "staan"], READY_TO_COLLECT),
      ...wordings(
        ["ligt klaar"],
        ["op", "bij", "in"],
        [
          "het afhaalpunt",
          "je afhaalpunt",
          "een postnl-punt",
          "het postnl-punt",
        ],
      ),
      "bestelling kan worden opgehaald",
      "bestelling kan opgehaald worden",
      "pakket kan worden opgehaald",
      "pakket kan opgehaald worden",
      ...wordings(
        ["is aangekomen", "is bezorgd", "is afgeleverd"],
        ["op", "bij"],
        [
          "het afhaalpunt",
          "je afhaalpunt",
          "een postnl-punt",
          "het postnl-punt",
        ],
      ),
      "bestelling is aangekomen in de winkel",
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
    ready_for_pickup: READY_TO_COLLECT,
  },
  conditional: [...wordings(LIES_READY, ["voor", "om"])],
  promotional: [
    ...wordings(READY_TO_COLLECT, IN_STORE, [
      "vandaag",
      "nog vandaag",
      "dezelfde dag",
      "morgen",
    ]),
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
      "je ontvangt",
      "u ontvangt",
    ],
    negations: ["niet", "nooit", "wordt", "worden"],
    after: wordings(IN_STORE, [
      ...wordings(["in #", "over #"], ["uur", "minuten", "min", "dagen"]),
      "in minder dan",
      "in slechts",
      "binnen",
      "vanaf #",
      "vanaf morgen",
    ]),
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
