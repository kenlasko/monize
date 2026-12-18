import type { LanguagePhrases } from "./language-phrases";

/** Indonesian. */
export const ID: LanguagePhrases = {
  code: "id",
  matching: "word",
  phrases: {
    order_received: [
      "terima kasih atas pesanan",
      "terima kasih telah berbelanja",
      "pesanan berhasil dibuat",
      "pesanan anda telah kami terima",
      "konfirmasi pesanan",
      "pesanan dikonfirmasi",
    ],
    ready_to_ship: ["sedang dikemas", "siap dikirim", "sedang disiapkan"],
    picked_up: [
      "diserahkan ke kurir",
      "telah diserahkan ke kurir",
      "sudah dijemput kurir",
    ],
    in_transit: [
      "telah dikirim",
      "sudah dikirim",
      "pesanan dikirim",
      "dalam perjalanan",
      "sedang dalam pengiriman",
      "gagal dikirim",
      "pengiriman gagal",
      "gagal diantar",
    ],
    out_for_delivery: [
      "sedang diantar",
      "dalam proses pengantaran",
      "kurir sedang menuju",
      "akan tiba hari ini",
    ],
    delivered: [
      "pesanan telah sampai",
      "paket telah sampai",
      "paket telah diterima",
      "pesanan telah diterima oleh",
      "berhasil diantar",
      "telah terkirim",
    ],
  },
  subjectStart: { delivered: ["terkirim"] },
  trackingLabels: ["nomor resi", "no. resi", "no resi", "nomor pelacakan"],
};
