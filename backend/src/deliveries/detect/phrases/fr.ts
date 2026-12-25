import { type LanguagePhrases, wordings } from "./language-phrases";

const READY_F = [
  "prête à être retirée",
  "prête à être récupérée",
  "prête à être ramassée",
  "prête pour le retrait",
  "prête pour le ramassage",
  "prête pour ramassage",
  "prête pour la cueillette",
];

const READY_M = [
  "prêt à être retiré",
  "prêt à être récupéré",
  "prêt à être ramassé",
  "prêt pour le retrait",
  "prêt pour le ramassage",
  "prêt pour ramassage",
  "prêt pour la cueillette",
];

const COLLECTED_BY_YOU = wordings(
  ["vous avez"],
  ["retiré", "récupéré", "ramassé"],
  ["votre commande", "votre colis"],
);

const PICKUP_POINT = [
  "en point relais",
  "au point relais",
  "dans votre point relais",
  "en point de retrait",
  "au point de retrait",
  "dans votre point de retrait",
  "au point de ramassage",
];

const POST_OFFICE = [
  "en bureau de poste",
  "au bureau de poste",
  "dans votre bureau de poste",
];

const STORE = ["en magasin", "au magasin", "dans votre magasin"];

/** A post office or a store only after a noun where the verb is said of goods too. */
const AT_COUNTER = [
  ...wordings(["est disponible"], PICKUP_POINT),
  ...wordings(
    ["est arrivé", "est arrivée", "a été livré", "a été livrée"],
    [
      ...PICKUP_POINT,
      ...POST_OFFICE,
      "en consigne",
      "dans une consigne",
      "dans un casier",
      "dans un locker",
    ],
  ),
  ...wordings(["colis (#) est disponible"], POST_OFFICE),
  ...wordings(["colis (#)"], ["est arrivé", "a été livré"], STORE),
  ...wordings(
    ["commande (#)"],
    ["est disponible", "est arrivée", "a été livrée"],
    STORE,
  ),
  ...wordings(
    ["votre colis (#) vous attend"],
    ["en point relais", "dans votre point relais", ...POST_OFFICE],
  ),
  ...wordings(["votre commande (#) vous attend"], STORE),
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "tentative de livraison",
  "n'a pas pu être livré",
  "n'a pas pu être livrée",
  "non livré",
  "non livrée",
  "avis de passage",
];

