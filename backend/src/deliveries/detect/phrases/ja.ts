import { type LanguagePhrases, wordings } from "./language-phrases";

/** "Receiving", in the spellings shops use. */
const RECEIVING = [
  "受取",
  "受取り",
  "受け取り",
  "受取の",
  "受取りの",
  "受け取りの",
];

/** "Not", after "delivered" or "shipped" in its noun form ("配達完了していません"). */
const NOT_DONE = ["していません", "しておりません", "していない", "できません"];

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
    ready_to_ship: [
      "発送準備中",
      "出荷準備中",
      "発送の準備",
      "出荷の準備",
      "集荷待ち",
    ],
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
      "ご不在時に",
      "ご不在の際に",
      "不在連絡",
      ...wordings(["お届け完了", "配達完了"], NOT_DONE),
    ],
    // "予定" after a status is a plan; "today" says it is on the van.
    out_for_delivery: [
      "配達中",
      "本日お届け",
      "本日配達",
      "本日お届け予定",
      "本日配達予定",
    ],
    delivered: [
      "お届けしました",
      "お届け完了",
      "配達完了",
      "配達済み",
      "配達しました",
    ],
    ready_for_pickup: [
      ...wordings(RECEIVING, [
        "準備ができました",
        "準備が整いました",
        "準備が完了しました",
        "準備完了しました",
        "準備完了のお知らせ",
      ]),
      "受取店舗に到着しました",
      "受取店舗に到着いたしました",
      "ご注文商品が店舗に到着しました",
      "ご注文の商品が店舗に到着しました",
      ...wordings(
        ["ロッカーに", "郵便局に", "店舗に"],
        ["お届けしました", "配達しました"],
      ),
    ],
    collected: [
      ...wordings(
        ["商品をお受け取りいただき", "商品のお受け取り"],
        ["ありがとうございます", "ありがとうございました"],
      ),
      "店舗でのお受け取りありがとうございました",
      "お受け取りが完了しました",
      "お受け取り完了のお知らせ",
    ],
  },
  subjectStart: {},
  conditional: [
    ...wordings(RECEIVING, ["準備完了のお知らせを"]),
    "お受け取り完了のお知らせを",
    ...wordings(["発送完了", "出荷完了"], NOT_DONE),
    ...wordings(["輸送中", "配送中"], ["ではありません"]),
    // Of an email still to come: "発送完了メールをお送りします".
    ...wordings(
      ["発送完了", "出荷完了", "配達完了", "お届け完了"],
      [
        "メールを",
        "のメールを",
        "のお知らせをお待ち",
        "のご連絡をお待ち",
        "の連絡をお待ち",
      ],
    ),
    ...wordings(["発送のお知らせ", "出荷のお知らせ"], ["をお待ち", "メールを"]),
    // "Whenever you are out", beside the "when you were out" of a missed delivery.
    ...wordings(["ご不在"], ["時には", "の際には"]),
  ],
  context: {
    openers: [],
    negations: [],
    // "ら" makes "ができました" into "once it is".
    after: [
      "ら",
      "したら",
      "しましたら",
      "いたしましたら",
      "でしたら",
      "になりましたら",
      "になったら",
      "になり次第",
      "後",
      "次第",
      "予定",
      "時",
      "の際",
      "の場合",
      "まで",
    ],
    notAfter: ["後日", "後ほど", "後続", "時刻", "時間"],
    message: ["メール", "のメール"],
  },
  trackingLabels: [
    "追跡番号",
    "お問い合わせ番号",
    "お問い合せ番号",
    "伝票番号",
  ],
};
