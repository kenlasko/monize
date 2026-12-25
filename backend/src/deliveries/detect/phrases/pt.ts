import { type LanguagePhrases, wordings } from "./language-phrases";

const COLLECTED_BY_YOU = [
  "você retirou seu pedido",
  "você retirou o seu pedido",
  "levantaste a tua encomenda",
];

const HEADING = [
  "pronto para retirada",
  "pronto para levantamento",
  "pronta para levantamento",
];

const WAITING = ["objeto (#) aguardando retirada"];

/** A store only after a noun: a new collection arrives there too. */
const AT_COUNTER = [
  ...wordings(
    ["chegou ao", "foi entregue no", "foi entregue num", "foi entregue em um"],
    [
      "ponto de retirada",
      "ponto de recolha",
      "ponto de levantamento",
      "armário inteligente",
      "cacifo",
      "locker",
    ],
  ),
  ...wordings(
    ["chegou à", "foi entregue na", "foi entregue numa", "foi entregue em uma"],
    ["agência dos correios", "estação dos correios"],
  ),
  "foi entregue nos correios",
  ...wordings(
    ["pedido (#)", "encomenda (#)", "pacote (#)"],
    ["chegou à loja", "chegou na loja", "foi entregue na loja"],
  ),
  "aguardando retirada na loja",
  "aguardando retirada na agência",
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "tentativa de entrega",
  "não foi possível entregar",
  "não entregue",
  "não foi entregue",
];

