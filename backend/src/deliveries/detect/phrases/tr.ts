import { type LanguagePhrases, wordings } from "./language-phrases";

/** After a noun only: a promotion says "teslim alınmaya hazır" of its goods. */
const READY = wordings(
  ["siparişiniz", "siparişin", "kargonuz", "paketiniz"],
  ["", "mağazada", "mağazadan", "şubede", "şubeden"],
  ["teslim alınmaya hazır"],
);

const COLLECTED_BY_YOU = [
  "siparişinizi teslim aldınız",
  "siparişinizi mağazadan teslim aldınız",
];

/** Turkish. The text is folded so `İ` reads as `i`. */
export const TR: LanguagePhrases = {
  code: "tr",
  matching: "word",
  phrases: {
    order_received: [
      "siparişiniz alındı",
      "siparişin alındı",
      "sipariş onayı",
      "siparişiniz onaylandı",
      "siparişiniz için teşekkürler",
      "siparişiniz için teşekkür ederiz",
    ],
    ready_to_ship: [
      "siparişiniz hazırlanıyor",
      "kargoya hazırlanıyor",
      "kargoya hazır",
      "gönderime hazır",
      "kurye tarafından teslim alınmaya hazır",
      "kargo firması tarafından teslim alınmaya hazır",
    ],
    picked_up: [
      "kargo firmasına teslim edildi",
      "kargoya teslim edildi",
      "siparişiniz teslim alındı",
      "kargonuz teslim alındı",
    ],
    in_transit: [
      "kargoya verildi",
      "siparişiniz gönderildi",
      "siparişiniz yolda",
      "kargonuz yolda",
      "yola çıktı",
      "teslim edilemedi",
      "teslimat denemesi",
    ],
    out_for_delivery: [
      "dağıtıma çıktı",
      "dağıtımda",
      "bugün teslim edilecek",
      "kurye yola çıktı",
      "kuryeye teslim edildi",
    ],
    delivered: ["teslim edildi", "teslim edilmiştir"],
    ready_for_pickup: [
      ...READY,
      "siparişiniz teslim alınmayı bekliyor",
      "kargonuz teslim alınmayı bekliyor",
      "kargonuz şubede bekliyor",
      "kargonuz şubemizde bekliyor",
    ],
    collected: [
      ...wordings(
        ["siparişinizi"],
        ["", "mağazadan", "mağazamızdan"],
        ["teslim aldığınız için"],
        ["teşekkürler", "teşekkür ederiz"],
      ),
      ...COLLECTED_BY_YOU,
    ],
  },
  subjectStart: { ready_for_pickup: ["teslim alınmaya hazır"] },
  conditional: [
    ...wordings(
      [...READY, "teslim alınmaya hazır"],
      ["olduğunda", "olunca", "olur olmaz"],
    ),
    ...wordings(COLLECTED_BY_YOU, ["mı"]),
  ],
  trackingLabels: ["takip numarası", "kargo takip no", "kargo takip numarası"],
};
