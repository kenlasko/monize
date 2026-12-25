import type { DeliveryStatus } from "../delivery-status";
import { DELIVERY_LANGUAGES } from "./phrases";
import {
  BODY_READ_CHARS,
  readDeliveryStatus,
  readDeliveryStatusUnfiltered,
} from "./read-delivery-status";

/**
 * docs/specs/pickup-orders.md section 4, "The words around", for the shipping
 * statuses: `in_transit`, `out_for_delivery` and `delivered`.
 */

/** The reading of a body under a subject that says nothing, checked against the unfiltered one. */
function read(body: string) {
  const status = readDeliveryStatus("Order #1234", body);
  expect(readDeliveryStatusUnfiltered("Order #1234", body)).toBe(status);
  return status;
}

const EVERY_LANGUAGE = DELIVERY_LANGUAGES.map(({ code }) => code).sort();

const languagesOf = (rows: readonly (readonly [string, string])[]) =>
  [...new Set(rows.map(([language]) => language))].sort();

describe("a promise to email later", () => {
  it.each<[string, string, DeliveryStatus | null]>([
    [
      "Your Acme order #1234",
      "Thanks for your order! We'll email you when your order has shipped.",
      "order_received",
    ],
    [
      "Your Acme order #1234",
      "Thanks for your order! We'll notify you when your package has been delivered.",
      "order_received",
    ],
    ["Order #1234", "Once your order has been delivered, leave a review", null],
    ["Order #1234", "We'll text you when it is out for delivery", null],
  ])("%s / %s -> %s", (subject, body, expected) => {
    expect(readDeliveryStatus(subject, body)).toBe(expected);
    expect(readDeliveryStatusUnfiltered(subject, body)).toBe(expected);
  });

  const SHIPPED: [string, string][] = [
    ["de", "Wir melden uns, sobald Ihre Bestellung versandt wurde"],
    ["de", "Sie erhalten eine E-Mail, sobald Ihr Paket unterwegs zu Ihnen ist"],
    ["en", "We'll email you when your order has shipped"],
    ["en", "As soon as your items are on their way, you'll hear from us"],
    ["es", "Te avisaremos cuando tu pedido ha sido enviado"],
    ["es", "En cuanto tu pedido esté en camino, te escribimos"],
    ["fr", "Nous vous écrirons dès que votre commande a été expédiée"],
    ["fr", "Vous recevrez un e-mail lorsque votre colis est en route"],
    ["hi", "जैसे ही आपका ऑर्डर शिप हो गया, हम आपको बताएंगे"],
    ["id", "Kami akan mengabari Anda setelah pesanan telah dikirim"],
    ["it", "Ti scriveremo non appena il tuo ordine è stato spedito"],
    ["it", "Ti avviseremo quando il pacco sarà in transito"],
    ["ja", "商品を発送しましたらメールでお知らせします"],
    ["ja", "発送完了後にメールをお送りします"],
    ["ko", "배송이 시작되면 알려 드립니다"],
    ["ko", "발송 완료 시 문자를 보내드립니다"],
    ["nl", "We mailen je zodra je bestelling is verzonden"],
    ["pl", "Powiadomimy Cię, gdy paczka będzie w drodze"],
    ["pl", "Napiszemy, jak tylko zamówienie zostało wysłane"],
    ["pt", "Avisaremos assim que o seu pedido foi enviado"],
    ["pt", "Você receberá um e-mail quando o pedido estiver a caminho"],
    ["ru", "Мы напишем, как только ваш заказ отправлен"],
    ["ru", "Сообщим, когда посылка будет в пути"],
    ["tr", "Siparişiniz kargoya verildiğinde size haber vereceğiz"],
    ["tr", "Siparişiniz yolda olduğunda size haber vereceğiz"],
    ["uk", "Повідомимо, щойно ваше замовлення відправлено"],
    ["uk", "Напишемо, коли посилка буде в дорозі"],
    ["vi", "Chúng tôi sẽ báo cho bạn khi đơn hàng đã được gửi đi"],
    ["zh", "订单已发货后，我们会通知您"],
    ["zh", "當訂單已出貨，我們會通知您"],
  ];

  const DELIVERED: [string, string][] = [
    ["de", "Sobald Ihr Paket zugestellt wurde, erhalten Sie eine E-Mail"],
    ["de", "Nachdem es erfolgreich zugestellt wurde, bewerten Sie uns"],
    ["en", "Once your order has been delivered, leave a review"],
    ["en", "After your parcel has arrived, tell us how it went"],
    ["es", "Cuando tu paquete ha sido entregado, deja una reseña"],
    ["es", "Una vez que tu pedido ha llegado, cuéntanos qué tal"],
    ["fr", "Une fois que votre colis a été livré, donnez votre avis"],
    ["fr", "Dès qu'il est arrivé, laissez un avis"],
    ["hi", "जब आपका ऑर्डर डिलीवर हो गया, तो रिव्यू दें"],
    ["id", "Setelah paket telah diterima, beri ulasan"],
    ["it", "Quando il pacco è stato consegnato, lascia una recensione"],
    ["ja", "配達完了後にレビューをお願いします"],
    ["ja", "お届けしましたらレビューをお願いします"],
    ["ja", "配達完了したらレビューをお願いします"],
    ["ko", "배송 완료 후 리뷰를 남겨 주세요"],
    ["ko", "배송 완료된 후 리뷰를 남겨 주세요"],
    ["nl", "Zodra je pakket is bezorgd, laat een review achter"],
    ["pl", "Gdy przesyłka została doręczona, wystaw opinię"],
    ["pt", "Depois que o pedido foi entregue, deixe uma avaliação"],
    ["ru", "Когда заказ доставлен, оставьте отзыв"],
    ["tr", "Siparişiniz teslim edildiğinde yorum yazın"],
    ["tr", "Kargonuz teslim edildi ise yorum yazın"],
    ["uk", "Після того, як посилку отримано, залиште відгук"],
    ["vi", "Sau khi đơn hàng đã được giao, hãy đánh giá"],
    ["zh", "包裹已签收后请评价"],
    ["zh", "當包裹已送達，請評價"],
  ];

  const OUT_FOR_DELIVERY: [string, string][] = [
    ["de", "Sobald Ihr Paket in Zustellung ist, schreiben wir"],
    ["en", "We'll let you know when your parcel is out for delivery"],
    ["es", "Te avisamos cuando tu pedido está en reparto"],
    ["fr", "Un SMS part dès que votre colis est en cours de livraison"],
    ["hi", "डिलीवरी के लिए निकलने पर हम बताएंगे"],
    ["it", "Ti scriviamo quando il pacco è in consegna"],
    ["pt", "Avisamos quando o pedido saiu para entrega"],
    ["ru", "Напишем, когда заказ передан курьеру"],
    ["vi", "Chúng tôi sẽ nhắn khi đơn hàng đang được giao"],
    ["zh", "如果包裹派送中，我们会通知您"],
  ];

  it("a shipped and a delivered one stand here for every language", () => {
    expect(languagesOf(SHIPPED)).toEqual(EVERY_LANGUAGE);
    expect(languagesOf(DELIVERED)).toEqual(EVERY_LANGUAGE);
  });

  it.each(SHIPPED)("%s, shipped: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });

  it.each(DELIVERED)("%s, delivered: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });

  it.each(OUT_FOR_DELIVERY)("%s, out for delivery: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a promise that lists the stages", () => {
  it.each([
    "We'll email you when your order has shipped, is out for delivery and has been delivered.",
    "We'll text you when your parcel is in transit, out for delivery and has been delivered",
    "We'll email you once your order is packed, out for delivery or delivered",
    "Nous vous écrirons quand votre commande est en route, en cours de livraison et a été livrée",
    "Te avisaremos cuando tu pedido ha sido enviado, está en reparto y ha sido entregado",
    "Ti scriveremo quando il tuo ordine è stato spedito, è in consegna ed è stato consegnato",
    "Avisaremos quando o seu pedido foi enviado, saiu para entrega e foi entregue",
    "We mailen je zodra je bestelling is verzonden, in bezorging is en is bezorgd",
    "Napiszemy, gdy paczka została wysłana, jest w doręczeniu i została doręczona",
    "Напишем, когда заказ отправлен, передан курьеру и был доставлен",
    "Напишемо, коли замовлення відправлено, передано кур'єру і успішно доставлено",
  ])("reads nothing: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a shipping email still to come", () => {
  it.each([
    "You will receive a shipping confirmation with your tracking number",
    "Expect a shipping confirmation within two days",
    "We'll email your shipping confirmation tomorrow",
    "A shipping confirmation will be sent to you",
    "A shipping confirmation email will follow",
    "Wait for the “Your order has shipped” email",
    "Sie erhalten in Kürze eine Versandbestätigung per E-Mail",
    "Die Trackingnummer steht in der Versandbestätigung",
    "Je krijgt nog een verzendbevestiging",
    "発送完了メールをお送りします",
    "発送のお知らせをお待ちください",
    "Eine Versandbestätigung folgt",
    "Wir senden Ihnen eine Versandbestätigung per E-Mail",
    "Wir schicken dir eine Versandbestätigung, sobald dein Paket unterwegs ist",
    "Danach senden wir Ihnen eine Versandbestätigung",
    "Sie erhalten von uns noch eine Versandbestätigung",
    "We sturen je een verzendbevestiging per e-mail",
    "Daarna sturen we u een verzendbevestiging",
    "発送完了のご連絡をお待ちください",
    "배송 완료 안내를 기다려 주세요",
    "배송 시작 안내를 보내드립니다",
    "Recibirás la confirmación de que tu pedido ha sido enviado",
    "Riceverai la conferma che il tuo ordine è stato spedito",
    "Receberá a confirmação de que o seu pedido foi enviado",
    "U ontvangt bericht dat uw bestelling is verzonden",
    "発送のお知らせメールをお送りいたします",
    "배송 시작 안내 문자를 보내드립니다",
    "发货后您会收到“已发货”通知",
  ])("reads nothing: %s", (text) => {
    expect(read(text)).toBeNull();
  });

  it.each([
    "Shipping confirmation for order 12",
    "This is a shipping confirmation for your order",
    "Dies ist eine Versandbestätigung für Ihre Bestellung",
    "Hierbij de verzendbevestiging van je bestelling",
    "商品発送のお知らせをお送りいたします",
    "Ihre Versandbestätigung",
    "Verzendbevestiging van je bestelling",
    "発送完了のお知らせ",
  ])("is not one that came: %s", (text) => {
    expect(read(text)).toBe("in_transit");
  });
});

describe("a future or a condition", () => {
  it.each([
    "Your order will be on its way soon",
    "Your order will soon be on its way",
    "Your parcel is not out for delivery yet",
    "Votre colis devrait être en cours de livraison demain",
    "Votre colis devrait être en transit demain",
    "Has it arrived? Is your order on its way?",
    "If we are unable to deliver, we leave a card",
    "In case your package has been delivered to a neighbour, ask there",
    "Sollten Sie nicht angetroffen werden, hinterlassen wir eine Karte",
    "Tu pedido estará en camino mañana",
    "O pedido estará a caminho amanhã",
    "배송 중에는 취소할 수 없습니다",
    "상품이 배송 중이면 취소할 수 없습니다",
    "배송 완료했을 때 알려 드립니다",
    "商品が配達中になりましたらお知らせします",
    "ご不在時には不在票をお入れします",
    "ऑर्डर डिलीवर हो गया तो रिव्यू दें",
    "待包裹已签收，即可评价",
    "等您的包裹已送达，请评价",
    "待訂單已出貨，我們會通知您",
    "ご不在の場合は不在票をお入れします",
    "本日中の配達完了予定です",
  ])("reads nothing: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a real report stands", () => {
  it.each<[string, DeliveryStatus]>([
    [
      "Your order has shipped. We'll email you when it has been delivered",
      "in_transit",
    ],
    [
      "If you were out, your parcel has been delivered to a neighbour",
      "delivered",
    ],
    ["If you were out, it was delivered to a neighbour", "delivered"],
    ["If you were out, your delivery has arrived", "delivered"],
    ["배송 완료 안내를 드립니다", "delivered"],
    ["발송 완료 안내를 드립니다", "in_transit"],
    ["배송 시작 안내를 드립니다", "in_transit"],
    ["ご不在時に配達に伺いました", "in_transit"],
    ["ご不在の際にお伺いしました", "in_transit"],
    ["When you get home, look outside: it has been delivered", "delivered"],
    ["Your order has shipped!\nQuestions? Write to us", "in_transit"],
    ["Your parcel has been delivered, how did we do?", "delivered"],
    ["You'll receive it soon, your order is on its way", "in_transit"],
    ["Your order has shipped www.example.com/track?id=a1", "in_transit"],
    ["Your order has shipped www.example.com/track?order=a1", "in_transit"],
    [
      "You'll receive your package today as it is out for delivery",
      "out_for_delivery",
    ],
    ["You'll get your order tomorrow, now in transit", "in_transit"],
    ["Vous recevrez votre colis demain, déjà en transit", "in_transit"],
    ["Вы получите посылку завтра, уже в пути", "in_transit"],
    ["Ви отримаєте посилку завтра, вже в дорозі", "in_transit"],
    ["After careful packing, we have shipped your order", "in_transit"],
    ["When we tried to deliver today, we missed you", "in_transit"],
    ["When our driver called, we were unable to deliver", "in_transit"],
    ["Your package will be arriving today", "out_for_delivery"],
    ["Ihr Paket wird in das Zustellfahrzeug geladen", "out_for_delivery"],
    [
      "Falls Sie nicht da waren, Ihr Paket wurde zugestellt beim Nachbarn",
      "delivered",
    ],
    ["Tu pedido nº A1234 ha sido enviado", "in_transit"],
    ["Recibirás tu pedido pronto, ya está en camino", "in_transit"],
    ["Si no estabas, tu paquete ha sido entregado a un vecino", "delivered"],
    ["Votre colis vient d'être mis en livraison", "out_for_delivery"],
    ["S'il vous plaît notez que votre commande a été expédiée", "in_transit"],
    ["Si vous étiez absent, votre colis a été livré à un voisin", "delivered"],
    ["Riceverai il pacco domani, è già in transito", "in_transit"],
    ["Il tuo pacco è appena partito ed è in viaggio", "in_transit"],
    ["Receberá o pedido em breve, já está a caminho", "in_transit"],
    ["Je ontvangt je pakket morgen, het is onderweg", "in_transit"],
    ["Otrzymasz paczkę jutro, jest już w drodze", "in_transit"],
    [
      "Jeśli nie było Cię w domu, paczka została doręczona sąsiadowi",
      "delivered",
    ],
    ["Если вас не было дома, заказ доставлен соседу", "delivered"],
    ["Đơn hàng của bạn sẽ được giao hôm nay", "out_for_delivery"],
    ["고객님의 상품이 배송 중에 있습니다", "in_transit"],
    ["本日お届け予定です", "out_for_delivery"],
    ["配達完了時刻: 12:30", "delivered"],
    ["您当前的包裹已签收", "delivered"],
    ["衣服等商品已发货", "in_transit"],
    ["您的包裹已签收 时间:2026-12-24", "delivered"],
  ])("%s -> %s", (text, expected) => {
    expect(read(text)).toBe(expected);
  });

  it("in the subject, whatever the body promises", () => {
    expect(
      readDeliveryStatus(
        "Your order has shipped",
        "We'll email you when it has been delivered.",
      ),
    ).toBe("in_transit");
  });

  it("a heading word is read with the words around it too", () => {
    expect(readDeliveryStatus("Delivered: your package", null)).toBe(
      "delivered",
    );
    expect(readDeliveryStatus("Delivered?", null)).toBeNull();
  });
});

describe("a future that names today is out for delivery", () => {
  it.each([
    "Your package will be out for delivery today",
    "Your package should be out for delivery today",
    "Your package should be arriving today",
    "Il tuo pacco sarà in consegna oggi",
    "Il tuo pacco dovrebbe essere in consegna oggi",
    "Tu paquete estará en reparto hoy",
    "O seu pedido estará em rota de entrega hoje",
    "Votre colis sera en cours de livraison aujourd'hui",
    "Ваш заказ будет передан курьеру сегодня",
    "Ваше замовлення буде передано кур'єру сьогодні",
    "आपका ऑर्डर आज डिलीवरी के लिए निकलेगा",
  ])("%s", (text) => {
    expect(read(text)).toBe("out_for_delivery");
  });

  it("but not in a promise, nor without the day", () => {
    expect(
      read("We'll text you if your package will be out for delivery today"),
    ).toBeNull();
    expect(read("Your package will be out for delivery")).toBeNull();
  });
});

describe('a failed delivery is not denied by a "not" before it', () => {
  it.each([
    "You were not home when we attempted delivery",
    "Leider wird das Paket heute nicht zugestellt",
    "Es gab einen nicht erfolgreichen Zustellversuch",
    "Je pakket wordt vandaag niet bezorgd",
    "Nie udała się próba doręczenia",
    "Не удалась попытка доставки",
    "Не вдалася спроба доставки",
  ])("%s", (text) => {
    expect(read(text)).toBe("in_transit");
  });
});

describe("reading the words around", () => {
  it("200 bodies full of promises stay well inside a generous bound", () => {
    const body = [
      "We'll email you when your order has shipped, and once more when it is out for delivery.",
      "Once your order has been delivered, leave a review.",
      "Nous vous écrirons dès que votre commande a été expédiée.",
      "Zodra je pakket is bezorgd, laat een review achter.",
    ]
      .join(" ")
      .repeat(10)
      .slice(0, BODY_READ_CHARS);
    readDeliveryStatus("warm up", body);
    const start = performance.now();
    for (let i = 0; i < 200; i += 1) {
      expect(readDeliveryStatus(`Order ${i}`, body)).toBeNull();
    }
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
