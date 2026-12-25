import { type LanguagePhrases, wordings } from "./language-phrases";

const READY = [
  "pronto per il ritiro",
  "pronto per essere ritirato",
  "pronto al ritiro",
];

const COLLECTED_BY_YOU = [
  "hai ritirato il tuo ordine",
  "hai ritirato il tuo pacco",
];

const ORDER = ["ordine (#)", "pacco (#)"];

/** A store only after a noun: a new collection arrives there too. */
const AT_COUNTER = [
  ...wordings(
    ["è arrivato", "è stato consegnato"],
    [
      "al punto di ritiro",
      "nel punto di ritiro",
      "presso il punto di ritiro",
      "in un locker",
      "a un locker",
      "nel locker",
      "al locker",
      "all'ufficio postale",
      "presso l'ufficio postale",
    ],
  ),
  ...wordings(
    ORDER,
    ["è arrivato", "è stato consegnato"],
    ["in negozio", "al negozio", "nel tuo negozio"],
  ),
  "in giacenza presso l'ufficio postale",
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "tentativo di consegna",
  "mancata consegna",
  "non è stato possibile consegnare",
  "non consegnato",
  "non è stato consegnato",
  "non è stata consegnata",
  "non è arrivato",
];

/** Italian. */
export const IT: LanguagePhrases = {
  code: "it",
  matching: "word",
  phrases: {
    order_received: [
      "grazie per il tuo ordine",
      "grazie per il suo ordine",
      "grazie per l'ordine",
      "conferma d'ordine",
      "conferma dell'ordine",
      "ordine ricevuto",
      "ordine confermato",
      "abbiamo ricevuto il tuo ordine",
    ],
    ready_to_ship: [
      "in preparazione",
      "pronto per la spedizione",
      "pronto per essere spedito",
      "etichetta creata",
      "sarà spedito",
      "in attesa di ritiro da parte del corriere",
    ],
    picked_up: [
      "ritirato dal corriere",
      "affidato al corriere",
      "consegnato al corriere",
      "è stato consegnato al corriere",
      "preso in carico dal corriere",
      "presa in carico dal corriere",
      ...wordings(ORDER, ["è stato ritirato"]),
      "spedizione (#) è stata ritirata",
    ],
    in_transit: [
      "è stato spedito",
      "è stata spedita",
      "ordine spedito",
      "è in viaggio",
      "in transito",
      "in arrivo",
      ...FAILED,
    ],
    out_for_delivery: [
      "in consegna",
      "in consegna oggi",
      "arriva oggi",
      "sarà consegnato oggi",
      "sarà in consegna oggi",
      "dovrebbe essere in consegna oggi",
    ],
    delivered: [
      "è stato consegnato",
      "è stata consegnata",
      "ordine consegnato",
      "è arrivato",
      "consegna effettuata",
      "consegna avvenuta",
    ],
    ready_for_pickup: [
      ...wordings(["è", "è ora"], READY),
      ...wordings(
        ["è", "è ora"],
        ["pronta per il ritiro", "pronta per essere ritirata"],
      ),
      "sono pronti per il ritiro",
      "sono pronti per essere ritirati",
      ...wordings(ORDER, ["è", "è ora"], ["disponibile per il ritiro"]),
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["grazie per aver ritirato"],
        ["il tuo ordine", "il suo ordine", "l'ordine", "il tuo pacco"],
      ),
      ...COLLECTED_BY_YOU,
      "è stato ritirato dal destinatario",
      "è stato ritirato dal cliente",
    ],
  },
  subjectStart: {
    in_transit: ["spedito", "spedita"],
    delivered: ["consegnato", "consegnata"],
    ready_for_pickup: wordings(
      ["", ...ORDER, "il tuo ordine (#)", "il tuo pacco (#)"],
      READY,
    ),
  },
  conditional: [
    ...wordings(
      ["non"],
      ["è stato spedito", "è stata spedita", "è in viaggio"],
    ),
    ...wordings(["non è"], ["", "ancora"], ["in transito", "in arrivo"]),
  ],
  context: {
    openers: [
      "quando",
      "non appena",
      // Not a bare "appena", which is "just" as well: "è appena arrivato".
      ...wordings(["appena"], ["il", "la", "l", "i", "le", "è", "sono", "hai"]),
      "una volta",
      "se",
      "dopo che",
      "prima che",
      "finché",
      "nel momento in cui",
      "nel caso in cui",
      "qualora",
      // Never a bare "riceverai": "riceverai il pacco domani, è già in viaggio".
      ...wordings(
        ["riceverai", "riceverà"],
        ["", "presto", "anche", "poi"],
        [
          "un",
          "una",
          "un'altra",
          "la nostra",
          "notifica",
          "la notifica",
          "conferma",
          "la conferma",
          "l'avviso",
          "l'email",
          "l'e-mail",
          "la mail",
        ],
      ),
      "attendi",
      "attenda",
    ],
    negations: [
      "non",
      "non è ancora",
      "non sono ancora",
      "sarà",
      "saranno",
      "verrà",
      "verranno",
      "dovrebbe essere",
      "per essere",
    ],
    failed: FAILED,
    conjunctions: ["e", "ed", "ma"],
    order: ["ordine", "pacco", "spedizione", "acquisto", "articolo"],
    waits: [
      ...wordings(
        [
          "in",
          "in sole",
          "in soli",
          "in appena",
          "in meno di",
          "entro",
          "tra",
          "fra",
        ],
        [
          "# ore",
          "# ora",
          "# h",
          "#h",
          "# minuti",
          "# min",
          "un'ora",
          "poche ore",
          "pochi minuti",
        ],
      ),
      "in # giorni",
      "da domani",
      "a partire da domani",
    ],
    days: ["oggi", "già oggi", "entro oggi", "domani", "entro domani"],
    places: ["in negozio"],
    atCounter: AT_COUNTER,
    carrier: {
      by: [
        "da",
        "dal",
        "dalla",
        "da un",
        "dal nostro",
        ...wordings(
          ["da parte"],
          ["di", "del", "della", "di un", "del nostro"],
        ),
      ],
      who: [
        "corriere",
        "trasportatore",
        "vettore",
        "fattorino",
        "autista",
        "spedizioniere",
      ],
    },
  },
  trackingLabels: [
    "numero di tracking",
    "numero di tracciamento",
    "codice di tracciamento",
    "numero di spedizione",
  ],
};
