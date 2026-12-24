import { DELIVERY_STATUSES, type DeliveryStatus } from "../delivery-status";
import { DELIVERY_LANGUAGES } from "./phrases";
import {
  BODY_READ_CHARS,
  readDeliveryStatus,
  readDeliveryStatusUnfiltered,
} from "./read-delivery-status";
import { foldText, ORDER_NUMBER, phraseFinder } from "./text-match";

const subjectOnly = (subject: string) => readDeliveryStatus(subject, null);

/** A phrase as an email has it, its order number left out. */
const said = (phrase: string) => phrase.replace(` ${ORDER_NUMBER}`, "");

describe("readDeliveryStatus: the section 5 table", () => {
  it.each<[string, DeliveryStatus | null]>([
    ["Thanks for your order", "order_received"],
    ["Order confirmation #123", "order_received"],
    ["We received your order", "order_received"],
    ["Your order is being prepared", "ready_to_ship"],
    ["Your order is ready to ship", "ready_to_ship"],
    ["Shipping label created", "ready_to_ship"],
    ["Label created for your package", "ready_to_ship"],
    ["Your order is preparing for shipment", "ready_to_ship"],
    ["Picked up by carrier", "picked_up"],
    ["Your parcel was handed over to the carrier", "picked_up"],
    ["Your order has shipped", "in_transit"],
    ["Your package is on its way", "in_transit"],
    ["Package in transit", "in_transit"],
    ["Your order has been dispatched", "in_transit"],
    ["Out for delivery", "out_for_delivery"],
    ["Your package is arriving today", "out_for_delivery"],
    ["Delivered", "delivered"],
    ["Delivered: your package", "delivered"],
    ["Your package has arrived", "delivered"],
    ["Your order was delivered", "delivered"],
    ["Free shipping on orders over $50", null],
    ["Delivery fees are changing", null],
    ["Delivery attempt failed", "in_transit"],
  ])("%s -> %s", (subject, expected) => {
    expect(subjectOnly(subject)).toBe(expected);
  });
});

/** docs/specs/pickup-orders.md section 4. */
const PICKUP_TABLE: [string, DeliveryStatus | null][] = [
  ["Your order is ready for pickup", "ready_for_pickup"],
  ["Ready for pickup: Order #1234", "ready_for_pickup"],
  ["Your order #123 is ready to pick up", "ready_for_pickup"],
  ["Your order has arrived and is ready for pickup", "ready_for_pickup"],
  [
    "Your package was not delivered and is ready for pickup at the post office",
    "ready_for_pickup",
  ],
  ["Your package has been delivered to an Amazon Locker", "ready_for_pickup"],
  ["Your order is ready for pickup within 7 days", "ready_for_pickup"],
  ["Your package has arrived at your pickup location", "ready_for_pickup"],
  ["Reminder: your order is waiting to be picked up", "ready_for_pickup"],
  ["Your package is ready for pickup at the post office", "ready_for_pickup"],
  ["Good news, it's ready for pickup!", "ready_for_pickup"],
  ["Your item is available for pickup at the post office", "ready_for_pickup"],
  ["Thanks for picking up your order", "collected"],
  ["Your order has been picked up", "picked_up"],
  ["Your shipment is ready for pickup by the carrier", "ready_to_ship"],
  ["Your shipment is ready for pickup by UPS", "ready_to_ship"],
  ["Your order is ready for pickup by December 30", "ready_for_pickup"],
  ["Ready for pickup in store: order 1234", "ready_for_pickup"],
  ["We're preparing your order for pickup", "ready_to_ship"],
  ["We'll email you when your order is ready for pickup", null],
  ["Your order is not ready for pickup", null],
  ["Your order is not ready for pickup by the carrier", null],
  ["Please wait for our email saying your order is ready for pickup", null],
  [
    "Thanks for your order. We'll email you when it's ready for pickup",
    "order_received",
  ],
  ["Order now, ready for pickup today", null],
  ["Ready for pickup in 2 hours", null],
  ["Free in-store pickup on all orders", null],
  ["Curbside pickup available today", null],
];

describe("readDeliveryStatus: the pickup table", () => {
  it.each(PICKUP_TABLE)("%s -> %s", (subject, expected) => {
    expect(subjectOnly(subject)).toBe(expected);
  });
});

