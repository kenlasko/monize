import { type LanguagePhrases, wordings } from "./language-phrases";

/** After a noun only: a promotion says "siap diambil" of a gift or a voucher. */
const READY = wordings(
  ["pesanan", "pesanan anda", "pesananmu", "paket", "paket anda", "paketmu"],
  ["siap diambil", "sudah siap diambil", "siap untuk diambil"],
);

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
    ready_to_ship: [
      "sedang dikemas",
      "siap dikirim",
      "sedang disiapkan",
      ...wordings(READY, ["kurir", "oleh kurir"]),
      "menunggu diambil kurir",
      "menunggu diambil oleh kurir",
    ],
    picked_up: [
      "diserahkan ke kurir",
      "telah diserahkan ke kurir",
      "sudah dijemput kurir",
      ...wordings(
        ["pesanan", "pesanan anda", "paket", "paket anda"],
        ["telah diambil", "sudah diambil"],
      ),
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
    ready_for_pickup: [
      ...READY,
      ...wordings(
        ["pesanan", "pesanan anda", "pesananmu", "paket", "paket anda"],
        ["sudah bisa diambil", "sudah dapat diambil"],
      ),
    ],
    collected: [
      "terima kasih telah mengambil pesanan",
      "terima kasih sudah mengambil pesanan",
      "telah diambil oleh penerima",
    ],
  },
  subjectStart: { delivered: ["terkirim"] },
  conditional: [...wordings(["saat", "ketika", "jika", "setelah"], READY)],
  trackingLabels: ["nomor resi", "no. resi", "no resi", "nomor pelacakan"],
};
