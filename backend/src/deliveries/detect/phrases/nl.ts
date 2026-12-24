import { type LanguagePhrases, wordings } from "./language-phrases";

const READY_TO_COLLECT = [
  "klaar om opgehaald te worden",
  "klaar om te worden opgehaald",
  "klaar om op te halen",
  "klaar om af te halen",
  "klaar om afgehaald te worden",
  "klaar voor afhaling",
];

/** "ligt klaar" is also said of an offer or an invoice, so after a noun only. */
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
        "voor de vervoerder",
        "voor de koerier",
      ]),
      ...wordings(
        ["", "is", "ligt", "staat"],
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
      ...LIES_READY,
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
  conditional: [
    // "zodra je bestelling klaarligt" holds none of the phrases: its verb comes last.
    ...wordings(READY_TO_COLLECT, [
      "in",
      "binnen",
      "vandaag",
      "morgen",
      "vanaf",
      "dezelfde dag",
    ]),
  ],
  trackingLabels: [
    "trackingnummer",
    "track & trace code",
    "track en trace code",
    "zendingnummer",
    "volgnummer",
  ],
};
