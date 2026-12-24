import {
  readDeliveryStatus,
  readDeliveryStatusUnfiltered,
} from "./read-delivery-status";

/** docs/specs/pickup-orders.md section 4: how the pickup phrases are worded. */

/** The reading of a subject, checked against the unfiltered one. */
function read(subject: string) {
  const status = readDeliveryStatus(subject, null);
  expect(readDeliveryStatusUnfiltered(subject, null)).toBe(status);
  return status;
}

describe("an order number between the noun and the verb", () => {
  it.each([
    "Your order #123 is ready to pick up",
    "Your order 12345 is available for pickup",
    "Your order (#12-345) is now ready to collect",
    "Order no. A-12 is available for pickup",
    "Ihre Bestellung Nr. 123 wartet auf Abholung",
    "Tu pedido nº 123 está disponible para recoger",
    "Tu pedido 123 está listo para retirar",
    "Votre commande n° 123 est disponible en magasin",
    "Votre colis 123 est disponible au bureau de poste",
    "Il tuo ordine n. 123 è disponibile per il ritiro",
    "Je bestelling 123 ligt klaar",
    "Je pakket #123 kan worden opgehaald",
    "Paczka nr 123 czeka na odbiór",
    "Seu pedido #123 está disponível para retirada",
    "Заказ № 123 ждёт вас в пункте выдачи",
    "Посылка 123 готова к выдаче",
    "Посилка № 123 готова до видачі",
    "Siparişiniz #123 teslim alınmaya hazır",
    "Đơn hàng #123 của bạn đã sẵn sàng để nhận",
    "Pesanan #123 siap diambil",
    "Pesanan Anda #123 siap diambil",
  ])("ready: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Your order #123 has been collected",
    "Tu pedido 123 ha sido retirado",
    "Votre commande n° 123 a été retirée",
    "Il tuo ordine 123 è stato ritirato",
    "Seu pedido 123 foi retirado",
    "Twoja paczka 123 została odebrana",
    "Заказ № 123 выдан",
    "Замовлення № 123 видано",
    "Siparişiniz 123 teslim alındı",
    "Pesanan 123 telah diambil",
    "Đơn hàng 123 đã được lấy",
  ])("picked up by somebody: %s", (text) => {
    expect(read(text)).toBe("picked_up");
  });

  it.each(["Заказ № 123 выдан получателю"])(
    "picked up by the person: %s",
    (text) => {
      expect(read(text)).toBe("collected");
    },
  );

  it.each([
    "Your order from Shop 12 Ltd is ready to pick up",
    "Order today is available for pickup",
  ])("no other words may stand there: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("left at a locker, a post office or a store", () => {
  it.each([
    "Your package has been delivered to an Amazon Locker",
    "Your order was delivered to the post office",
    "Your order has arrived at the store",
    "Tu pedido ha llegado a tu tienda",
    "Votre colis a été livré en bureau de poste",
    "Je pakket is bezorgd bij een pakketautomaat",
    "Ihr Paket wurde an eine Packstation geliefert",
    "Ihr Paket wurde in die Postfiliale geliefert",
    "Ihre Bestellung ist in Ihrer Filiale angekommen",
    "Tu paquete ha sido entregado en la oficina de correos",
    "Tu paquete ha sido entregado en una taquilla",
    "Votre colis a été livré en consigne",
    "Votre commande est arrivée au magasin",
    "Il tuo pacco è stato consegnato all'ufficio postale",
    "Il pacco è stato consegnato in un locker",
    "Il tuo ordine è arrivato in negozio",
    "Je pakket is bezorgd op het postkantoor",
    "Je bestelling is aangekomen in de winkel",
    "Twoja przesyłka została dostarczona do paczkomatu",
    "Zamówienie zostało dostarczone do sklepu",
    "A sua encomenda foi entregue na estação dos correios",
    "O seu pedido chegou à loja",
    "Заказ доставлен в магазин",
    "Ваша посылка доставлена в постамат",
    "Замовлення доставлено у поштомат",
    "Siparişiniz mağazaya teslim edildi",
    "Paket Anda telah sampai di loker",
    "Đơn hàng của bạn đã được giao đến tủ khóa",
    "आपका ऑर्डर स्टोर पर पहुंच गया",
    "आपका पैकेज लॉकर में डिलीवर कर दिया गया",
    "商品をロッカーにお届けしました",
    "상품이 편의점에 배송 완료되었습니다",
    "您的包裹已送达快递柜",
  ])("waits for the person: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Your package has been delivered to your door",
    "Your order was delivered",
    "Votre colis a été livré",
    "Tu pedido ha llegado",
    "Je pakket is bezorgd",
    "New arrivals have arrived in store",
  ])("brought to the door, or a collection new in the store: %s", (text) => {
    expect(read(text)).toBe("delivered");
  });
});

describe("every spelling of an English pickup", () => {
  it.each([
    "Your order is ready for in-store pick up",
    "Your order is ready for curbside pick up",
    "Your order is ready for store pickup",
    "Your order is now available for pickup",
    "Your package is ready for in-store pick-up",
    "Your order #1 is available for pick up",
    "Ready for curbside pickup: order 12",
  ])("ready: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "The new phone is now available for pickup",
    "Ready for in-store pickup today",
    "Ready for curbside pickup in 2 hours",
  ])("an offer: %s", (text) => {
    expect(read(text)).toBeNull();
  });
});

describe("a heading that names the order", () => {
  it.each([
    "Pedido listo para recoger",
    "Ordine pronto per il ritiro",
    "Commande prête pour le retrait",
    "Bestellung abholbereit",
    "Bestelling klaar om op te halen",
    "Pedido pronto para retirada",
    "Encomenda pronta para levantamento",
    "Commande n° 123 prête pour le retrait",
    "Bestellung 123 abholbereit",
    "Order #123 ready for pickup",
    "Zamówienie 123 gotowe do odbioru",
    "Il tuo ordine 123 pronto per il ritiro",
    "Colis prêt à être retiré",
    "Commande prête pour le retrait aujourd'hui",
  ])("at the start of the subject: %s", (text) => {
    expect(read(text)).toBe("ready_for_pickup");
  });

  it.each([
    "Pedido listo para recoger en 2 horas",
    "Listo para recoger hoy",
    "Listo para recoger en tienda hoy",
  ])("an offer: %s", (text) => {
    expect(read(text)).toBeNull();
  });

  it("only there", () => {
    expect(read("Tips to get your order ready for pickup")).toBeNull();
    expect(readDeliveryStatus(null, "Order #123 ready for pickup")).toBeNull();
  });
});