/** French. */
export const FR: LanguagePhrases = {
  code: "fr",
  matching: "word",
  phrases: {
    order_received: [
      "merci pour votre commande",
      "merci pour ta commande",
      "merci de votre commande",
      "confirmation de commande",
      "confirmation de votre commande",
      "commande confirmée",
      "nous avons bien reçu votre commande",
      "commande reçue",
      "commande enregistrée",
    ],
    ready_to_ship: [
      "en cours de préparation",
      "en préparation",
      "prête à être expédiée",
      "prêt à être expédié",
      "étiquette créée",
      "sera expédiée",
      "sera expédié",
      "en attente de ramassage par le transporteur",
      "en attente de prise en charge par le transporteur",
    ],
    picked_up: [
      "pris en charge par le transporteur",
      "est pris en charge",
      "remis au transporteur",
      "a été remis au transporteur",
      "confié au transporteur",
      "a été ramassée",
      "a été ramassé",
      ...wordings(["commande (#)"], ["a été retirée", "a été récupérée"]),
      ...wordings(["colis (#)"], ["a été retiré", "a été récupéré"]),
    ],
    in_transit: [
      "a été expédiée",
      "a été expédié",
      "commande expédiée",
      "colis expédié",
      "est en route",
      "en cours d'acheminement",
      "en transit",
      "en chemin",
      ...FAILED,
    ],
    out_for_delivery: [
      "en cours de livraison",
      "en livraison",
      "sera livré aujourd'hui",
      "sera livrée aujourd'hui",
      "sera en livraison aujourd'hui",
      "sera en cours de livraison aujourd'hui",
      "livraison aujourd'hui",
      "arrive aujourd'hui",
    ],
    delivered: [
      "a été livré",
      "a été livrée",
      "est livré",
      "est livrée",
      "colis livré",
      "commande livrée",
      "est arrivé",
      "est arrivée",
      "a été distribué",
    ],
    ready_for_pickup: [
      ...wordings(["est", "est maintenant"], [...READY_F, ...READY_M]),
      "sont prêts à être retirés",
      "sont prêts à être récupérés",
      "sont prêts pour le ramassage",
      "colis (#) est disponible pour le ramassage",
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["merci d'avoir"],
        ["retiré", "récupéré", "ramassé"],
        ["votre commande", "votre colis"],
      ),
      ...COLLECTED_BY_YOU,
      "a été retiré par le destinataire",
      "a été récupéré par le destinataire",
      "a été ramassé par le destinataire",
    ],
  },
  subjectStart: {
    in_transit: ["expédié", "expédiée"],
    delivered: ["livré", "livrée"],
    ready_for_pickup: [
      ...wordings(["", "commande (#)", "votre commande (#)"], READY_F),
      ...wordings(["", "colis (#)", "votre colis (#)"], READY_M),
    ],
  },
  conditional: [
    ...wordings(
      ["livraison est", "retrait est"],
      [
        "disponible en point relais",
        "disponible au point relais",
        "disponible en point de retrait",
      ],
    ),
    ...wordings(
      ["pas"],
      ["", "encore"],
      ["en transit", "en chemin", "en cours d'acheminement"],
    ),
  ],
  context: {
    openers: [
      // "que" elides: "dès qu'elle est prête".
      ...wordings(
        ["dès", "aussitôt", "après", "avant", "jusqu'à ce"],
        ["que", "qu"],
      ),
      "lorsque",
      "lorsqu",
      "quand",
      "une fois",
      "si",
      // Never a bare "s'il": "s'il vous plaît" is "please".
      ...wordings(["s'il", "s'ils"], ["est", "a", "n'est", "n'a", "sont"]),
      "dès votre",
      "au moment où",
      "au cas où",
      "tant que",
      // Never a bare "vous recevrez", said of the order too.
      ...wordings(
        ["vous recevrez"],
        ["", "ensuite", "bientôt", "aussi", "également", "prochainement"],
        ["un", "une", "notre", "confirmation", "la confirmation", "l'avis"],
      ),
      "attendez",
    ],
    // Never a bare "être": "vient d'être mis en livraison" is a report.
    negations: [
      "pas",
      "jamais",
      "sera",
      "seront",
      ...wordings(
        [
          "à",
          "pour",
          "va",
          "vont",
          "doit",
          "doivent",
          "devra",
          "devront",
          "devrait",
          "devraient",
          "peut",
          "peuvent",
          "pourra",
          "pourront",
          "pourrait",
          "pourraient",
        ],
        ["être"],
      ),
    ],
    failed: FAILED,
    conjunctions: ["et", "mais"],
    order: ["commande", "colis", "achat", "article", "elle", "il"],
    waits: [
      ...wordings(
        [
          "en",
          "en seulement",
          "en moins de",
          "dans",
          "dans les",
          "sous",
          "d'ici",
        ],
        [
          "# heures",
          "# heure",
          "# h",
          "#h",
          "# minutes",
          "# min",
          "une heure",
          "l'heure",
          "quelques heures",
          "quelques minutes",
        ],
      ),
      "en # jours",
      "dans # jours",
      "dès demain",
      "à partir de demain",
    ],
    days: ["aujourd'hui", "dès aujourd'hui"],
    places: ["en magasin"],
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["par"], ["", "le", "la", "un", "notre", "nos"]),
      who: [
        "transporteur",
        "transporteurs",
        "livreur",
        "coursier",
        "chauffeur",
        "facteur",
        "société de transport",
        "service de livraison",
        "service de messagerie",
      ],
    },
  },
  trackingLabels: [
    "numéro de suivi",
    "numéro de colis",
    "code de suivi",
    "n° de suivi",
  ],
};
