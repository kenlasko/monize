import { type LanguagePhrases, wordings } from "./language-phrases";

const READY = ["abholbereit", "zur abholung bereit", "bereit zur abholung"];

const ORDER = ["bestellung (#)", "paket (#)", "sendung (#)"];

const WAITING = wordings(
  ORDER,
  ["wartet auf"],
  ["abholung", "ihre abholung", "deine abholung"],
);

/** "Ist eingetroffen" after a noun only: said of a new collection too. */
const AT_COUNTER = [
  ...wordings(
    ["wurde"],
    [
      ...wordings(["an", "in"], ["eine", "die"], ["packstation"]),
      ...wordings(
        ["an", "in"],
        ["eine", "die", "ihre", "deine"],
        ["filiale", "postfiliale"],
      ),
      "an einen paketshop",
      "an den paketshop",
    ],
    ["geliefert", "zugestellt"],
  ),
  ...wordings(
    ORDER,
    ["ist"],
    [
      "in der packstation",
      ...wordings(
        ["in der", "in ihrer", "in deiner"],
        ["filiale", "postfiliale"],
      ),
      "im paketshop",
      "im markt",
    ],
    ["eingetroffen", "angekommen"],
  ),
  "ist am abholort eingetroffen",
  "ist am abholort angekommen",
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "zustellversuch",
  "konnte nicht zugestellt werden",
  "nicht zugestellt",
  "nicht erfolgreich zugestellt",
  "nicht angetroffen",
];

/** German. */
export const DE: LanguagePhrases = {
  code: "de",
  matching: "word",
  phrases: {
    order_received: [
      "vielen dank für ihre bestellung",
      "danke für ihre bestellung",
      "danke für deine bestellung",
      "bestellbestätigung",
      "auftragsbestätigung",
      "bestellung eingegangen",
      "bestellung erhalten",
      "ihre bestellung ist eingegangen",
      "wir haben ihre bestellung erhalten",
      "bestellung bestätigt",
    ],
    ready_to_ship: [
      "wird vorbereitet",
      "wird für den versand vorbereitet",
      "versandbereit",
      "bereit für den versand",
      "wird verpackt",
      "versandetikett erstellt",
      "elektronisch angekündigt",
      "wird versendet",
      "wird verschickt",
    ],
    picked_up: [
      "wurde abgeholt",
      "vom paketdienst abgeholt",
      "an den versanddienstleister übergeben",
      "dem versanddienstleister übergeben",
      "an den paketdienst übergeben",
      "an den spediteur übergeben",
      "wurden abgeholt",
      "wurde erfolgreich abgeholt",
    ],
    in_transit: [
      "wurde versandt",
      "wurde verschickt",
      "wurde versendet",
      "ist unterwegs",
      "ist auf dem weg",
      "unterwegs zu ihnen",
      "versandbestätigung",
      "hat unser lager verlassen",
      ...FAILED,
    ],
    out_for_delivery: [
      "in zustellung",
      "ist in zustellung",
      "wird heute zugestellt",
      "wird heute geliefert",
      "kommt heute",
      "in das zustellfahrzeug geladen",
      "wird in das zustellfahrzeug geladen",
      "wird jetzt in das zustellfahrzeug geladen",
    ],
    delivered: [
      "wurde zugestellt",
      "ist zugestellt",
      "wurde heute zugestellt",
      "erfolgreich zugestellt",
      "wurde geliefert",
      "ist angekommen",
      "zustellung erfolgreich",
    ],
    ready_for_pickup: [
      ...wordings(["ist", "sind"], ["", "jetzt", "nun", "ab sofort"], READY),
      ...wordings(
        ["liegt", "liegen", "steht", "stehen"],
        ["", "jetzt", "nun", "ab sofort", "für sie", "für dich"],
        ["zur abholung bereit", "abholbereit"],
      ),
      ...wordings(
        ["liegt in der", "liegt in ihrer", "liegt in deiner"],
        ["filiale", "postfiliale", "packstation"],
        ["zur abholung bereit"],
      ),
      ...WAITING,
      "kann jetzt abgeholt werden",
      "kann ab sofort abgeholt werden",
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["danke für", "vielen dank für"],
        [
          "ihre abholung",
          "deine abholung",
          "die abholung ihrer bestellung",
          "die abholung deiner bestellung",
        ],
      ),
      "sie haben ihre bestellung abgeholt",
      "sie haben ihr paket abgeholt",
      "du hast deine bestellung abgeholt",
      "du hast dein paket abgeholt",
      "wurde vom empfänger abgeholt",
      "der empfänger hat die sendung abgeholt",
      "der empfänger hat die sendung in der filiale abgeholt",
    ],
  },
  subjectStart: {
    in_transit: ["versandt", "verschickt"],
    delivered: ["zugestellt", "geliefert"],
    ready_for_pickup: wordings(
      ["", ...ORDER, "ihre bestellung (#)", "deine bestellung (#)"],
      READY,
    ),
  },
  conditional: [
    "nicht unterwegs zu ihnen",
    ...wordings(["in der", "mit der", "keine"], ["versandbestätigung"]),
  ],
  context: {
    openers: [
      "sobald",
      "wenn",
      "falls",
      "nachdem",
      "bevor",
      "sofern",
      "ob",
      ...wordings(
        ["sollte", "sollten"],
        ["ihr", "ihre", "dein", "deine", "das", "die", "sie", "wir"],
      ),
      // Never a bare "sie erhalten", said of the order too.
      ...wordings(
        [
          "sie erhalten",
          "erhalten sie",
          "du erhältst",
          "erhältst du",
          "sie bekommen",
          "bekommen sie",
          "du bekommst",
          "bekommst du",
        ],
        [
          "",
          "dann",
          "noch",
          "in kürze",
          "anschließend",
          "von uns",
          "von uns noch",
          "noch von uns",
          "per e-mail",
        ],
        ["eine"],
      ),
      ...wordings(
        ["wir senden", "wir schicken", "senden wir", "schicken wir"],
        ["", "ihnen", "dir", "euch"],
        ["", "dann", "noch", "in kürze", "anschließend"],
        ["eine"],
      ),
      "warten sie",
      "warte bitte",
      "warte auf",
    ],
    negations: ["nicht", "wird", "werden"],
    failed: FAILED,
    conjunctions: ["und", "aber", "sondern", "doch"],
    order: ["bestellung", "paket", "sendung", "lieferung", "artikel", "es"],
    after: ["folgt"],
    message: ["e-mail", "mail", "nachricht"],
    waits: [
      ...wordings(
        [
          "in",
          "in nur",
          "in weniger als",
          "innerhalb",
          "innerhalb von",
          "binnen",
        ],
        [
          "# stunden",
          "# stunde",
          "# std",
          "# h",
          "#h",
          "# minuten",
          "# min",
          "einer stunde",
          "wenigen stunden",
          "wenigen minuten",
        ],
      ),
      "in kürze",
      "in # tagen",
      "ab #",
      "ab morgen",
    ],
    days: ["heute", "schon heute", "noch heute", "morgen", "schon morgen"],
    places: ["im markt", "in der filiale"],
    waiting: WAITING,
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["für", "durch"], ["", "den", "die", "unseren", "einen"]),
      who: [
        "paketdienst",
        "versanddienstleister",
        "kurier",
        "kurierdienst",
        "lieferdienst",
        "fahrer",
        "zusteller",
        "spediteur",
        "spedition",
      ],
    },
  },
  trackingLabels: [
    "sendungsnummer lautet",
    "sendungsnummer",
    "trackingnummer",
    "sendungsverfolgungsnummer",
    "paketnummer",
  ],
};
