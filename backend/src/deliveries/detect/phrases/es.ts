import { type LanguagePhrases, wordings } from "./language-phrases";

const COLLECTED_BY_YOU = wordings(
  ["has recogido", "recogiste", "has retirado", "retiraste"],
  ["tu pedido", "tu paquete", "tu compra"],
);

const ORDER = ["pedido (#)", "paquete (#)"];

const HEADING = ["listo para recoger", "lista para recoger"];

/** A store only after a noun: a new collection arrives there too. */
const AT_COUNTER = [
  ...wordings(
    [
      ...wordings(["ha llegado", "llegó"], ["al", "a tu", "a su", "a un"]),
      ...wordings(
        ["ha sido entregado", "fue entregado"],
        ["en el", "en tu", "en su", "en un"],
      ),
    ],
    ["punto de recogida", "punto de retiro", "casillero", "locker"],
  ),
  ...wordings(
    [
      ...wordings(["ha llegado", "llegó"], ["a la", "a tu", "a una"]),
      ...wordings(
        ["ha sido entregado", "fue entregado"],
        ["en la", "en tu", "en una"],
      ),
    ],
    ["oficina de correos", "taquilla"],
  ),
  ...wordings(
    [...ORDER, "compra (#)"],
    ["ha llegado a", "llegó a", "ha sido entregado en", "fue entregado en"],
    ["la tienda", "tu tienda", "su tienda"],
  ),
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "intento de entrega",
  "no pudo ser entregado",
  "no se pudo entregar",
  "no entregado",
  ...wordings(
    ["no"],
    [
      "ha sido entregado",
      "ha sido entregada",
      "fue entregado",
      "fue entregada",
      "ha llegado",
    ],
  ),
];

