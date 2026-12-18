import type { LanguagePhrases } from "./language-phrases";

/** Chinese, simplified and traditional. Matched as substrings. */
export const ZH: LanguagePhrases = {
  code: "zh",
  matching: "substring",
  phrases: {
    order_received: [
      "感谢您的订购",
      "感謝您的訂購",
      "订单已确认",
      "訂單已確認",
      "已收到您的订单",
      "已收到您的訂單",
      "下单成功",
      "下單成功",
    ],
    ready_to_ship: [
      "正在备货",
      "備貨中",
      "待发货",
      "待發貨",
      "准备发货",
      "準備出貨",
    ],
    picked_up: ["已揽收", "已攬收", "已揽件", "已攬件"],
    in_transit: [
      "已发货",
      "已發貨",
      "已出货",
      "已出貨",
      "运输中",
      "運送中",
      "派送失败",
      "派送失敗",
      "投递失败",
      "投遞失敗",
    ],
    out_for_delivery: ["派送中", "正在派送", "派件中", "今日送达", "今日送達"],
    delivered: ["已签收", "已簽收", "已送达", "已送達", "已妥投"],
  },
  subjectStart: {},
  trackingLabels: [
    "运单号",
    "運單號",
    "快递单号",
    "快遞單號",
    "物流单号",
    "追踪号码",
    "追蹤號碼",
  ],
};
