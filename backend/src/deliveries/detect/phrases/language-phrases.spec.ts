import { DELIVERY_STATUSES } from "../../delivery-status";
import { KNOWN_CARRIERS } from "../known-carriers";
import {
  readDeliveryStatus,
  readDeliveryStatusUnfiltered,
} from "../read-delivery-status";
import { foldText, ORDER_NUMBER } from "../text-match";
import { DELIVERY_LANGUAGES } from ".";
import type { LanguagePhrases } from "./language-phrases";

/** Every entry of every table does what its field says (docs/specs/pickup-orders.md section 4). */

const PICKUP = ["picked_up", "ready_for_pickup", "collected"] as const;

const SHIPPING = ["in_transit", "out_for_delivery", "delivered"] as const;

const byCode = DELIVERY_LANGUAGES.map(
  (language) => [language.code, language] as const,
);

/** A phrase as an email has it, its order number left out. */
const said = (phrase: string) => phrase.replace(` ${ORDER_NUMBER}`, "");

const numbered = (words: string) => words.replace("#", "2");

/** Each text with its reading, so a failure names the text. */
function readings(texts: readonly string[]) {
  return texts.map((text) => {
    const reads = readDeliveryStatus(text, null);
    expect(readDeliveryStatusUnfiltered(text, null)).toBe(reads);
    return { text, reads };
  });
}

const all = (texts: readonly string[], reads: string | null) =>
  texts.map((text) => ({ text, reads }));

/** A phrase that says "ready", and one that is a heading and names no order. */
function samples({ phrases, subjectStart, context }: LanguagePhrases) {
  const { waiting = [], atCounter = [] } = context;
  const ready = phrases.ready_for_pickup.find(
    (phrase) => !waiting.includes(phrase) && !atCounter.includes(phrase),
  );
  const heading = subjectStart.ready_for_pickup?.find(
    (phrase) => !phrase.includes(ORDER_NUMBER),
  );
  return { ready: said(ready ?? ""), heading };
}