describe("readDeliveryStatus: a pickup in every language", () => {
  const READY: [string, string][] = [
    ["de", "Ihre Bestellung liegt zur Abholung bereit"],
    ["de", "Deine Bestellung ist abholbereit"],
    ["en", "Your parcel is now ready for collection"],
    ["es", "Tu pedido 123 está listo para recoger"],
    ["es", "Ya podés retirar tu compra"],
    ["fr", "Votre colis est disponible en point relais"],
    ["fr", "Votre commande est prête à être retirée"],
    ["fr", "Votre commande est prête pour la cueillette"],
    ["hi", "आपका ऑर्डर पिकअप के लिए तैयार है"],
    ["id", "Pesanan Anda siap diambil"],
    ["it", "Il tuo ordine è pronto per il ritiro"],
    ["ja", "【店舗受取】受け取り準備が完了しました"],
    ["ja", "お受け取りの準備ができました"],
    ["ko", "주문하신 상품의 픽업 준비가 완료되었습니다"],
    ["nl", "Je bestelling ligt klaar"],
    ["nl", "Je pakket is bezorgd bij een PostNL-punt"],
    ["pl", "Twoja paczka jest gotowa do odbioru"],
    ["pl", "Paczka czeka na odbiór w Paczkomacie"],
    ["pt", "Seu pedido está pronto para retirada"],
    ["pt", "A sua encomenda está pronta para levantamento"],
    ["ru", "Заказ № 123 готов к выдаче"],
    ["ru", "Посылка ждёт вас в отделении"],
    ["tr", "Siparişiniz mağazadan teslim alınmaya hazır"],
    ["uk", "Ваше замовлення готове до видачі"],
    ["uk", "Посилка прибула у відділення"],
    ["vi", "Đơn hàng của bạn đã sẵn sàng để nhận tại cửa hàng"],
    ["zh", "您的订单已可取货"],
    ["zh", "您的包裹已送達門市"],
  ];
  const COLLECTED: [string, string][] = [
    ["de", "Vielen Dank für die Abholung Ihrer Bestellung"],
    ["en", "You've picked up your order"],
    ["es", "Gracias por recoger tu pedido"],
    ["fr", "Merci d’avoir récupéré votre commande"],
    ["hi", "आपने अपना ऑर्डर पिकअप कर लिया है"],
    ["id", "Terima kasih telah mengambil pesanan Anda"],
    ["it", "Grazie per aver ritirato il tuo ordine"],
    ["ja", "商品をお受け取りいただきありがとうございました"],
    ["ko", "상품을 픽업해 주셔서 감사합니다"],
    ["nl", "Bedankt voor het ophalen van je bestelling"],
    ["pl", "Dziękujemy za odbiór zamówienia"],
    ["pt", "Obrigado por retirar seu pedido"],
    ["pt", "Obrigado por levantar a sua encomenda"],
    ["ru", "Спасибо, что забрали ваш заказ"],
    ["tr", "Siparişinizi teslim aldığınız için teşekkür ederiz"],
    ["uk", "Дякуємо, що забрали замовлення"],
    ["vi", "Cảm ơn bạn đã đến lấy đơn hàng"],
    ["zh", "您已取货"],
    ["zh", "感謝您到店取貨"],
  ];
  const CONDITIONAL: [string, string][] = [
    ["de", "Abholbereit in 2 Stunden"],
    ["de", "Wir melden uns, sobald Ihre Bestellung zur Abholung bereit ist"],
    ["en", "Please wait until your order is ready for pickup"],
    ["es", "Te avisaremos cuando tu pedido está listo para recoger"],
    ["fr", "Un e-mail part dès que votre commande est prête à être retirée"],
    ["hi", "जैसे ही आपका ऑर्डर पिकअप के लिए तैयार है, हम बताएंगे"],
    ["id", "Kami kabari saat pesanan Anda siap diambil"],
    ["it", "Ti scriviamo appena il tuo ordine è pronto per il ritiro"],
    ["ja", "受け取りの準備ができましたらメールでお知らせします"],
    ["ko", "픽업 준비 완료 시 알림을 보내드립니다"],
    ["nl", "Klaar om op te halen binnen 2 uur"],
    ["nl", "We mailen je zodra je bestelling klaarligt"],
    ["pl", "Napiszemy, gdy zamówienie jest gotowe do odbioru"],
    ["pt", "Avisamos assim que o seu pedido está pronto para retirada"],
    ["ru", "Сообщим, когда заказ будет готов к выдаче"],
    ["tr", "Siparişiniz teslim alınmaya hazır olduğunda haber vereceğiz"],
    ["uk", "Повідомимо, коли замовлення буде готове до видачі"],
    ["vi", "Chúng tôi sẽ báo khi đơn hàng của bạn đã sẵn sàng để nhận"],
    ["zh", "订单已可取货时，我们会通知您"],
  ];
  const languages = (rows: [string, string][]) =>
    [...new Set(rows.map(([language]) => language))].sort();

  it("each table names every language", () => {
    const every = DELIVERY_LANGUAGES.map((language) => language.code).sort();
    expect(languages(READY)).toEqual(every);
    expect(languages(COLLECTED)).toEqual(every);
    expect(languages(CONDITIONAL)).toEqual(every);
  });

  it.each(READY)("%s: %s -> ready_for_pickup", (_language, subject) => {
    expect(subjectOnly(subject)).toBe("ready_for_pickup");
  });

  it.each(COLLECTED)("%s: %s -> collected", (_language, subject) => {
    expect(subjectOnly(subject)).toBe("collected");
  });

  it.each(CONDITIONAL)("%s: %s -> nothing", (_language, subject) => {
    expect(subjectOnly(subject)).toBeNull();
    expect(readDeliveryStatus("Order 42", subject)).toBeNull();
  });
});

