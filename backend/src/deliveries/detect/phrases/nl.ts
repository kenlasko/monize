import type { LanguagePhrases } from "./language-phrases";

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
    ],
    picked_up: [
      "opgehaald door de vervoerder",
      "is opgehaald",
      "overgedragen aan de vervoerder",
      "afgegeven aan de vervoerder",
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
  },
  subjectStart: {
    in_transit: ["verzonden"],
    delivered: ["bezorgd", "afgeleverd"],
  },
  trackingLabels: [
    "trackingnummer",
    "track & trace code",
    "track en trace code",
    "zendingnummer",
    "volgnummer",
  ],
};
