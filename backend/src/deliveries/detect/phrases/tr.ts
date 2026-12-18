import type { LanguagePhrases } from "./language-phrases";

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
    ],
    picked_up: ["kargo firmasına teslim edildi", "kargoya teslim edildi"],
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
  },
  subjectStart: {},
  trackingLabels: ["takip numarası", "kargo takip no", "kargo takip numarası"],
};