describe("readDeliveryStatus: wording that reports nothing", () => {
  it("each conditional phrase reads nothing, and holds a phrase or a heading word of its table", () => {
    for (const language of DELIVERY_LANGUAGES) {
      const finders = [
        ...Object.values(language.phrases).flat(),
        ...Object.values(language.subjectStart).flat(),
      ].map((phrase) => phraseFinder(phrase, language.matching));
      for (const phrase of language.conditional.map(said)) {
        expect(phrase).toBe(foldText(phrase));
        expect({ phrase, reads: subjectOnly(phrase) }).toEqual({
          phrase,
          reads: null,
        });
        expect({
          phrase,
          holds: finders.some((find) => find(phrase).length > 0),
        }).toEqual({ phrase, holds: true });
      }
    }
  });

  it("the rest of the email decides", () => {
    expect(
      readDeliveryStatus(
        "Ready for pickup in 2 hours",
        "Your order is ready for pickup.",
      ),
    ).toBe("ready_for_pickup");
    expect(
      readDeliveryStatus(
        "Order #A123",
        "Thanks for your order! We'll email you when your order is ready for pickup.",
      ),
    ).toBe("order_received");
    expect(
      readDeliveryStatus(
        "Your order is ready for pickup",
        "Once you've picked up your order, tell us how it went.",
      ),
    ).toBe("ready_for_pickup");
    expect(
      subjectOnly(
        "We said we'd write when your order is ready for pickup: it is ready for pickup",
      ),
    ).toBe("ready_for_pickup");
  });

  it("a status that only begins inside one is kept", () => {
    expect(subjectOnly("Your order is ready for pickup in Toronto")).toBe(
      "ready_for_pickup",
    );
    expect(subjectOnly("Your order is ready for pickup today")).toBe(
      "ready_for_pickup",
    );
  });

  it.each([
    "Have you picked up your order?",
    "If you have picked up your order, ignore this reminder",
    "¿Ya has recogido tu pedido?",
    "Si vous avez récupéré votre commande, ignorez ce message",
    "Hai ritirato il tuo ordine?",
    "Você retirou seu pedido?",
    "Вы забрали заказ?",
    "Siparişinizi teslim aldınız mı?",
    "如您已取货，请忽略此邮件",
  ])("a question or an if is not a collection: %s", (subject) => {
    expect(subjectOnly(subject)).toBeNull();
  });
});

describe("readDeliveryStatus: who picks it up", () => {
  it.each([
    "Ready for pickup by the carrier",
    "Your order is ready to be picked up by the courier",
    "It's ready for pickup by the carrier",
    "Awaiting carrier pickup",
    "Ihre Sendung ist abholbereit für den Versanddienstleister",
    "Tu paquete está listo para ser recogido por el transportista",
    "Votre colis est prêt à être ramassé par le transporteur",
    "Pesanan Anda siap diambil kurir",
    "Il pacco è pronto per essere ritirato dal corriere",
    "Je bestelling ligt klaar voor de vervoerder",
    "Je bestelling staat klaar om verzonden te worden",
    "Paczka czeka na odbiór przez kuriera",
    "Seu pedido está pronto para retirada pela transportadora",
    "Заказ готов к выдаче курьеру",
    "Замовлення готове до видачі кур’єру",
    "包裹待揽收",
    "集荷待ちです",
  ])("the carrier will: %s -> ready_to_ship", (subject) => {
    expect(subjectOnly(subject)).toBe("ready_to_ship");
  });

  it.each([
    "Your order has been collected",
    "Your items have been picked up",
    "Ihre Bestellung wurde abgeholt",
    "Tu pedido ha sido recogido",
    "Votre commande a été ramassée",
    "Votre colis a été récupéré",
    "आपका ऑर्डर पिकअप हो गया है",
    "Pesanan Anda telah diambil",
    "Il tuo ordine è stato ritirato",
    "픽업이 완료되었습니다",
    "Je bestelling is opgehaald",
    "Twoja przesyłka została odebrana",
    "Seu pedido foi retirado",
    "Ваш заказ выдан",
    "Kargonuz teslim alındı",
    "Ваше замовлення видано",
    "Đơn hàng đã được lấy",
    "订单已取货",
  ])("nobody is named: %s -> picked_up", (subject) => {
    expect(subjectOnly(subject)).toBe("picked_up");
  });

  it.each([
    "Your package was picked up by the recipient",
    "Die Sendung wurde vom Empfänger abgeholt",
    "Tu paquete ha sido recogido por el destinatario",
    "Je pakket is opgehaald door de ontvanger",
    "Przesyłka została odebrana przez odbiorcę",
    "Seu pedido foi retirado pelo cliente",
    "Заказ выдан получателю",
  ])("the person is named: %s -> collected", (subject) => {
    expect(subjectOnly(subject)).toBe("collected");
  });

  it.each([
    "El transportista ha recogido su pedido",
    "Il corriere ha ritirato il suo ordine",
    "Driver Anda telah mengambil pesanan",
    "Shipper của bạn đã lấy đơn hàng",
    "기사님이 상품을 픽업하셨습니다",
  ])("a driver's pickup is never the person's: %s", (subject) => {
    expect(subjectOnly(subject)).toBeNull();
  });
});