/** Spanish. */
export const ES: LanguagePhrases = {
  code: "es",
  matching: "word",
  phrases: {
    order_received: [
      "gracias por tu pedido",
      "gracias por su pedido",
      "gracias por tu compra",
      "gracias por su compra",
      "confirmación de pedido",
      "confirmación del pedido",
      "hemos recibido tu pedido",
      "hemos recibido su pedido",
      "pedido recibido",
      "pedido confirmado",
    ],
    ready_to_ship: [
      "estamos preparando tu pedido",
      "preparando tu pedido",
      "preparando su pedido",
      "en preparación",
      "listo para enviar",
      "listo para envío",
      "etiqueta creada",
      "será enviado",
      "pendiente de recogida por el transportista",
      "a la espera de ser recogido por el transportista",
    ],
    picked_up: [
      "recogido por el transportista",
      "entregado al transportista",
      "ha sido entregado al transportista",
      "entregado a la empresa de transporte",
      "ha sido recogido",
      "admitido",
      "ha sido recogida",
      "fue recogido",
      "fue recogida",
      ...wordings(ORDER, ["ha sido retirado", "fue retirado"]),
    ],
    in_transit: [
      "ha sido enviado",
      "ha sido enviada",
      "fue enviado",
      "fue enviada",
      "pedido enviado",
      "está en camino",
      "en camino",
      "en tránsito",
      ...FAILED,
    ],
    out_for_delivery: [
      "en reparto",
      "salió a reparto",
      "en ruta de entrega",
      "llega hoy",
      "será entregado hoy",
      "se entregará hoy",
      "estará en reparto hoy",
    ],
    delivered: [
      "ha sido entregado",
      "ha sido entregada",
      "fue entregado",
      "fue entregada",
      "pedido entregado",
      "ha llegado",
    ],
    ready_for_pickup: [
      ...wordings(
        ["está"],
        [
          "listo para recoger",
          "listo para ser recogido",
          "listo para recogida",
          "listo para su recogida",
          "lista para recoger",
          "lista para ser recogida",
          "lista para su recogida",
          "listo para retirar en tienda",
          "listo para retiro en tienda",
        ],
      ),
      "están listos para recoger",
      "están listos para ser recogidos",
      ...wordings(ORDER, [
        "está listo para retirar",
        "está listo para ser retirado",
        "está listo para retiro",
        "está disponible para recoger",
        "está disponible para su recogida",
        "está disponible para retirar",
        "está disponible para retiro",
      ]),
      "compra (#) está lista para retirar",
      ...wordings(
        ["tu envío (#)", "su envío (#)"],
        ["está disponible para recoger", "está disponible para su recogida"],
      ),
      ...wordings(
        ["ya puedes", "ya podés"],
        ["recoger", "retirar"],
        ["tu pedido", "tu paquete", "tu compra"],
      ),
      ...wordings(
        ["ya puede"],
        ["recoger", "retirar"],
        ["su pedido", "su paquete", "su compra"],
      ),
      ...AT_COUNTER,
    ],
    collected: [
      ...wordings(
        ["gracias por"],
        ["recoger", "retirar"],
        ["tu pedido", "tu paquete", "tu compra", "su pedido", "su compra"],
      ),
      ...COLLECTED_BY_YOU,
      ...wordings(
        ["ha sido", "fue"],
        ["recogido", "retirado"],
        ["por el destinatario", "por el cliente"],
      ),
    ],
  },
  subjectStart: {
    in_transit: ["enviado", "enviada"],
    delivered: ["entregado", "entregada"],
    ready_for_pickup: [
      ...HEADING,
      ...wordings(
        [...ORDER, "tu pedido (#)", "su pedido (#)"],
        ["listo para recoger", "listo para recogida", "listo para retirar"],
      ),
    ],
  },
  conditional: [
    ...wordings(
      ["no"],
      ["ha sido enviado", "ha sido enviada", "fue enviado", "fue enviada"],
    ),
    ...wordings(
      ["no está"],
      ["", "aún", "todavía"],
      ["en camino", "en tránsito"],
    ),
  ],
  context: {
    openers: [
      "cuando",
      "en cuanto",
      "una vez",
      "tan pronto como",
      // Not a bare "apenas", which is "just" as well: "apenas llegó".
      ...wordings(["apenas"], ["tu", "su", "el", "está"]),
      "hasta que",
      "después de que",
      "antes de que",
      "si",
      "en el momento en que",
      "en caso de que",
      // Never a bare "recibirás": "recibirás tu pedido pronto, ya está en camino".
      ...wordings(
        ["recibirás", "recibirá"],
        ["", "pronto", "también", "luego"],
        [
          "un",
          "una",
          "otro",
          "nuestro",
          "aviso",
          "el aviso",
          "confirmación",
          "la confirmación",
          "notificación",
          "la notificación",
          "correo",
          "el correo",
        ],
      ),
      ...wordings(["espera", "espere"], ["a", "el", "nuestro"]),
    ],
    negations: [
      "no",
      "nunca",
      "será",
      "serán",
      "estará",
      "estarán",
      "debería estar",
      "va a ser",
      "para ser",
    ],
    failed: FAILED,
    conjunctions: ["y", "e", "pero"],
    order: ["pedido", "paquete", "compra", "envío", "artículo", "producto"],
    waits: [
      ...wordings(
        [
          "en",
          "en solo",
          "en sólo",
          "en tan solo",
          "en tan sólo",
          "en apenas",
          "en menos de",
          "dentro de",
        ],
        [
          "# horas",
          "# hora",
          "# h",
          "#h",
          "# minutos",
          "# min",
          "una hora",
          "unas horas",
          "minutos",
        ],
      ),
      "en # días",
      "desde mañana",
      "a partir de mañana",
      "a partir de #",
    ],
    days: ["hoy", "mañana"],
    places: ["en tienda", "en la tienda"],
    atCounter: AT_COUNTER,
    carrier: {
      by: wordings(["por"], ["", "el", "la", "un", "nuestro", "nuestra"]),
      who: [
        "transportista",
        "mensajero",
        "repartidor",
        "conductor",
        "empresa de transporte",
        "empresa de mensajería",
        "agencia de transporte",
        "servicio de mensajería",
      ],
    },
  },
  trackingLabels: [
    "número de seguimiento",
    "número de rastreo",
    "código de seguimiento",
    "localizador",
  ],
};
