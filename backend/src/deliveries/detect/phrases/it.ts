import type { LanguagePhrases } from "./language-phrases";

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
    ],
    picked_up: [
      "ritirato dal corriere",
      "affidato al corriere",
      "consegnato al corriere",
      "è stato consegnato al corriere",
      "preso in carico dal corriere",
      "presa in carico dal corriere",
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
  },
  subjectStart: {
    in_transit: ["spedito", "spedita"],
    delivered: ["consegnato", "consegnata"],
  },
  trackingLabels: [
    "numero di tracking",
    "numero di tracciamento",
    "codice di tracciamento",
    "numero di spedizione",
  ],
};
