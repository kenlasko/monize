import type { DeliveryStatus } from "../delivery-status";
import { DELIVERY_LANGUAGES } from "./phrases";
import { BODY_READ_CHARS, readDeliveryStatus } from "./read-delivery-status";

const subjectOnly = (subject: string) => readDeliveryStatus(subject, null);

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
