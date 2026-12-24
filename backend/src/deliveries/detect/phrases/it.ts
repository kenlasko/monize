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
      ...wordings(
        ["", "è"],
        [
          "pronto per il ritiro da parte del corriere",
          "pronto per essere ritirato dal corriere",
        ],
      ),
      "in attesa di ritiro da parte del corriere",
    ],
    picked_up: [
      "ritirato dal corriere",
      "affidato al corriere",
      "consegnato al corriere",
      "è stato consegnato al corriere",
      "preso in carico dal corriere",
      "presa in carico dal corriere",
      "ordine è stato ritirato",
      "pacco è stato ritirato",
      "spedizione è stata ritirata",
    ],
    in_transit: [
      "è stato spedito",
      "è stata spedita",
      "ordine spedito",
      "è in viaggio",
      "in transito",
      "in arrivo",
      "tentativo di consegna",
      "mancata consegna",
      "non è stato possibile consegnare",
      "non consegnato",
    ],
    out_for_delivery: [
      "in consegna",
      "in consegna oggi",
      "arriva oggi",
      "sarà consegnato oggi",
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
      "ordine è disponibile per il ritiro",
      "pacco è disponibile per il ritiro",
      "in giacenza presso l'ufficio postale",
      "è arrivato al punto di ritiro",
      "è arrivato nel punto di ritiro",
      "è stato consegnato al punto di ritiro",
      "è stato consegnato presso il punto di ritiro",
      "ordine è arrivato in negozio",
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
    ready_for_pickup: READY,
  },
  conditional: [
    ...wordings(
      ["quando", "appena", "una volta che"],
      ["il tuo ordine è", "il suo ordine è", "l'ordine è", "il tuo pacco è"],
      READY,
    ),
    ...wordings(READY, [
      "in",
      "entro",
      "oggi",
      "già oggi",
      "domani",
      "da domani",
    ]),
    ...wordings(
      ["se", "quando", "dopo che", "una volta che"],
      COLLECTED_BY_YOU,
    ),
    "hai ritirato il tuo ordine?",
    "hai ritirato il tuo pacco?",
  ],
  trackingLabels: [
    "numero di tracking",
    "numero di tracciamento",
    "codice di tracciamento",
    "numero di spedizione",
  ],
};