/** Portuguese, European and Brazilian. */
export const PT: LanguagePhrases = {
  code: "pt",
  matching: "word",
  phrases: {
    order_received: [
      "obrigado pelo seu pedido",
      "obrigado pela sua compra",
      "obrigado pela compra",
      "confirmação de pedido",
      "confirmação do pedido",
      "pedido recebido",
      "recebemos seu pedido",
      "recebemos o seu pedido",
      "pedido confirmado",
    ],
    ready_to_ship: [
      "em preparação",
      "em separação",
      "pronto para envio",
      "pronto para ser enviado",
      "preparando seu pedido",
      "etiqueta criada",
      "será enviado",
      "pronto para coleta pela transportadora",
      "aguardando coleta pela transportadora",
      "aguardando coleta da transportadora",
      "aguardando retirada pela transportadora",
    ],
    picked_up: [
      "coletado pela transportadora",
      "foi coletado",
      "entregue à transportadora",
      "foi entregue à transportadora",
      "objeto postado",
      "foi coletada",
      ...wordings(["pedido (#)"], ["foi retirado", "foi levantado"]),
      ...wordings(
        ["encomenda (#)"],
        ["foi retirada", "foi levantada", "foi recolhida"],
      ),
    ],
    in_transit: [
      "foi enviado",
      "foi enviada",
      "pedido enviado",
      "está a caminho",
      "a caminho",
      "em trânsito",
      "foi despachado",
      ...FAILED,
    ],
    out_for_delivery: [
      "saiu para entrega",
      "em rota de entrega",
      "em distribuição",
      "chega hoje",
      "será entregue hoje",
      "estará em rota de entrega hoje",
    ],
    delivered: [
      "foi entregue",
      "pedido entregue",
      "objeto entregue",
      "encomenda entregue",
      "pedido chegou",
      "encomenda chegou",
    ],
    ready_for_pickup: [
      ...wordings(
        ["está"],
        [
          "pronto para retirada",
          "pronto para ser retirado",
          "pronto para retirar",
          "pronta para retirada",
          "pronta para ser retirada",
          "pronta para levantamento",
          "pronta para ser levantada",
          "pronta para levantar",
          "pronta a levantar",
          "pronta para recolha",
        ],
      ),
      ...wordings(
        ["pedido (#) está pronto para"],
        ["levantamento", "ser levantado", "levantar", "recolha"],
      ),
      ...wordings(
        ["pedido (#) está", "encomenda (#) está", "encomenda (#) encontra-se"],
        [
          "disponível para retirada",
          "disponível para levantamento",
          "disponível para recolha",
        ],
      ),
      ...WAITING,
      "já pode ser retirado",
      "já pode ser retirada",
      "já pode ser levantado",
      "já pode ser levantada",
      ...wordings(
        ["já pode retirar"],
        ["seu pedido", "o seu pedido", "sua encomenda", "a sua encomenda"],
      ),
      "já pode levantar o seu pedido",
      "já pode levantar a sua encomenda",
      "já podes levantar a tua encomenda",
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["obrigado por"],
        [
          "retirar seu pedido",
          "retirar o seu pedido",
          "levantar o seu pedido",
          "levantar a sua encomenda",
          "recolher a sua encomenda",
        ],
      ),
      ...COLLECTED_BY_YOU,
      ...wordings(
        ["foi retirado", "foi levantado", "foi retirada", "foi levantada"],
        ["pelo destinatário", "pelo cliente"],
      ),
    ],
  },
  subjectStart: {
    in_transit: ["enviado", "enviada"],
    delivered: ["entregue"],
    ready_for_pickup: [
      ...HEADING,
      ...wordings(
        ["pedido (#)", "seu pedido (#)", "o seu pedido (#)"],
        ["pronto para retirada", "pronto para levantamento"],
      ),
      ...wordings(
        ["encomenda (#)", "sua encomenda (#)", "a sua encomenda (#)"],
        ["pronta para retirada", "pronta para levantamento"],
      ),
    ],
  },
  conditional: [
    ...wordings(["não"], ["foi enviado", "foi enviada", "foi despachado"]),
    ...wordings(["não está"], ["", "ainda"], ["a caminho", "em trânsito"]),
  ],
  context: {
    openers: [
      "quando",
      "assim que",
      "logo que",
      "uma vez que",
      "depois que",
      "antes que",
      "até que",
      "caso",
      "no momento em que",
      // Never a bare "receberá": "receberá o pedido em breve, já está a caminho".
      ...wordings(
        ["receberá", "receberás"],
        ["", "em breve", "também", "depois"],
        [
          "um",
          "uma",
          "outro",
          "outra",
          "o nosso",
          "nosso",
          "aviso",
          "o aviso",
          "confirmação",
          "a confirmação",
          "notificação",
          "a notificação",
          "e-mail",
          "o e-mail",
        ],
      ),
      "aguarde",
      // Never a bare "se", which is also a pronoun: "encontra-se na loja".
      ...wordings(
        ["se"],
        ["o", "a", "seu", "sua", "já", "você", "levantaste", "foi", "não"],
      ),
    ],
    negations: [
      "não",
      "nunca",
      "será",
      "serão",
      "estará",
      "estarão",
      "deve estar",
      "deverá estar",
      "vai ser",
      "para ser",
    ],
    failed: FAILED,
    conjunctions: ["e", "mas"],
    order: [
      "pedido",
      "encomenda",
      "pacote",
      "compra",
      "objeto",
      "artigo",
      "ele",
      "ela",
    ],
    waits: [
      ...wordings(
        ["em", "em até", "em apenas", "em menos de", "dentro de"],
        [
          "# horas",
          "# hora",
          "# h",
          "#h",
          "# minutos",
          "# min",
          "uma hora",
          "algumas horas",
        ],
      ),
      "numa hora",
      "em # dias",
      "a partir de amanhã",
      "a partir de #",
    ],
    days: ["hoje", "ainda hoje", "amanhã"],
    places: ["na loja"],
    waiting: WAITING,
    atCounter: AT_COUNTER,
    carrier: {
      by: [
        "por",
        "por um",
        ...wordings(["pelo", "pela"], ["", "nosso", "nossa"]),
        "pelos",
      ],
      who: [
        "transportadora",
        "transportador",
        "entregador",
        "estafeta",
        "motorista",
        "mensageiro",
      ],
    },
  },
  trackingLabels: [
    "código de rastreio",
    "código de rastreamento",
    "número de rastreio",
    "número de rastreamento",
  ],
};