describe("readDeliveryStatus: one phrase per language", () => {
  it.each<[string, string, DeliveryStatus]>([
    ["de", "Ihre Bestellung wurde versandt", "in_transit"],
    ["de", "Ihr Paket wurde zugestellt", "delivered"],
    ["en", "Your parcel has been delivered", "delivered"],
    ["es", "Tu pedido está en camino", "in_transit"],
    ["es", "Tu paquete ha sido entregado", "delivered"],
    ["fr", "Votre colis est en cours de livraison", "out_for_delivery"],
    ["fr", "Votre commande a été expédiée", "in_transit"],
    ["hi", "आपका ऑर्डर डिलीवर कर दिया गया है", "delivered"],
    ["hi", "आपका ऑर्डर शिप कर दिया गया है", "in_transit"],
    ["id", "Pesanan Anda sedang diantar", "out_for_delivery"],
    ["id", "Paket telah diserahkan ke kurir", "picked_up"],
    ["it", "Il tuo ordine è stato spedito", "in_transit"],
    ["it", "Il tuo pacco è stato consegnato", "delivered"],
    ["ja", "ご注文の商品を発送しました", "in_transit"],
    ["ja", "お荷物の配達完了のお知らせ", "delivered"],
    ["ko", "주문하신 상품이 배송완료 되었습니다", "delivered"],
    ["ko", "상품이 배송 출발했습니다", "out_for_delivery"],
    ["nl", "Je pakket is onderweg", "in_transit"],
    ["nl", "Je bestelling is bezorgd", "delivered"],
    ["pl", "Twoja przesyłka została doręczona", "delivered"],
    ["pl", "Potwierdzenie zamówienia nr 123", "order_received"],
    ["pt", "Seu pedido saiu para entrega", "out_for_delivery"],
    ["pt", "Seu pedido foi enviado", "in_transit"],
    ["ru", "Ваш заказ отправлен", "in_transit"],
    ["ru", "Заказ подтверждён", "order_received"],
    ["tr", "Siparişiniz kargoya verildi", "in_transit"],
    ["tr", "SİPARİŞİNİZ TESLİM EDİLDİ", "delivered"],
    ["uk", "Ваше замовлення відправлено", "in_transit"],
    ["uk", "Посилку передано курʼєру", "out_for_delivery"],
    ["vi", "Đơn hàng đang được giao", "out_for_delivery"],
    ["vi", "Giao hàng thành công", "delivered"],
    ["zh", "您的订单已发货", "in_transit"],
    ["zh", "您的包裹已簽收", "delivered"],
  ])("%s: %s -> %s", (_language, subject, expected) => {
    expect(subjectOnly(subject)).toBe(expected);
  });

  it("covers every language table", () => {
    expect(DELIVERY_LANGUAGES.map((language) => language.code).sort()).toEqual([
      "de",
      "en",
      "es",
      "fr",
      "hi",
      "id",
      "it",
      "ja",
      "ko",
      "nl",
      "pl",
      "pt",
      "ru",
      "tr",
      "uk",
      "vi",
      "zh",
    ]);
  });

  it("every language reads every status with at least one phrase, and no rule is a bare shipping or delivery word", () => {
    for (const language of DELIVERY_LANGUAGES) {
      for (const phrases of Object.values(language.phrases)) {
        expect(phrases.length).toBeGreaterThan(0);
        for (const phrase of phrases) {
          expect(["shipping", "delivery", "delivered"]).not.toContain(phrase);
          expect(phrase).toBe(phrase.toLowerCase());
        }
      }
    }
  });

  it("every phrase reads its own status, whichever other tables it meets", () => {
    for (const language of DELIVERY_LANGUAGES) {
      for (const status of DELIVERY_STATUSES) {
        for (const written of language.phrases[status]) {
          const phrase = said(written);
          expect({ phrase, reads: subjectOnly(phrase) }).toEqual({
            phrase,
            reads: status,
          });
        }
      }
    }
  });

  it("tries every language on every email, whatever the reader's", () => {
    expect(
      readDeliveryStatus(
        "Order 42",
        "Ihr Paket wurde zugestellt. 您的包裹已签收",
      ),
    ).toBe("delivered");
  });
});

