import { type LanguagePhrases, wordings } from "./language-phrases";

const COLLECTED_BY_YOU = [
  "bạn đã nhận hàng tại cửa hàng",
  "bạn đã nhận đơn hàng tại cửa hàng",
];

const ORDER = [
  "đơn hàng (#)",
  "đơn hàng (#) của bạn",
  "đơn hàng của bạn (#)",
  "kiện hàng của bạn (#)",
];

const WAITING = wordings(ORDER, [
  "đang chờ bạn đến nhận",
  "đang chờ bạn đến lấy",
]);

/** A store only after a noun: new goods arrive there too. */
const AT_COUNTER = [
  ...wordings(
    ["đã đến", "đã được giao đến"],
    ["điểm nhận hàng", "điểm lấy hàng", "tủ khóa", "tủ đồ thông minh"],
  ),
  "đã được giao đến bưu cục",
  "đã được giao đến cửa hàng",
  ...wordings(ORDER, ["đã đến cửa hàng"]),
];

/** A delivery that failed, or was only tried. */
const FAILED = [
  "giao hàng không thành công",
  "giao hàng thất bại",
  "giao không thành công",
  ...wordings(["chưa", "không"], ["", "được", "thể"], ["giao hàng thành công"]),
];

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
      "chờ đơn vị vận chuyển lấy hàng",
      "chờ shipper lấy hàng",
    ],
    picked_up: [
      "đã lấy hàng",
      "lấy hàng thành công",
      "đã bàn giao cho đơn vị vận chuyển",
      "đã giao cho đơn vị vận chuyển",
      "đã được giao cho đơn vị vận chuyển",
      "đơn hàng (#) đã được lấy",
    ],
    in_transit: [
      "đang vận chuyển",
      "đang trên đường",
      "đã được gửi đi",
      "đã gửi hàng",
      ...FAILED,
    ],
    out_for_delivery: [
      "đang giao hàng",
      "đang được giao",
      "sẽ giao hôm nay",
      "sẽ được giao hôm nay",
      "giao hôm nay",
    ],
    delivered: [
      "giao hàng thành công",
      "đã giao hàng thành công",
      "đã được giao",
      "đã giao thành công",
      "đã nhận hàng",
    ],
    ready_for_pickup: [
      ...wordings(
        ORDER,
        ["đã sẵn sàng", "sẵn sàng"],
        ["để nhận", "để lấy", "nhận tại cửa hàng"],
      ),
      "đã sẵn sàng để nhận tại cửa hàng",
      "đã sẵn sàng để lấy tại cửa hàng",
      ...WAITING,
      ...AT_COUNTER,
    ],
    collected: [
      "cảm ơn bạn đã đến nhận đơn hàng",
      "cảm ơn bạn đã đến lấy đơn hàng",
      "cảm ơn bạn đã đến lấy hàng",
      ...COLLECTED_BY_YOU,
    ],
  },
  subjectStart: {},
  conditional: [],
  context: {
    openers: [
      "khi",
      "nếu",
      ...wordings(
        ["chờ", "đợi", "sẽ nhận được"],
        ["email", "thông báo", "tin nhắn"],
      ),
    ],
    negations: ["chưa", "không", "sẽ"],
    failed: FAILED,
    conjunctions: ["và", "nhưng"],
    order: ["đơn hàng", "kiện hàng"],
    after: ["chưa"],
    waits: [
      ...wordings(
        ["trong", "trong vòng", "sau"],
        ["# giờ", "# tiếng", "#h", "# phút"],
      ),
      "sau # ngày",
    ],
    places: ["tại cửa hàng"],
    waiting: WAITING,
    atCounter: AT_COUNTER,
    carrier: {
      by: ["bởi"],
      who: [
        "đơn vị vận chuyển",
        "nhân viên giao hàng",
        "shipper",
        "bưu tá",
        "tài xế",
      ],
    },
  },
  trackingLabels: ["mã vận đơn", "mã theo dõi", "số theo dõi"],
};
