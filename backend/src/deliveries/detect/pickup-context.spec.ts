import {
  readDeliveryStatus,
  readDeliveryStatusUnfiltered,
} from "./read-delivery-status";

/** docs/specs/pickup-orders.md section 4, "The words around". */

/** The reading of a subject, checked against the unfiltered one. */
function read(subject: string) {
  const status = readDeliveryStatus(subject, null);
  expect(readDeliveryStatusUnfiltered(subject, null)).toBe(status);
  return status;
}

describe("a promise, a condition or a question reads nothing", () => {
  it.each<[string, string]>([
    ["en", "We will email you when your order is available for pickup"],
    ["en", "We'll write when your online order is ready for pickup"],
    ["en", "We'll write when your order is now ready for pickup"],
    ["en", "Come by once the order is ready for pickup"],
    [
      "en",
      "We'll write as soon as your package has arrived at your pickup location",
    ],
    ["en", "We will email you when\nyour order is ready for pickup"],
    ["en", "When your Amazon.ca order no. 123 is ready for pickup we write"],
    ["en", "We'll text you the moment your order is ready for pickup"],
    ["en", "You will receive an email that your order is ready for pickup"],
    ["en", "When your order has been picked up, we'll send a receipt"],
    [
      "de",
      "Wir melden uns, sobald Ihr Paket an den Versanddienstleister übergeben wurde",
    ],
    ["es", "Te avisamos en cuanto tu pedido ha llegado a la tienda"],
    ["es", "Te avisamos una vez que tu paquete está disponible para recoger"],
    [
      "fr",
      "Nous vous écrivons dès que votre commande est disponible en magasin",
    ],
    ["es", "Comprueba si ha llegado a tu punto de recogida"],
    ["es", "Recibirás el aviso de que tu pedido está listo para recoger"],
    ["it", "Riceverai la notifica che il tuo ordine è pronto per il ritiro"],
    [
      "pt",
      "Receberá a confirmação de que o seu pedido está pronto para levantamento",
    ],
    ["fr", "Un message suit dès que votre colis est arrivé en point relais"],
    ["fr", "Lorsqu'elle est prête pour le retrait, nous écrivons"],
    ["hi", "जैसे ही आपका ऑर्डर पिक अप पॉइंट पर पहुंच गया, हम बताएंगे"],
    ["id", "Kami kabari begitu pesanan Anda siap diambil"],
    ["it", "Ti scriviamo quando il tuo ordine è disponibile per il ritiro"],
    ["ja", "受取店舗に到着しましたらお知らせします"],
    ["ja", "「受取準備完了のお知らせ」メールをお待ちください"],
    ["ko", "픽업 준비 완료되면 알려 드립니다"],
    ["nl", "We mailen je zodra je pakket is bezorgd bij een PostNL-punt"],
    ["pl", "Damy znać, jak tylko paczka jest gotowa do odbioru"],
    ["pt", "Avisamos assim que a sua encomenda está pronta para levantamento"],
    ["pt", "Se o seu pedido está pronto para retirada, avisamos"],
    ["ru", "Напишем, когда ваш заказ № 5 готов к выдаче"],
    ["ru", "После того, как вы забрали заказ, оцените нас"],
    ["tr", "Siparişiniz teslim alınmaya hazır olacak"],
    ["uk", "Повідомимо, щойно посилка прибула у відділення"],
    ["vi", "Chúng tôi sẽ báo khi đơn hàng của bạn đã đến điểm nhận hàng"],
    ["zh", "包裹已存入快递柜后,我们会通知您"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });

  it("ends with its clause", () => {
    expect(read("When you arrive, your order is ready for pickup")).toBe(
      "ready_for_pickup",
    );
    expect(read("Haven't been yet? Your order is ready for pickup")).toBe(
      "ready_for_pickup",
    );
  });

  it("reaches a bounded number of words back", () => {
    const words = (count: number) => "word ".repeat(count);
    expect(read(`When ${words(5)}your order is ready for pickup`)).toBeNull();
    expect(read(`When ${words(20)}your order is ready for pickup`)).toBe(
      "ready_for_pickup",
    );
  });

  it.each([
    "Is it true it is ready for pickup?",
    "Your order has been picked up?",
    "¿Has retirado tu compra?",
    "Vous avez récupéré votre commande ?",
    "已取货了吗",
  ])("asked, not told: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a denial or a future reads nothing", () => {
  it.each<[string, string]>([
    ["de", "Ihr Paket wurde noch nicht vom Paketdienst abgeholt"],
    ["de", "Ihr Paket wird morgen vom Paketdienst abgeholt"],
    ["en", "Your order is not ready for pickup"],
    ["en", "Your package has not yet been picked up by the carrier"],
    ["en", "Your package will be picked up by the carrier"],
    ["es", "Tu pedido aún no está listo para recoger"],
    ["es", "Tu pedido aún no ha sido recogido"],
    ["fr", "Votre commande n'est pas prête à être retirée"],
    ["fr", "Votre colis n'a pas encore été pris en charge par le transporteur"],
    ["hi", "आपका ऑर्डर पिकअप के लिए तैयार नहीं है"],
    ["hi", "पिकअप के लिए तैयार नहीं"],
    ["id", "Pesanan Anda belum siap diambil"],
    ["id", "Paket belum diserahkan ke kurir"],
    ["it", "Il tuo ordine non è pronto per il ritiro"],
    ["it", "Il pacco non è ancora stato ritirato dal corriere"],
    ["ja", "受け取り準備ができていません"],
    ["ko", "픽업 준비가 완료되지 않았습니다"],
    ["nl", "Je pakket is niet opgehaald door de vervoerder"],
    ["pl", "Twoje zamówienie nie jest gotowe do odbioru"],
    ["pl", "Przesyłka nie została odebrana przez odbiorcę"],
    ["pt", "O seu pedido ainda não está pronto para retirada"],
    ["pt", "Seu pedido ainda não foi coletado"],
    ["ru", "Ваш заказ ещё не готов к выдаче"],
    ["ru", "Заказ не принят перевозчиком"],
    ["ru", "Ваш заказ скоро будет готов к выдаче"],
    ["tr", "Siparişiniz teslim alınmaya hazır değil"],
    ["uk", "Ваше замовлення ще не готове до видачі"],
    ["uk", "Замовлення не передано перевізнику"],
    ["vi", "Chưa lấy hàng thành công"],
    ["zh", "您的包裹尚未到达自提点"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a carrier who will pick it up makes it ready_to_ship", () => {
  it.each<[string, string]>([
    ["de", "Ihr Paket ist abholbereit für DHL"],
    ["de", "Ihre Bestellung wartet auf Abholung durch DHL"],
    ["en", "Your package is ready for pickup by UPS"],
    ["en", "Your package is ready for pickup by FedEx"],
    ["en", "Your package is ready for pickup by our courier"],
    ["en", "Your package is ready for pickup by the driver"],
    ["en", "Your parcel is waiting to be picked up by the UPS driver"],
    ["en", "Ready for pickup by UPS"],
    ["es", "Tu paquete está listo para ser recogido por SEUR"],
    ["es", "Tu paquete está listo para recoger por el mensajero"],
    ["fr", "Votre colis est prêt à être ramassé par UPS"],
    ["fr", "Votre colis est prêt pour le ramassage par La Poste"],
    ["hi", "आपका पैकेज DHL द्वारा पिकअप के लिए तैयार है"],
    ["id", "Paket Anda siap diambil oleh JNE"],
    ["it", "Il pacco è pronto per essere ritirato da BRT"],
    ["it", "Il pacco è pronto per il ritiro da parte di DHL"],
    ["ko", "택배사 픽업 준비 완료"],
    ["nl", "Je pakket ligt klaar om opgehaald te worden door DHL"],
    ["nl", "Je bestelling ligt klaar voor PostNL"],
    ["pl", "Paczka jest gotowa do odbioru przez DPD"],
    ["pl", "Paczka czeka na odbiór przez InPost"],
    ["pt", "Seu pedido está pronto para retirada pelos Correios"],
    ["pt", "A encomenda está pronta para recolha pela DHL"],
    ["ru", "Заказ готов к выдаче для DHL"],
    ["ru", "Посылка готова к выдаче курьеру"],
    ["tr", "Siparişiniz DHL tarafından teslim alınmaya hazır"],
    ["uk", "Посилка готова до видачі для DHL"],
    ["vi", "Đơn hàng sẵn sàng để lấy bởi GHN"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBe("ready_to_ship");
  });
});

describe("a date, a place, the recipient or who brought it is not such a carrier", () => {
  it.each<[string, string]>([
    ["de", "Ihr Paket ist abholbereit für Sie"],
    ["de", "Ihr Paket ist abholbereit bei DHL"],
    ["en", "Your order is ready for pickup by December 30"],
    ["en", "Your order is ready for pickup by the recipient"],
    ["en", "Your order is ready for pickup by Friday at FedEx Office"],
    ["en", "Your package has been delivered to your pickup point by UPS"],
    ["es", "Tu pedido está listo para recoger por la tarde"],
    ["es", "Tu paquete ha sido entregado en tu punto de recogida por SEUR"],
    ["fr", "Votre colis est prêt à être retiré par le destinataire"],
    ["fr", "Votre colis a été livré en point relais par Chronopost"],
    ["hi", "आपका ऑर्डर आपके द्वारा पिकअप के लिए तैयार है"],
    ["id", "Paket Anda siap diambil di JNE"],
    ["it", "Il tuo ordine è pronto per il ritiro da lunedì"],
    ["nl", "Je pakket is bezorgd bij een PostNL-punt door PostNL"],
    ["pl", "Paczka jest gotowa do odbioru przez 7 dni"],
    ["pl", "Paczka jest gotowa do odbioru przez odbiorcę"],
    ["pt", "Seu pedido está pronto para retirada pelo cliente"],
    ["ru", "Заказ готов к выдаче в DHL"],
    ["tr", "Kargonuz alıcı tarafından teslim alınmaya hazır"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });
});

describe("a wait, or a day with no order named, reads nothing", () => {
  it.each<[string, string]>([
    ["de", "Abholbereit im Markt in 2 Stunden"],
    ["en", "Order now, ready for pickup today"],
    ["en", "Ready for pickup in 2 hours"],
    ["en", "Ready for pickup in store in 2h"],
    ["en", "Ready for pickup in as little as 1 hour"],
    ["en", "[Shop] Ready for pickup today"],
    ["en", "Your order is ready for pickup in 2 hours"],
    ["es", "Listo para recoger en menos de 2 horas"],
    ["fr", "Prêt pour le retrait en magasin en 2h"],
    ["id", "Pesanan siap diambil dalam 2 jam"],
    ["it", "Pronto per il ritiro oggi"],
    ["nl", "Klaar om op te halen in de winkel vandaag"],
    ["pl", "Zamówienie gotowe do odbioru w ciągu 2 godzin"],
    ["pt", "Pronto para retirada em até 2 horas"],
    ["ru", "Ваш заказ готов к выдаче через 2 часа"],
    ["ru", "Готов к выдаче сегодня"],
    ["uk", "Готове до видачі сьогодні"],
    ["vi", "Đơn hàng sẵn sàng để nhận trong 2 giờ"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a real notice stands", () => {
  it.each<[string, string]>([
    ["de", "Abholbereit in Ihrer Filiale: Bestellung 12"],
    ["de", "Ihre Bestellung ist abholbereit in 10115 Berlin"],
    ["en", "Ready for pickup in store: order 1234"],
    ["en", "Your order ready for pickup today"],
    ["en", "Your package is ready for pickup until tomorrow"],
    ["es", "Listo para recoger en tienda: pedido 12"],
    ["es", "Tu pedido no. 123 está listo para recoger"],
    ["fr", "Prêt pour le retrait en magasin : commande 12"],
    ["id", "Saat ini pesanan Anda siap diambil"],
    ["it", "Il tuo ordine è pronto per il ritiro entro il 30 dicembre"],
    ["nl", "Klaar om op te halen in de winkel: bestelling 12"],
    ["pl", "Zamówienie gotowe do odbioru w sklepie"],
    [
      "pt",
      "A encomenda já se encontra na loja e está pronta para levantamento",
    ],
    ["ru", "Ваш заказ готов к выдаче сегодня"],
    ["uk", "Ваше замовлення готове до видачі сьогодні"],
    ["en", "If you can't make it, no problem: your order is ready for pickup"],
    ["en", "Your order is ready for pickup. If you can't make it, call us"],
    ["en", "Your order is ready for pickup - when can you come?"],
    ["en", "Your order is ready for pickup\nWhat do I need to bring?"],
    ["en", "Call us if you need help\n\nYour order is ready for pickup"],
  ])("%s: %s", (_language, text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });
});

describe('an "and" ends what a negation reaches', () => {
  it.each([
    "Your package was not delivered and is ready for pickup at the post office",
    "Ihr Paket konnte nicht zugestellt werden und liegt zur Abholung bereit",
    "Je pakket is niet bezorgd en ligt klaar bij het PostNL-punt",
    "Tu paquete no fue entregado y está listo para recoger",
    "Votre colis n'a pas pu être livré et est prêt à être retiré",
    "Il pacco non è stato consegnato ed è pronto per il ritiro",
    "O pacote não foi entregue e está pronto para retirada",
    "Paczka nie została doręczona i jest gotowa do odbioru",
    "Посылка не доставлена, но ваша посылка готова к выдаче",
    "Посилку не доставлено, але посилка готова до видачі",
    "Paket tidak terkirim dan paket Anda siap diambil",
    "Your order was not shipped but is ready for pickup",
  ])("ready, though not delivered: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Your order is not packed or ready for pickup by the carrier",
    "Ihr Paket wurde noch nicht vom Paketdienst abgeholt",
  ])("still denied: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("how long it is kept is not how long it takes", () => {
  it.each([
    "Your order is ready for pickup within 7 days",
    "Twoja paczka czeka na odbiór w ciągu 48 godzin",
    "Заказ готов к выдаче через постамат",
    "Замовлення готове до видачі через поштомат",
    "Your order is waiting to be picked up within 48 hours",
    "Ihre Bestellung ist abholbereit innerhalb von 7 Tagen",
    "Votre commande est prête à être retirée dans les 7 jours",
    "Tu pedido está listo para recoger dentro de 7 días",
    "Il tuo ordine è pronto per il ritiro entro 7 giorni",
    "Paczka jest gotowa do odbioru w ciągu 3 dni",
    "Seu pedido está pronto para retirada em até 7 dias",
    "Je bestelling is klaar om opgehaald te worden binnen 7 dagen",
  ])("ready: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Ready for pickup within 2 hours",
    "Gotowe do odbioru w ciągu 2 godzin",
    "Готов к выдаче через час",
    "Готове до видачі через 2 години",
    "Ready for pickup within an hour",
    "Ready for pickup in 2 days",
  ])("not ready yet: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("what follows is one word, on the same line", () => {
  it.each([
    "픽업 준비 완료\n전화번호: 02-123-4567",
    "픽업 준비 완료 전화번호: 02-123-4567",
    "픽업 준비 완료 시청점",
    "包裹已存入快递柜\n时间:2026-12-24",
    "包裹已存入快递柜时间:2026-12-24",
    "受取準備が完了しました\n後日ご来店ください",
    "受取準備が完了しました 後日ご来店ください",
    "Your order is ready for pickup\n\nIn just a few steps you can collect it",
    "Your order is ready for pickup\nWithin 2 hours of arrival call us",
    "Your package is ready for pickup\nby UPS",
  ])("ready: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "您的快递已揽收 后续物流信息请关注",
    "您的快递已揽收后续物流信息请关注",
  ])("picked up: %s", (text) => {
    expect(read(text)).toBe("picked_up");
  });

  it.each([
    "픽업 준비 완료 시 알림을 보내드립니다",
    "包裹已存入快递柜后,我们会通知您",
    "受取準備が完了しましたらお知らせします",
    "집하 완료 후 안내드립니다",
    "पिकअप के लिए तैयार होने पर बताएंगे",
  ])("not yet: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe('a word that is both "as soon as" and "just"', () => {
  it.each([
    "Il tuo ordine è appena arrivato in negozio ed è pronto per il ritiro",
    "Ваше замовлення щойно прибуло і готове до видачі",
    "Tu pedido apenas llegó y está listo para recoger",
  ])("just: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Ti scriviamo appena il tuo ordine è pronto per il ritiro",
    "Ti scriviamo non appena è pronto per il ritiro",
    "Ti scriviamo appena l'ordine è pronto per il ritiro",
  ])("as soon as: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a comma ends a promise only before a new subject", () => {
  it.each([
    "As soon as your order has been picked, packed and is ready for pickup, we'll email you",
    "We'll email you when your order #1234, placed on December 24, is ready for pickup",
    "We'll email you when your order, #1234, is ready for pickup",
    "Te avisaremos cuando tu pedido 1234, realizado el 24 de diciembre, está listo para recoger",
    "Nous vous écrirons quand votre commande 1234, passée le 24 décembre, est prête à être retirée",
    "Ti scriviamo quando il tuo ordine 1234, del 24 dicembre, è pronto per il ritiro",
    "Avisamos quando o seu pedido 1234, feito a 24 de dezembro, está pronto para retirada",
    "Napiszemy, gdy zamówienie 1234, złożone 24 grudnia, jest gotowe do odbioru",
    "Напишем, когда заказ 1234, оформленный 24 декабря, готов к выдаче",
  ])("one promise: %s", (text) => {
    expect(read(text)).toBeNull();
  });

  it.each([
    "If you can't make it, no problem: your order is ready for pickup",
    "If you're nearby, your order has arrived and is ready for pickup",
    "If you're nearby, it's ready for pickup!",
    "Your order, #1234, is ready for pickup",
    "Your order #1234, placed on December 24, is ready for pickup",
    "Hi Sam, great news, your order is ready for pickup",
    "Si estás cerca, tu pedido ha llegado y está listo para recoger",
  ])("ready: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });
});

describe("told to wait for the email", () => {
  it.each([
    "Please wait for our email saying your order is ready for pickup before coming to the store.",
    'Please wait for our "Your order is ready for pickup" email before coming to the store.',
    "Please wait for our “Your order is ready for pickup” e-mail.",
    'Look for the "Your order is ready for pickup" email',
    "Bitte warten Sie auf unsere E-Mail „Ihre Bestellung ist abholbereit“, bevor Sie kommen",
    "Unsere „Ihre Bestellung ist abholbereit“-E-Mail folgt",
    "Attendez notre e-mail « votre commande est prête à être retirée »",
    "Espera nuestro correo «tu pedido está listo para recoger»",
    "Attendi la nostra e-mail «il tuo ordine è pronto per il ritiro»",
    "Wacht op onze e-mail 'je bestelling ligt klaar'",
    'Aguarde o nosso e-mail "o seu pedido está pronto para retirada"',
    "Poczekaj na wiadomość „zamówienie jest gotowe do odbioru”",
    "Дождитесь письма «ваш заказ готов к выдаче»",
    "Дочекайтеся листа «ваше замовлення готове до видачі»",
    'Tunggu email "pesanan Anda siap diambil"',
    'Hãy chờ email "đơn hàng của bạn đã sẵn sàng để nhận"',
    '"Siparişiniz teslim alınmaya hazır" e-postasını bekleyin',
    '"픽업 준비 완료" 문자를 기다려 주세요',
    "请等待“您的订单已可取货”的邮件",
    "「受取準備完了のお知らせ」メールをお待ちください",
    '"आपका ऑर्डर पिकअप के लिए तैयार है" ईमेल का इंतज़ार करें',
  ])("no email yet: %s", (text) => {
    expect(read(text)).toBeNull();
  });

  it.each([
    "Je bestelling wacht op je: je bestelling ligt klaar in de winkel",
    "Tu pedido te espera en la tienda y está listo para recoger",
    "Il tuo ordine ti attende ed è pronto per il ritiro",
    "Votre commande vous attend en magasin",
  ])("the order waits, not the reader: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });
});

describe("who carries it", () => {
  it.each([
    "Tu paquete llegó a tu punto de recogida por SEUR",
    "O seu pacote chegou ao ponto de recolha pela DHL",
    "Il pacco è arrivato al punto di ritiro da BRT",
    "Je pakket is afgeleverd bij een PostNL-punt door PostNL",
    "Twoja paczka została dostarczona do paczkomatu przez InPost",
    "Your order is waiting for you at the store",
  ])("brought it: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Your order is ready for pickup by the carrier",
    "Shipment 123 ready for pickup by the carrier",
    "Ready for carrier pickup",
    "Paczka gotowa do odbioru przez kuriera",
    "Gotowe do odbioru przez kuriera",
    "Abholbereit für den Paketdienst",
    "Listo para recoger por el transportista",
    "Prêt pour le ramassage par le transporteur",
    "Pronto per il ritiro da parte del corriere",
    "Your order #12 is available for pickup by UPS",
    "Pacco pronto per essere ritirato dal corriere",
  ])("will pick it up: %s", (text) => {
    expect(read(text)).toBe("ready_to_ship");
  });

  it.each([
    "Your order is not ready for pickup by the carrier",
    "We will email you when your order is ready for pickup by the carrier",
    "Your order is not ready for carrier pickup",
    "Ihre Sendung ist noch nicht abholbereit für den Kurier",
    "Te avisamos cuando tu paquete está listo para ser recogido por el transportista",
    "Votre colis n'est pas prêt à être ramassé par le transporteur",
    "Il pacco non è pronto per essere ritirato dal corriere",
    "Paczka nie jest gotowa do odbioru przez kuriera",
    "Je pakket is niet klaar om opgehaald te worden door de vervoerder",
    "Siparişiniz kurye tarafından teslim alınmaya hazır değil",
    "Siparişiniz kurye tarafından teslim alınmaya hazır olduğunda yazarız",
    "जब आपका पैकेज DHL द्वारा पिकअप के लिए तैयार है, हम बताएंगे",
    "택배사 픽업 준비 완료 시 알림",
    "Paquete listo para ser recogido por el transportista",
    "Votre colis doit être pris en charge par le transporteur",
  ])("will, once it is ready: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("where a line of the body ends its clause", () => {
  it.each<[string, string, string | null]>([
    [
      "a short line above a capital does",
      "Call us if you need help\nYour order is ready for pickup",
      "ready_for_pickup",
    ],
    [
      "in any language with capitals",
      "Écrivez-nous si besoin\r\nVotre commande est prête pour le retrait",
      "ready_for_pickup",
    ],
    [
      "a line that goes on below does not",
      "We'll let you know when\nyour order is ready for pickup",
      null,
    ],
    [
      "a wrapped line does not, though a name comes next",
      "Thank you for shopping with us at the store. We will email you when\nYour Best Buy order is ready for pickup",
      null,
    ],
  ])("%s", (_case, body, expected) => {
    expect(readDeliveryStatus(null, body)).toBe(expected);
    expect(readDeliveryStatusUnfiltered(null, body)).toBe(expected);
  });
});

describe("Dutch: klaar for anything but the pickup is not ready for it", () => {
  it.each([
    ["Je bestelling staat klaar voor bezorging", null],
    ["Uw bestelling staat klaar voor levering", null],
    ["Je pakket ligt klaar voor transport", null],
    ["Je bestelling staat klaar om bezorgd te worden", null],
    ["Je bestelling staat klaar voor verzending", "ready_to_ship"],
    ["Je bestelling ligt klaar voor je", "ready_for_pickup"],
    ["Je bestelling ligt klaar voor afhaling", "ready_for_pickup"],
    ["Je pakket ligt klaar om opgehaald te worden", "ready_for_pickup"],
  ])("%s -> %s", (text, expected) => {
    expect(read(text)).toBe(expected);
  });
});

describe("the two earliest statuses do not read the words around them", () => {
  it.each([
    ["Once your order has shipped, we'll write", null],
    ["When your parcel is out for delivery we write", null],
    ["If your order has arrived, tell us", null],
    ["Has your order been placed? Order confirmed?", "order_received"],
    ["Once the label created", "ready_to_ship"],
  ])("%s -> %s", (text, expected) => {
    expect(read(text)).toBe(expected);
  });
});
