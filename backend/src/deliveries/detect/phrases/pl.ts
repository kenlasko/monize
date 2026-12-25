import { type LanguagePhrases, wordings } from "./language-phrases";

const READY = ["gotowe do odbioru", "gotowa do odbioru"];

const WAITING = wordings(
  ["przesyłka (#)", "paczka (#)", "zamówienie (#)"],
  ["czeka na odbiór"],
);

const PICKUP_POINT = [
  "do paczkomatu",
  "do automatu paczkowego",
  "do punktu odbioru",
  "do placówki pocztowej",
  "na pocztę",
];

/** A store only after a noun: a new collection arrives there too. */
const AT_COUNTER = [
  ...wordings(
    ["czeka na odbiór w"],
    ["paczkomacie", "automacie", "placówce", "sklepie"],
  ),
  ...wordings(["przesyłka (#)", "paczka (#)"], ["czeka na ciebie w"]),
  ...wordings(
    ["została dostarczona", "została doręczona", "zostało dostarczone"],
    PICKUP_POINT,
  ),
  ...wordings(["przesyłka (#)", "paczka (#)"], ["dotarła"], PICKUP_POINT),
  ...wordings(
    ["przesyłka (#)", "paczka (#)"],
    ["została dostarczona do sklepu", "dotarła do sklepu"],
  ),
  ...wordings(
    ["zamówienie (#)"],
    ["zostało dostarczone do", "dotarło do"],
    ["sklepu", "salonu"],
  ),
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "próba doręczenia",
  "nieudana próba doręczenia",
  "nie można doręczyć",
  "nie została doręczona",
  "nie zostało doręczone",
  "nie została dostarczona",
  "nie zostało dostarczone",
  "nie doręczono",
  "awizo",
];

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
      ...wordings(["przesyłka (#)", "paczka (#)"], ["została odebrana"]),
      "zamówienie (#) zostało odebrane",
    ],
    in_transit: [
      "zostało wysłane",
      "została wysłana",
      "zamówienie wysłane",
      "przesyłka wysłana",
      "jest w drodze",
      "w drodze",
      "w transporcie",
      ...FAILED,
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
      ...wordings(["jest", "jest już"], READY),
      "są gotowe do odbioru",
      ...wordings(["przesyłka (#)", "paczka (#)"], ["gotowa do odbioru"]),
      ...WAITING,
      ...AT_COUNTER,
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
      ...wordings(["", "twoje"], ["zamówienie (#) gotowe do odbioru"]),
      ...READY,
    ],
  },
  conditional: [
    "nie zostało wysłane",
    "nie została wysłana",
    ...wordings(["nie jest"], ["", "jeszcze"], ["w drodze", "w transporcie"]),
  ],
  context: {
    // "jak" also for "jak tylko" and "po tym, jak".
    openers: [
      "gdy",
      "kiedy",
      "jak",
      "jeśli",
      "jeżeli",
      "zanim",
      "aż",
      "czy",
      "w momencie",
      "dopóki",
      // Never a bare "otrzymasz": "otrzymasz paczkę jutro, jest już w drodze".
      ...wordings(
        ["otrzymasz"],
        [
          "e-mail",
          "e-maila",
          "maila",
          "wiadomość",
          "sms",
          "powiadomienie",
          "informację",
          "potwierdzenie",
          "od nas",
          "kolejną wiadomość",
        ],
      ),
      "poczekaj",
      "zaczekaj",
      "czekaj",
    ],
    negations: ["nie", "zostanie", "zostaną", "będzie", "będą"],
    failed: FAILED,
    conjunctions: ["i", "oraz", "a", "ale"],
    order: ["zamówienie", "przesyłka", "paczka", "produkt"],
    waits: [
      ...wordings(
        ["w", "już w", "w zaledwie", "w ciągu", "za", "już za"],
        [
          "# godziny",
          "# godzin",
          "# h",
          "#h",
          "# minut",
          "# min",
          "godzinę",
          "godziny",
          "kilka godzin",
          "kilku godzin",
        ],
      ),
      "w # dni",
      "za # dni",
      "od jutra",
    ],
    days: ["dziś", "dzisiaj", "już dziś", "już dzisiaj", "jutro", "już jutro"],
    places: ["w sklepie", "w salonie"],
    waiting: WAITING,
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["przez", "dla"], ["", "naszego"]),
      who: [
        "kuriera",
        "kurierów",
        "firmę kurierską",
        "przewoźnika",
        "dostawcę",
        "listonosza",
        "pocztę polską",
      ],
    },
  },
  trackingLabels: [
    "numer przesyłki",
    "numer śledzenia",
    "numer listu przewozowego",
  ],
};