describe("readDeliveryStatus: rules between matches", () => {
  it("of several statuses, the furthest wins", () => {
    expect(subjectOnly("Shipped yesterday, now out for delivery")).toBe(
      "out_for_delivery",
    );
    expect(subjectOnly("Thanks for your order - it has shipped")).toBe(
      "in_transit",
    );
  });

  it("a longer phrase of another status wins over the phrase inside it", () => {
    expect(subjectOnly("Your order will be delivered today")).toBe(
      "out_for_delivery",
    );
    expect(subjectOnly("Entregado al transportista")).toBe("picked_up");
    expect(subjectOnly("Il pacco è stato consegnato al corriere")).toBe(
      "picked_up",
    );
    expect(subjectOnly("Kargoya teslim edildi")).toBe("picked_up");
  });

  it.each([
    ["Your package could not be delivered"],
    ["Your package was not delivered"],
    ["Your parcel hasn't been delivered"],
    ["We made a delivery attempt"],
    ["Ihr Paket konnte nicht zugestellt werden"],
    ["Votre colis n'a pas pu être livré"],
    ["Ваш заказ не был доставлен"],
    ["Giao hàng không thành công"],
    ["Siparişiniz teslim edilemedi"],
  ])("negation reads in_transit: %s", (subject) => {
    expect(subjectOnly(subject)).toBe("in_transit");
  });

  it.each([
    ["en", "Your parcel was not successfully delivered"],
    ["en", "Your parcel could not be successfully delivered"],
    ["de", "Ihr Paket konnte nicht erfolgreich zugestellt werden"],
    ["es", "Tu paquete no ha sido entregado"],
    ["es", "Tu compra aún no ha sido entregada"],
    ["es", "Su envío no fue entregado"],
    ["es", "La compra no fue entregada"],
    ["es", "Tu pedido todavía no ha llegado"],
    ["es", "Tu paquete no ha sido entregado en tu punto de recogida"],
    ["pt", "O pacote não foi entregue"],
    ["pt", "A sua encomenda ainda não foi entregue"],
    ["it", "Il pacco non è stato consegnato"],
    ["it", "La spedizione non è stata consegnata"],
    ["it", "Il tuo pacco non è arrivato"],
    ["pl", "Przesyłka nie została dostarczona"],
    ["pl", "Zamówienie nie zostało dostarczone"],
    ["pl", "Przesyłki nie doręczono"],
    ["id", "Paket Anda belum berhasil diantar"],
    ["id", "Paket tidak berhasil diantar"],
    ["ru", "Отправление не вручено адресату"],
    ["uk", "Замовлення не було успішно доставлено"],
    ["vi", "Đơn hàng chưa giao hàng thành công"],
    ["ja", "お荷物は配達完了していません"],
    ["ja", "お荷物のお届け完了できませんでした"],
    ["ko", "상품이 배송완료되지 않았습니다"],
    ["ko", "배달 완료되지 않은 상품이 있습니다"],
    ["ko", "배송 완료 전입니다"],
  ])("%s: not delivered never reads delivered: %s", (_language, text) => {
    expect(subjectOnly(text)).toBe("in_transit");
    expect(readDeliveryStatus(null, text)).toBe("in_transit");
  });

  it.each([
    ["en", "Your order has not been dispatched"],
    ["en", "Your order hasn't been dispatched yet"],
    ["en", "Your order is not yet dispatched"],
    ["en", "Your order will not be dispatched before Monday"],
    ["en", "Your parcel is not on its way yet"],
    ["en", "Your parcel isn't in transit yet"],
    ["de", "Ihr Paket ist noch nicht unterwegs zu Ihnen"],
    ["es", "Tu pedido aún no ha sido enviado"],
    ["es", "Tu compra no ha sido enviada"],
    ["es", "Tu pedido no fue enviado"],
    ["es", "Tu compra no fue enviada"],
    ["es", "Tu pedido no está en camino"],
    ["es", "Tu pedido no está todavía en tránsito"],
    ["fr", "Votre colis n'est pas en transit"],
    ["fr", "Votre colis n'est pas encore en cours d'acheminement"],
    ["id", "Pesanan Anda belum dalam perjalanan"],
    ["it", "Il tuo ordine non è stato spedito"],
    ["it", "La merce non è stata spedita"],
    ["it", "Il tuo pacco non è in viaggio"],
    ["it", "Il pacco non è ancora in transito"],
    ["ja", "ご注文はまだ発送完了していません"],
    ["ja", "出荷完了しておりません"],
    ["ja", "まだ配送中ではありません"],
    ["ko", "아직 배송이 시작되지 않았습니다"],
    ["ko", "상품이 출고완료되지 않았습니다"],
    ["ko", "발송 완료 전입니다"],
    ["ko", "아직 배송 중이 아닙니다"],
    ["pl", "Zamówienie nie zostało wysłane"],
    ["pl", "Przesyłka nie została wysłana"],
    ["pl", "Paczka nie jest jeszcze w drodze"],
    ["pt", "O seu pedido ainda não foi enviado"],
    ["pt", "A encomenda não foi enviada"],
    ["pt", "O pedido não foi despachado"],
    ["pt", "O pedido ainda não está a caminho"],
    ["ru", "Заказ ещё не был отправлен"],
    ["ru", "Посылка ещё не в пути"],
    ["tr", "Siparişiniz yolda değil"],
    ["uk", "Посилка ще не в дорозі"],
  ])("%s: not shipped reads nothing: %s", (_language, text) => {
    expect(subjectOnly(text)).toBeNull();
    expect(readDeliveryStatus(null, text)).toBeNull();
  });

  it("the rest of a not shipped email decides", () => {
    expect(
      readDeliveryStatus(
        "Tu pedido aún no ha sido enviado",
        "Estamos trabajando en ello. Gracias por tu pedido.",
      ),
    ).toBe("order_received");
    expect(
      subjectOnly("It was not dispatched on Monday, but was dispatched today"),
    ).toBe("in_transit");
  });

  it("a report of delivery beside a negated one still reads delivered", () => {
    expect(
      readDeliveryStatus(
        "Tu paquete ha sido entregado",
        "Si no ha sido entregado, escríbenos.",
      ),
    ).toBe("delivered");
    expect(
      readDeliveryStatus(
        null,
        "Il pacco è stato consegnato. Se non è stato consegnato a te, scrivici.",
      ),
    ).toBe("delivered");
  });

  it("matches whole words only, and tolerates spacing and case", () => {
    expect(subjectOnly("Unshipped items in your cart")).toBeNull();
    expect(subjectOnly("Reshipped:")).toBeNull();
    expect(subjectOnly("YOUR ORDER  HAS\nSHIPPED")).toBe("in_transit");
    expect(subjectOnly("We’ve received your order")).toBe("order_received");
  });

  it("substring languages match without spaces", () => {
    expect(subjectOnly("배송 완료")).toBe("delivered");
    expect(subjectOnly("【配達完了】")).toBe("delivered");
  });
});

