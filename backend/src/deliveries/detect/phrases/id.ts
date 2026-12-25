import { type LanguagePhrases, wordings } from "./language-phrases";

const ORDER = [
  "pesanan (#)",
  "pesanan anda (#)",
  "pesanan (#) anda",
  "pesananmu (#)",
  "paket (#)",
  "paket anda (#)",
  "paket (#) anda",
  "paketmu (#)",
];

/** After a noun only: a promotion says "siap diambil" of a gift or a voucher. */
const READY = wordings(ORDER, [
  "siap diambil",
  "sudah siap diambil",
  "siap untuk diambil",
]);

const AT_COUNTER = wordings(
  ORDER,
  ["telah sampai di", "sudah sampai di", "telah tiba di"],
  ["toko", "loker", "loker paket", "kantor pos", "titik pengambilan"],
);

/** A delivery that failed, or was only tried. */
const FAILED = [
  "gagal dikirim",
  "pengiriman gagal",
  "gagal diantar",
  "belum berhasil diantar",
  "tidak berhasil diantar",
];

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
      "menunggu diambil kurir",
      "menunggu diambil oleh kurir",
    ],
    picked_up: [
      "diserahkan ke kurir",
      "telah diserahkan ke kurir",
      "sudah dijemput kurir",
      ...wordings(ORDER, ["telah diambil", "sudah diambil"]),
    ],
    in_transit: [
      "telah dikirim",
      "sudah dikirim",
      "pesanan dikirim",
      "dalam perjalanan",
      "sedang dalam pengiriman",
      ...FAILED,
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
      ...wordings(ORDER, ["sudah bisa diambil", "sudah dapat diambil"]),
      ...AT_COUNTER,
    ],
    collected: [
      "terima kasih telah mengambil pesanan",
      "terima kasih sudah mengambil pesanan",
      "telah diambil oleh penerima",
    ],
  },
  subjectStart: { delivered: ["terkirim"] },
  conditional: ["belum dalam perjalanan", "tidak dalam perjalanan"],
  context: {
    openers: [
      "ketika",
      "jika",
      "apabila",
      "bila",
      "kalau",
      "setelah",
      "sesudah",
      "sebelum",
      "apakah",
      "begitu",
      "tunggu",
      ...wordings(
        ["akan menerima"],
        ["email", "notifikasi", "pemberitahuan", "pesan"],
      ),
      // Never a bare "saat": "saat ini" is "now".
      ...wordings(
        ["saat"],
        [
          "pesanan",
          "pesananmu",
          "paket",
          "paketmu",
          "barang",
          "sudah",
          "telah",
        ],
      ),
    ],
    negations: ["belum", "tidak", "akan"],
    failed: FAILED,
    conjunctions: ["dan", "tetapi", "tapi"],
    order: ["pesanan", "pesananmu", "paket", "paketmu", "barang"],
    waits: [
      ...wordings(["dalam", "dalam waktu"], ["# jam", "# menit"]),
      "mulai besok",
    ],
    places: ["di toko"],
    atCounter: AT_COUNTER,
    carrier: {
      by: ["", "oleh", "oleh pihak"],
      who: ["kurir", "driver", "ekspedisi", "jasa kirim", "jasa pengiriman"],
    },
  },
  trackingLabels: ["nomor resi", "no. resi", "no resi", "nomor pelacakan"],
};