describe.each(byCode)("the context of %s", (_code, language) => {
  const { phrases, context } = language;
  const { ready, heading } = samples(language);

  it("each opener, negation and word after unsays each pickup status", () => {
    const { openers, negations, after = [] } = context;
    expect(openers.length + after.length).toBeGreaterThan(0);
    for (const status of PICKUP) {
      const phrase = said(phrases[status][0]);
      expect(readings([phrase])).toEqual(all([phrase], status));
      const unsaid = [
        ...[...openers, ...negations].map((words) => `${words} ${phrase}`),
        ...after.map((words) =>
          language.code === "ja" || language.code === "zh"
            ? `${phrase}${words}`
            : `${phrase} ${words}`,
        ),
      ];
      expect(readings(unsaid)).toEqual(all(unsaid, null));
    }
  });

  it("each opener and word after unsays each shipping status, and no negation leaves it", () => {
    const { openers, negations, after = [], failed = [] } = context;
    const gap = language.code === "ja" || language.code === "zh" ? "" : " ";
    for (const status of SHIPPING) {
      const phrase = phrases[status].find((entry) => !failed.includes(entry));
      expect(readings([phrase ?? ""])).toEqual(all([phrase ?? ""], status));
      const unsaid = [
        ...openers.map((words) => `${words} ${phrase}`),
        ...after.map((words) => `${phrase}${gap}${words}`),
      ];
      expect(readings(unsaid)).toEqual(all(unsaid, null));
      // "Not delivered" may be a phrase of its own, which reads `in_transit`.
      for (const { text, reads } of readings(
        negations.map((words) => `${words} ${phrase}`),
      )) {
        expect({ text, said: reads === status }).toEqual({ text, said: false });
      }
    }
  });

  it("each failed delivery stands behind a negation", () => {
    const { negations, failed = [] } = context;
    const texts = failed.flatMap((phrase) =>
      negations.map((words) => `${words} x ${phrase}`),
    );
    expect(readings(texts)).toEqual(all(texts, "in_transit"));
  });

  it("each longer word that begins with one of `after` leaves it said", () => {
    const { after = [], notAfter = [] } = context;
    for (const word of notAfter) {
      expect(after.some((mark) => word.startsWith(mark))).toBe(true);
    }
    const texts = notAfter.map((word) => `${ready}${word}`);
    expect(readings(texts)).toEqual(all(texts, "ready_for_pickup"));
  });

  it("each wait unsays a ready one, a place before it or not", () => {
    const { waits = [], places = [] } = context;
    const texts = ["", ...places].flatMap((place) =>
      waits.map((wait) =>
        [ready, place, numbered(wait)].filter((part) => part !== "").join(" "),
      ),
    );
    expect(readings(texts)).toEqual(all(texts, null));
  });

  it("no wait unsays one that waits or was brought already", () => {
    const { waits = [], waiting = [], atCounter = [] } = context;
    const texts = [waiting[0], atCounter[0]]
      .filter((phrase) => phrase !== undefined)
      .flatMap((phrase) =>
        waits.map((wait) => `${said(phrase)} ${numbered(wait)}`),
      );
    expect(readings(texts)).toEqual(all(texts, "ready_for_pickup"));
  });

  it("each day unsays a heading that names no order, and no other phrase", () => {
    const { days = [] } = context;
    const offers = days.map((day) => `${heading} ${day}`);
    expect(readings(offers)).toEqual(all(offers, null));
    const notices = days.map((day) => `x ${ready} ${day}`);
    expect(readings(notices)).toEqual(all(notices, "ready_for_pickup"));
  });

  it("each word for an email after a quoted one unsays it", () => {
    const texts = (context.message ?? []).map((word) => `"${ready}" ${word}`);
    expect(readings(texts)).toEqual(all(texts, null));
  });

  it("each conjunction ends what a negation reaches", () => {
    const { conjunctions = [], negations } = context;
    const texts = conjunctions.map(
      (and) => `${negations[0]} x ${and} ${ready}`,
    );
    expect(readings(texts)).toEqual(all(texts, "ready_for_pickup"));
  });

  it("each word for the order ends a promise after a comma", () => {
    const { order = [], openers } = context;
    const promise = `${openers[0]} x, ${ready}`;
    const texts = order.map((noun) => `${openers[0]} x, ${noun} ${ready}`);
    expect(readings(texts)).toEqual(all(texts, "ready_for_pickup"));
    if (order.length > 0 && !order.some((noun) => ready.includes(noun))) {
      expect(readings([promise])).toEqual(all([promise], null));
    }
  });

  it("each carrier noun and known name after it makes it ready_to_ship", () => {
    const { by, who } = context.carrier ?? { by: [], who: [] };
    const texts = by.flatMap((lead) =>
      [...who, ...(lead === "" ? [] : Object.values(KNOWN_CARRIERS))].map(
        (name) => [ready, lead, name].filter((part) => part !== "").join(" "),
      ),
    );
    expect(readings(texts)).toEqual(all(texts, "ready_to_ship"));
  });

  it("who brought it does not", () => {
    const { atCounter = [], carrier } = context;
    const texts = atCounter.flatMap((phrase) =>
      (carrier?.by ?? [])
        .filter((lead) => lead !== "")
        .map((lead) => `${said(phrase)} ${lead} DHL`),
    );
    expect(readings(texts)).toEqual(all(texts, "ready_for_pickup"));
  });

  it("names phrases of its own table", () => {
    const {
      waiting = [],
      atCounter = [],
      carrierPhrases = [],
      failed = [],
    } = context;
    expect(phrases.in_transit).toEqual(expect.arrayContaining([...failed]));
    expect(phrases.ready_for_pickup).toEqual(
      expect.arrayContaining([...waiting, ...atCounter]),
    );
    expect(phrases.ready_to_ship).toEqual(
      expect.arrayContaining([...carrierPhrases]),
    );
  });
});

describe.each(byCode)("the phrases of %s", (_code, language) => {
  it("an order number may stand in a pickup phrase, or one that begins with it", () => {
    const ready = language.phrases.ready_for_pickup;
    for (const status of DELIVERY_STATUSES) {
      const holding = [
        ...language.phrases[status],
        ...(language.subjectStart[status] ?? []),
      ].filter((phrase) => phrase.includes("#"));
      for (const phrase of holding) {
        expect(phrase).toMatch(/^[^#]*[^#\s] \(#\)(?: [^#]*)?$/);
        expect(
          PICKUP.some((pickup) => pickup === status) ||
            ready.some((start) => phrase.startsWith(`${start} `)),
        ).toBe(true);
      }
    }
  });

  it("each of them reads the same with a number there", () => {
    for (const status of PICKUP) {
      const texts = language.phrases[status]
        .filter((phrase) => phrase.includes(ORDER_NUMBER))
        .map((phrase) => phrase.replace(ORDER_NUMBER, "no. A-123"));
      expect(readings(texts)).toEqual(all(texts, status));
    }
  });

  it("are written as the text is folded, each only once", () => {
    const lists = [
      ...Object.values(language.phrases),
      ...Object.values(language.subjectStart),
      language.conditional,
      ...Object.values(language.context).filter(Array.isArray),
    ] as (readonly string[])[];
    for (const list of lists) {
      expect(list).toEqual([...new Set(list.map(foldText))]);
    }
  });
});