describe("readDeliveryStatus: bare delivered", () => {
  it.each([
    "Delivered: Your Amazon.ca package",
    "Re: Delivered - order 123",
    "Fwd: [Shop] Delivered",
    "  Delivered",
    "Arrived: your parcel",
    "Zugestellt: Ihre Sendung",
  ])("counts at the start of the subject: %s", (subject) => {
    expect(subjectOnly(subject)).toBe("delivered");
  });

  it("reads a shop's heading word for other statuses too", () => {
    expect(subjectOnly("Shipped: 'Blue widget' and 2 more items")).toBe(
      "in_transit",
    );
    expect(subjectOnly("Ordered: 'Blue widget'")).toBe("order_received");
  });

  it.each([
    "Groceries delivered to your door",
    "Get it delivered by Friday",
    "Fresh flowers, delivered",
  ])("reads nothing elsewhere in the subject: %s", (subject) => {
    expect(subjectOnly(subject)).toBeNull();
  });

  it("never reads in the body", () => {
    expect(
      readDeliveryStatus("Order 42", "Delivered: your package"),
    ).toBeNull();
  });
});

describe("readDeliveryStatus: subject and body", () => {
  it("the subject beats the body", () => {
    expect(
      readDeliveryStatus(
        "Thanks for your order",
        "Your package has been delivered.",
      ),
    ).toBe("order_received");
  });

  it("the body is read when the subject says nothing", () => {
    expect(
      readDeliveryStatus("Order #A123", "Good news! Your order has shipped."),
    ).toBe("in_transit");
  });

  it(`reads only the first ${BODY_READ_CHARS} characters of the body`, () => {
    const padding = "x ".repeat(BODY_READ_CHARS / 2);
    expect(readDeliveryStatus("Order #A123", `${padding} has shipped`)).toBe(
      null,
    );
    expect(readDeliveryStatus("Order #A123", `has shipped ${padding}`)).toBe(
      "in_transit",
    );
  });

  it("reads nothing from nothing", () => {
    expect(readDeliveryStatus(null, null)).toBeNull();
    expect(readDeliveryStatus("", "")).toBeNull();
  });
});

