import type { LanguagePhrases } from "./language-phrases";

/** Vietnamese. */
export const VI: LanguagePhrases = {
  code: "vi",
  matching: "word",
  phrases: {
    order_received: [
      "cảm ơn bạn đã đặt hàng",
      "đặt hàng thành công",
      "xác nhận đơn hàng",
      "đơn hàng đã được xác nhận",
      "đã nhận được đơn hàng",
    ],
    ready_to_ship: [
      "đang chuẩn bị hàng",
      "đang được chuẩn bị",
      "chờ lấy hàng",
      "sẵn sàng giao",
    ],
    picked_up: [
      "đã lấy hàng",
      "lấy hàng thành công",
      "đã bàn giao cho đơn vị vận chuyển",
      "đã giao cho đơn vị vận chuyển",
      "đã được giao cho đơn vị vận chuyển",
    ],
    in_transit: [
      "đang vận chuyển",
      "đang trên đường",
      "đã được gửi đi",
      "đã gửi hàng",
      "giao hàng không thành công",
      "giao hàng thất bại",
      "giao không thành công",
    ],
    out_for_delivery: [
      "đang giao hàng",
      "đang được giao",
      "sẽ giao hôm nay",
      "giao hôm nay",
    ],
    delivered: [
      "giao hàng thành công",
      "đã giao hàng thành công",
      "đã được giao",
      "đã giao thành công",
      "đã nhận hàng",
    ],
  },
  subjectStart: {},
  trackingLabels: ["mã vận đơn", "mã theo dõi", "số theo dõi"],
};
