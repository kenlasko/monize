import type { LanguagePhrases } from "./language-phrases";

/** Polish. */
export const PL: LanguagePhrases = {
  code: "pl",
  matching: "word",
  phrases: {
    order_received: [
      "dziękujemy za zamówienie",
      "dziękujemy za złożenie zamówienia",
      "potwierdzenie zamówienia",
      "zamówienie zostało przyjęte",
      "przyjęliśmy twoje zamówienie",
      "zamówienie przyjęte",
    ],
    ready_to_ship: [
      "w przygotowaniu",
      "jest przygotowywane",
      "gotowe do wysyłki",
      "przygotowane do wysyłki",
      "etykieta utworzona",
    ],
    picked_up: [
      "odebrana od nadawcy",
      "przekazana kurierowi",
      "przekazano kurierowi",
      "przesyłka nadana",
    ],
    in_transit: [
      "zostało wysłane",
      "została wysłana",
      "zamówienie wysłane",
      "przesyłka wysłana",
      "jest w drodze",
      "w drodze",
      "w transporcie",
      "próba doręczenia",
      "nieudana próba doręczenia",
      "nie można doręczyć",
      "nie została doręczona",
      "nie zostało doręczone",
      "awizo",
    ],
    out_for_delivery: [
      "wydana do doręczenia",
      "przekazano do doręczenia",
      "w doręczeniu",
      "doręczymy dzisiaj",
      "dostarczymy dziś",
    ],
    delivered: [
      "została doręczona",
      "zostało doręczone",
      "doręczono",
      "została dostarczona",
      "zostało dostarczone",
    ],
  },
  subjectStart: {
    in_transit: ["wysłane", "wysłana"],
    delivered: ["doręczona", "dostarczona", "dostarczone"],
  },
  trackingLabels: [
    "numer przesyłki",
    "numer śledzenia",
    "numer listu przewozowego",
  ],
};