describe("readDeliveryStatus: marketing reads nothing", () => {
  it.each([
    "Free shipping on orders over $50",
    "Delivery fees are changing",
    "Fast delivery on thousands of items",
    "Shipping is on us this weekend",
    "Last day for holiday delivery",
    "Free delivery today only",
    "More deals on the way",
    "Kostenloser Versand ab 50 EUR",
    "Livraison gratuite dès 30 EUR",
    "Envío gratis en todos los pedidos",
  ])("%s", (subject) => {
    expect(readDeliveryStatus(subject, "Shop now and save 20%.")).toBeNull();
  });
});

describe("readDeliveryStatus: pickup marketing reads nothing", () => {
  it.each([
    ["en", "The new phone is available for pickup"],
    ["en", "Ready to pick up where you left off?"],
    ["en", "Your reward is ready to collect"],
    ["en", "Your order is waiting for you"],
    ["en", "A gift is waiting for you at our store"],
    ["en", "Have your order delivered to your pickup point"],
    ["en", "Buy online, pick up your order in store"],
    ["en", "Get your order ready for pickup in 1 hour"],
    ["en", "Package awaiting pickup"],
    ["en", "Pickup complete"],
    ["en", "How your data was collected"],
    ["de", "Heute bestellt, in 2 Stunden abholbereit"],
    ["de", "Ihr Gutschein wartet auf Abholung"],
    ["de", "Ihre Bestellung kann im Markt abgeholt werden"],
    ["de", "Die neue Kollektion ist in Ihrer Filiale eingetroffen"],
    ["es", "Listo para recoger en 2 horas"],
    ["es", "Compra online y recoge gratis en tienda"],
    ["es", "Tu dinero está listo para retirar"],
    ["es", "El producto está disponible para recoger"],
    ["es", "Tu pedido te espera"],
    ["fr", "Prêt pour le ramassage en 2 heures"],
    ["fr", "La livraison est disponible en point relais"],
    ["fr", "Cet article est disponible en magasin"],
    ["fr", "Le nouveau timbre est disponible au bureau de poste"],
    ["fr", "Un cadeau vous attend en magasin"],
    ["fr", "Ce produit a été retiré de la vente"],
    ["hi", "2 घंटे में पिकअप के लिए तैयार है"],
    ["hi", "हम आपका ऑर्डर लेने के लिए तैयार हैं"],
    ["id", "Voucher Anda siap diambil"],
    ["it", "Pronto per il ritiro in 2 ore"],
    ["it", "Il prodotto è disponibile per il ritiro"],
    ["it", "Il prodotto è stato ritirato dal mercato"],
    ["ja", "コンビニ受取が可能になりました"],
    ["ja", "メールマガジンをお受け取りいただきありがとうございます"],
    ["ko", "2시간 이내 픽업 준비 완료"],
    ["ko", "매장에서 픽업하실 수 있습니다"],
    ["ko", "신상품이 편의점에 도착했습니다"],
    ["nl", "Je aanbieding ligt klaar"],
    ["nl", "Je factuur ligt klaar"],
    ["pl", "Gotowe do odbioru już dziś"],
    ["pl", "Twój prezent czeka na odbiór"],
    ["pl", "Zamówienie czeka na Ciebie w koszyku"],
    ["pl", "Twoja wiadomość została odebrana"],
    ["pt", "Pronto para retirada hoje"],
    ["pt", "O produto está disponível para retirada"],
    ["pt", "Seu pedido está pronto para coleta"],
    ["ru", "Готов к выдаче через 2 часа"],
    ["ru", "Заказ можно забрать в магазине"],
    ["ru", "Кредит готов к выдаче"],
    ["tr", "2 saatte teslim alınmaya hazır"],
    ["tr", "Siparişinizi mağazadan teslim alabilirsiniz"],
    ["uk", "Готове до видачі через 2 години"],
    ["uk", "Замовлення можна забрати в магазині"],
    ["vi", "Bạn đã sẵn sàng để nhận ưu đãi?"],
    ["vi", "Quà đang chờ bạn đến nhận"],
    ["zh", "新品已到店"],
    ["zh", "到店取貨免運費"],
  ])("%s: %s", (_language, subject) => {
    expect(readDeliveryStatus(subject, "Shop now and save 20%.")).toBeNull();
  });
});

