import type { LanguagePhrases } from "./language-phrases";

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
    ready_to_ship: ["पैक किया जा रहा", "शिपमेंट के लिए तैयार", "भेजने के लिए तैयार"],
    picked_up: ["कूरियर को सौंप दिया गया", "पिक अप कर लिया गया"],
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
    ],
    delivered: ["डिलीवर कर दिया गया", "डिलीवर हो गया", "वितरित किया गया"],
  },
  subjectStart: {},
  trackingLabels: ["ट्रैकिंग नंबर", "ट्रैकिंग संख्या", "ट्रैकिंग आईडी"],
};
