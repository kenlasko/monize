import { type LanguagePhrases, wordings } from "./language-phrases";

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
      ...wordings(
        ["", "jest", "jest już", "przesyłka", "paczka"],
        ["gotowa do odbioru przez kuriera"],
      ),
      "jest gotowe do odbioru przez kuriera",
      "zamówienie gotowe do odbioru przez kuriera",
      ...wordings(
        ["", "przesyłka", "paczka", "zamówienie"],
        ["czeka na odbiór przez kuriera"],
      ),
    ],
    picked_up: [
      "odebrana od nadawcy",
      "przekazana kurierowi",
      "przekazano kurierowi",
      "przesyłka nadana",
      "przesyłka została odebrana",
      "paczka została odebrana",
      "zamówienie zostało odebrane",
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
    ready_for_pickup: [
      ...wordings(
        ["jest", "jest już"],
        ["gotowa do odbioru", "gotowe do odbioru"],
      ),
      "są gotowe do odbioru",
      "przesyłka gotowa do odbioru",
      "paczka gotowa do odbioru",
      ...wordings(["przesyłka", "paczka", "zamówienie"], ["czeka na odbiór"]),
      ...wordings(
        ["czeka na odbiór w"],
        ["paczkomacie", "automacie", "placówce"],
      ),
      "przesyłka czeka na ciebie w",
      "paczka czeka na ciebie w",
    ],
    collected: [
      ...wordings(
        ["dziękujemy za"],
        ["odbiór", "odebranie"],
        ["zamówienia", "przesyłki", "paczki"],
      ),
      ...wordings(
        ["została odebrana", "zostało odebrane"],
        ["przez odbiorcę", "przez adresata", "przez klienta"],
      ),
    ],
  },
  subjectStart: {
    in_transit: ["wysłane", "wysłana"],
    delivered: ["doręczona", "dostarczona", "dostarczone"],
    ready_for_pickup: [
      ...wordings(["", "twoje"], ["zamówienie gotowe do odbioru"]),
      "gotowe do odbioru",
      "gotowa do odbioru",
    ],
  },
  conditional: [
    ...wordings(
      ["gdy", "kiedy", "jak tylko"],
      ["zamówienie jest", "twoje zamówienie jest"],
      ["gotowe do odbioru"],
    ),
    ...wordings(
      ["gdy", "kiedy", "jak tylko"],
      ["przesyłka jest", "paczka jest", "twoja paczka jest"],
      ["gotowa do odbioru"],
    ),
    ...wordings(
      ["", "zamówienie", "twoje zamówienie"],
      ["gotowe do odbioru"],
      ["w", "w ciągu", "za", "już", "dziś", "dzisiaj", "jutro"],
    ),
  ],
  trackingLabels: [
    "numer przesyłki",
    "numer śledzenia",
    "numer listu przewozowego",
  ],
};
