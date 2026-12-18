import type { LanguagePhrases } from "./language-phrases";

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
    ],
    picked_up: [
      "coletado pela transportadora",
      "foi coletado",
      "entregue à transportadora",
      "foi entregue à transportadora",
      "objeto postado",
    ],
    in_transit: [
      "foi enviado",
      "foi enviada",
      "pedido enviado",
      "está a caminho",
      "a caminho",
      "em trânsito",
      "foi despachado",
      "tentativa de entrega",
      "não foi possível entregar",
      "não entregue",
    ],
    out_for_delivery: [
      "saiu para entrega",
      "em rota de entrega",
      "em distribuição",
      "chega hoje",
      "será entregue hoje",
    ],
    delivered: [
      "foi entregue",
      "pedido entregue",
      "objeto entregue",
      "encomenda entregue",
      "pedido chegou",
      "encomenda chegou",
    ],
  },
  subjectStart: {
    in_transit: ["enviado", "enviada"],
    delivered: ["entregue"],
  },
  trackingLabels: [
    "código de rastreio",
    "código de rastreamento",
    "número de rastreio",
    "número de rastreamento",
  ],
};
