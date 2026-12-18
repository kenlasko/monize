import { DE } from "./de";
import { EN } from "./en";
import { ES } from "./es";
import { FR } from "./fr";
import { HI } from "./hi";
import { ID } from "./id";
import { IT } from "./it";
import { JA } from "./ja";
import { KO } from "./ko";
import type { LanguagePhrases } from "./language-phrases";
import { NL } from "./nl";
import { PL } from "./pl";
import { PT } from "./pt";
import { RU } from "./ru";
import { TR } from "./tr";
import { UK } from "./uk";
import { VI } from "./vi";
import { ZH } from "./zh";

/**
 * Every language's rules, one per locale family of `SUPPORTED_LOCALE_CODES`.
 * All are tried on every email: its language is the sender's, not the
 * reader's (docs/specs/delivery-tracking.md section 5).
 */
export const DELIVERY_LANGUAGES: readonly LanguagePhrases[] = [
  DE,
  EN,
  ES,
  FR,
  HI,
  ID,
  IT,
  JA,
  KO,
  NL,
  PL,
  PT,
  RU,
  TR,
  UK,
  VI,
  ZH,
];
