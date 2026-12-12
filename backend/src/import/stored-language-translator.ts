import { EntityManager } from "typeorm";
import { I18nService } from "nestjs-i18n";
import { UserPreference } from "../users/entities/user-preference.entity";
import { translateInLocale } from "../i18n/translate";
import { resolveUserEmailLocale } from "../i18n/resolve-user-email-locale";
import { MoneyTextTranslator } from "./mny/model/money-category-groups";

/**
 * A translator of the built-in text an import writes -- Money's category
 * group names, the neutral tax form and its lines -- into `userId`'s stored
 * language (else the request's, else English), as the default categories are
 * seeded. The Money and QIF importers both name the neutral form through it:
 * forms are found or created by name, so naming it in two languages would make
 * two copies. Undefined without an `I18nService`; the caller then writes the
 * English source.
 */
export async function storedLanguageTranslator(
  m: EntityManager,
  i18n: I18nService | undefined,
  userId: string,
): Promise<MoneyTextTranslator | undefined> {
  if (!i18n) return undefined;
  const lang = await resolveUserEmailLocale(
    m.getRepository(UserPreference),
    userId,
  );
  return (key, fallback, args) =>
    translateInLocale(i18n, lang, key, fallback, args);
}