describe("readDeliveryStatus: the anchor prefilter changes no answer", () => {
  const TABLE_SUBJECTS = [
    "Thanks for your order",
    "Order confirmation #123",
    "We received your order",
    "Your order is being prepared",
    "Your order is ready to ship",
    "Shipping label created",
    "Label created for your package",
    "Your order is preparing for shipment",
    "Picked up by carrier",
    "Your parcel was handed over to the carrier",
    "Your order has shipped",
    "Your package is on its way",
    "Package in transit",
    "Your order has been dispatched",
    "Out for delivery",
    "Your package is arriving today",
    "Delivered",
    "Delivered: your package",
    "Your package has arrived",
    "Your order was delivered",
    "Free shipping on orders over $50",
    "Delivery fees are changing",
    "Delivery attempt failed",
    "Re: Fwd: [Shop] Shipped: your order",
    "",
  ];
  const MARKETING = [
    "Weekly newsletter: our best deals on shoes and bags, sale ends soon.",
    "Free delivery on all orders this weekend only",
    "Your delivery preferences, shipping fees and returns policy",
    "Order now and save 20%. Shipping is free over $50.",
    "Update your delivery address in your account settings",
  ];
  const FILLER = "Hello there. ".repeat(20);

  const phrases = DELIVERY_LANGUAGES.flatMap((language) => [
    ...Object.values(language.phrases).flat(),
    ...Object.values(language.subjectStart).flat(),
    ...language.conditional,
  ]);
  const numbered = phrases
    .filter((phrase) => phrase.includes(ORDER_NUMBER))
    .map((phrase) => phrase.replace(ORDER_NUMBER, "#12-3"));
  /** Every rule of `pickup-context.ts`, around the language's first "ready" phrase. */
  const aroundReady = DELIVERY_LANGUAGES.flatMap(
    ({ phrases, matching, context }) => {
      const gap = matching === "word" ? " " : "";
      const ready = said(phrases.ready_for_pickup[0]);
      const { openers, negations, carrier } = context;
      const behind = [
        ...(context.after ?? []),
        ...(context.notAfter ?? []),
        ...(context.waits ?? []),
        ...(context.days ?? []),
        ...(carrier?.by ?? []).flatMap((by) => [
          `${by} ${carrier?.who[0]}`,
          `${by} DHL`,
        ]),
      ].map((words) => words.replace("#", "2"));
      return [
        ...[...openers, ...negations].map((words) => `${words} ${ready}`),
        ...(context.conjunctions ?? []).map(
          (and) => `${negations[0]} x ${and} ${ready}`,
        ),
        ...(context.order ?? []).map(
          (noun) => `${openers[0]} x, ${noun} ${ready}`,
        ),
        ...behind.map((words) => `${ready}${gap}${words}`),
        ...(context.message ?? []).map((word) => `"${ready}" ${word}`),
        `${ready}?`,
      ];
    },
  );

  const subjects = [
    ...TABLE_SUBJECTS,
    ...PICKUP_TABLE.map(([subject]) => subject),
    ...MARKETING,
    ...phrases.map(said),
    ...aroundReady,
  ];

  it("agrees on every subject: the tables, the phrases of every language, the words around them, marketing", () => {
    expect(subjects.length).toBeGreaterThan(600);
    for (const subject of [...subjects, ...numbered]) {
      expect({ subject, got: readDeliveryStatus(subject, null) }).toEqual({
        subject,
        got: readDeliveryStatusUnfiltered(subject, null),
      });
    }
  });

  it("agrees on every phrase read from a body, and with a heading word before it", () => {
    for (const phrase of subjects) {
      const body = `${FILLER}${phrase}. ${FILLER}`;
      expect({ body, got: readDeliveryStatus("Hi", body) }).toEqual({
        body,
        got: readDeliveryStatusUnfiltered("Hi", body),
      });
      const heading = `Delivered: ${phrase}`;
      expect({ heading, got: readDeliveryStatus(heading, null) }).toEqual({
        heading,
        got: readDeliveryStatusUnfiltered(heading, null),
      });
    }
  });

  it("agrees on mixed texts holding phrases of several statuses", () => {
    const mixed = [
      "Your order has shipped. Out for delivery today. Could not be delivered",
      "Your parcel has been delivered and your order has shipped",
      "We'll email you when your order is ready for pickup. It has shipped",
      "When your order is ready for pickup we write: your order is ready for pickup",
    ];
    for (const text of mixed) {
      expect(readDeliveryStatus(null, text)).toBe(
        readDeliveryStatusUnfiltered(null, text),
      );
    }
  });

  it("reads 200 newsletter-sized bodies well inside a generous bound", () => {
    const body = MARKETING.join(" ").repeat(10).slice(0, BODY_READ_CHARS);
    readDeliveryStatus("warm up", body);
    const start = performance.now();
    for (let i = 0; i < 200; i += 1) {
      expect(readDeliveryStatus(`Weekly deals ${i}`, body)).toBeNull();
    }
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
