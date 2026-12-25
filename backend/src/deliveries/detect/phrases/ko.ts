import { type LanguagePhrases, wordings } from "./language-phrases";

/** "The driver's pickup is ready". */
const FOR_CARRIER = wordings(
  ["기사", "기사님", "택배사"],
  ["픽업 준비 완료", "픽업 준비가 완료되었습니다"],
);

/** "Not" or "not yet", after "delivered" or "shipped" ("배송 완료되지 않았습니다"). */
const NOT_DONE = ["되지", "하지 못", "전입니다"];

/** Korean. Matched as substrings; a space in a phrase is optional in the text. */
export const KO: LanguagePhrases = {
  code: "ko",
  matching: "substring",
  phrases: {
    order_received: [
      "주문해 주셔서 감사합니다",
      "주문이 완료",
      "주문 완료",
      "주문 확인",
      "결제 완료",
    ],
    ready_to_ship: [
      "상품 준비 중",
      "배송 준비 중",
      "출고 준비",
      "집하 대기",
      "택배 기사 픽업 대기",
      ...FOR_CARRIER,
    ],
    picked_up: [
      "집하 완료",
      "집화 완료",
      "택배사에 인계",
      "픽업이 완료되었습니다",
      "픽업 완료되었습니다",
    ],
    in_transit: [
      "배송이 시작",
      "배송 시작",
      "배송 중",
      "출고 완료",
      "발송 완료",
      "배송 실패",
      "배달 실패",
      "부재중 방문",
      ...wordings(["배송 완료", "배달 완료"], NOT_DONE),
    ],
    out_for_delivery: ["배송 출발", "배달 출발", "오늘 도착 예정", "배달 중"],
    delivered: ["배송 완료", "배달 완료"],
    ready_for_pickup: [
      "픽업 준비 완료",
      "픽업 준비가 완료되었습니다",
      "픽업 준비가 완료됐습니다",
      "픽업 준비가 되었습니다",
      "수령 준비 완료",
      "수령 준비가 완료되었습니다",
      "택배가 편의점에 도착했습니다",
      "픽업 매장에 도착했습니다",
      "픽업 장소에 도착했습니다",
      ...wordings(
        ["매장에", "편의점에", "우체국에", "픽업 장소에"],
        ["배송 완료", "배달 완료"],
      ),
    ],
    collected: [
      "픽업해 주셔서 감사합니다",
      ...wordings(
        ["고객님께서", "고객님이"],
        ["", "상품을"],
        ["픽업하셨습니다"],
      ),
      "상품을 수령해 주셔서 감사합니다",
      "상품을 수령하셨습니다",
    ],
  },
  subjectStart: {},
  conditional: [
    ...wordings(["시간 이내", "시간 내", "시간 만에"], ["픽업 준비 완료"]),
    ...wordings(
      ["배송이 시작", "배송 시작", "출고 완료", "발송 완료"],
      NOT_DONE,
    ),
    "배송 중이 아닙니다",
  ],
  context: {
    openers: [],
    negations: [],
    after: [
      "되면",
      "하면",
      "이면",
      "이라면",
      "했을 때",
      "일 경우",
      "되는 대로",
      "되는 즉시",
      "되었을 때",
      "된 후",
      "된 후에",
      "된 뒤",
      "된 경우",
      "될 때",
      "될 예정",
      "될 예정입니다",
      "일 때",
      "인 경우",
      "여부",
      "까지",
      // Not a bare "에": "배송 중에 있습니다" is a report.
      "에는",
      "시",
      "시에",
      "시에는",
      "후",
      "후에",
      "전",
      "전에",
      "예정",
      "예정입니다",
      "알림을",
      "안내를",
      "문자를",
      "메일을",
      "안내 문자를",
      "안내 메일을",
    ],
    // "We hereby inform you": this email is the notice.
    notAfter: ["안내를 드립니다", "안내를 드려요", "알림을 드립니다"],
    message: ["이메일", "메일", "문자", "알림"],
    carrierPhrases: FOR_CARRIER,
  },
  trackingLabels: ["운송장 번호", "송장 번호", "추적 번호"],
};
