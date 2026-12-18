import type { LanguagePhrases } from "./language-phrases";

/** Japanese. Matched as substrings; the text is NFKC-folded, so full-width forms read as half-width. */
export const JA: LanguagePhrases = {
  code: "ja",
  matching: "substring",
  phrases: {
    order_received: [
      "ご注文ありがとうございます",
      "ご注文を承りました",
      "ご注文の確認",
      "ご注文内容の確認",
      "注文確認",
      "注文を受け付けました",
    ],
    ready_to_ship: ["発送準備中", "出荷準備中", "発送の準備", "出荷の準備"],
    picked_up: ["集荷しました", "集荷完了", "荷物を受け付けました", "引受"],
    in_transit: [
      "発送しました",
      "発送完了",
      "発送のお知らせ",
      "出荷しました",
      "出荷完了",
      "出荷のお知らせ",
      "輸送中",
      "配送中",
      "お届けできませんでした",
      "ご不在",
      "不在連絡",
    ],
    out_for_delivery: ["配達中", "本日お届け", "本日配達"],
    delivered: [
      "お届けしました",
      "お届け完了",
      "配達完了",
      "配達済み",
      "配達しました",
    ],
  },
  subjectStart: {},
  trackingLabels: [
    "追跡番号",
    "お問い合わせ番号",
    "お問い合せ番号",
    "伝票番号",
  ],
};
