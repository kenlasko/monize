import { type LanguagePhrases, wordings } from "./language-phrases";

/** "You have picked up your order". A space in a phrase is optional, so "पिकअप" matches too. */
const COLLECTED_BY_YOU = "आपने अपना ऑर्डर पिक अप कर लिया";

const ARRIVED = ["पहुंच गया", "पहुँच गया", "डिलीवर कर दिया गया", "डिलीवर हो गया"];

/** A store only after a noun: new goods arrive there too. */
const AT_COUNTER = [
  ...wordings(["पिक अप पॉइंट पर", "लॉकर में", "पोस्ट ऑफिस में", "डाकघर में"], ARRIVED),
  ...wordings(["ऑर्डर (#)"], ["स्टोर पर", "स्टोर में"], ARRIVED),
];

/** "Ready for pickup by ...": a carrier, but for those in `ready_for_pickup`. */
const FOR_CARRIER = ["द्वारा पिक अप के लिए तैयार है", "कूरियर पिक अप के लिए तैयार है"];

/**
 * Hindi. Matched as substrings: a Devanagari vowel sign is a combining mark,
 * so a word boundary would fall inside a word.
 */
export const HI: LanguagePhrases = {
  code: "hi",
  matching: "substring",
  phrases: {
    order_received: [
      "ऑर्डर देने के लिए धन्यवाद",
      "ऑर्डर प्राप्त हो गया",
      "ऑर्डर कन्फर्म",
      "ऑर्डर की पुष्टि",
    ],
    ready_to_ship: [
      "पैक किया जा रहा",
      "शिपमेंट के लिए तैयार",
      "भेजने के लिए तैयार",
      ...FOR_CARRIER,
    ],
    picked_up: ["कूरियर को सौंप दिया गया", "पिक अप कर लिया गया", "पिक अप हो गया"],
    in_transit: [
      "शिप कर दिया गया",
      "शिप हो गया",
      "भेज दिया गया है",
      "रास्ते में है",
      "डिलीवर नहीं किया जा सका",
      "डिलीवरी का प्रयास",
    ],
    out_for_delivery: [
      "डिलीवरी के लिए निकल",
      "आज डिलीवर किया जाएगा",
      "आज डिलीवर होगा",
      "आज डिलीवरी के लिए निकलेगा",
    ],
    delivered: ["डिलीवर कर दिया गया", "डिलीवर हो गया", "वितरित किया गया"],
    ready_for_pickup: [
      "पिक अप के लिए तैयार है",
      "पिक अप के लिए तैयार हो गया",
      "पिक-अप के लिए तैयार है",
      ...wordings(["आपके", "ग्राहक", "प्राप्तकर्ता"], ["द्वारा पिक अप के लिए तैयार है"]),
      ...AT_COUNTER,
    ],
    collected: [COLLECTED_BY_YOU, "ऑर्डर पिक अप करने के लिए धन्यवाद"],
  },
  subjectStart: { ready_for_pickup: ["पिक अप के लिए तैयार"] },
  conditional: [
    ...wordings(["घंटे में", "मिनट में"], ["पिक अप के लिए तैयार है"]),
    // "निकल" with its "when" or its future written on: "निकलने पर", "निकलेगा".
    ...wordings(
      ["डिलीवरी के लिए"],
      ["निकलने पर", "निकलते ही", "निकलेगा", "निकल जाएगा"],
    ),
  ],
  context: {
    openers: ["जब", "जैसे ही", "अगर", "यदि", "क्या"],
    negations: [],
    order: ["ऑर्डर", "पैकेज", "पार्सल"],
    message: ["ईमेल", "मैसेज", "संदेश"],
    carrierPhrases: FOR_CARRIER,
    after: [
      "नहीं",
      "या नहीं",
      "होने पर",
      "होते ही",
      "होगा",
      "हो जाएगा",
      "तो",
      "है तो",
      "है या नहीं",
      "किया जाएगा",
    ],
  },
  trackingLabels: ["ट्रैकिंग नंबर", "ट्रैकिंग संख्या", "ट्रैकिंग आईडी"],
};
