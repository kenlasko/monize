import type { LanguagePhrases } from "./language-phrases";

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
    ready_to_ship: ["상품 준비 중", "배송 준비 중", "출고 준비"],
    picked_up: ["집하 완료", "집화 완료", "택배사에 인계"],
    in_transit: [
      "배송이 시작",
      "배송 시작",
      "배송 중",
      "출고 완료",
      "발송 완료",
      "배송 실패",
      "배달 실패",
      "부재중 방문",
    ],
    out_for_delivery: ["배송 출발", "배달 출발", "오늘 도착 예정", "배달 중"],
    delivered: ["배송 완료", "배달 완료"],
  },
  subjectStart: {},
  trackingLabels: ["운송장 번호", "송장 번호", "추적 번호"],
};
