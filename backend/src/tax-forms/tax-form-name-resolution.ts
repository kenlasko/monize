import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { sanitizeHtmlString } from "../common/decorators/sanitize-html.decorator";
import { didYouMean } from "../common/name-suggestions.util";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { taxLineLabel } from "./tax-form-tool.types";

/**
 * How an AI tool names a tax form and one of its lines: the form by its name
 * (unique per user ignoring case), the line within it by its name, its number
 * or "number name". One copy for `manage_tax_forms` and `manage_categories`,
 * so the two tools accept, and refuse, the same text.
 */

/** Text as the REST DTOs store it: angle brackets stripped, trimmed. */
export function cleanTaxFormText(raw: string): string {
  return sanitizeHtmlString(raw).trim();
}

/** The user's form of this name, ignoring case, or null. */
export function findTaxFormByName(
  m: EntityManager,
  userId: string,
  name: string,
): Promise<TaxForm | null> {
  return m
    .getRepository(TaxForm)
    .createQueryBuilder("f")
    .where("f.userId = :userId", { userId })
    .andWhere("LOWER(f.name) = LOWER(:name)", { name })
    .getOne();
}

/** The user's form of this name (ignoring case), or a refusal naming the closest. */
export async function resolveTaxFormByName(
  m: EntityManager,
  userId: string,
  raw: string,
): Promise<TaxForm> {
  // Matched as names are stored (markup stripped), so a name created from
  // this same text is found by it.
  const name = cleanTaxFormText(raw);
  const form = name ? await findTaxFormByName(m, userId, name) : null;
  if (form) return form;
  const all = (await m.getRepository(TaxForm).find({ where: { userId } })).map(
    (f) => f.name,
  );
  const suggestion = didYouMean(name, all);
  throw new NotFoundException(
    tr(
      "errors.taxForms.unknownName",
      `Unknown tax form: ${name}.${suggestion}`,
      { name, suggestion },
    ),
  );
}

/** Every line of `form`. */
export function taxFormLinesOf(
  m: EntityManager,
  form: TaxForm,
): Promise<TaxFormLine[]> {
  return m
    .getRepository(TaxFormLine)
    .find({ where: { userId: form.userId, taxFormId: form.id } });
}

/**
 * The form's line named by its name, its number or "number name" (ignoring
 * case). Text matching more than one line is refused with each of them, so a
 * guess never picks one: "number name" tells them apart, since a form's lines
 * are unique on the two together.
 */
export function resolveTaxFormLine(
  form: TaxForm,
  lines: readonly TaxFormLine[],
  raw: string,
): TaxFormLine {
  const typed = cleanTaxFormText(raw);
  const text = typed.toLowerCase();
  const label = (l: TaxFormLine) => taxLineLabel(l.lineNumber, l.name);
  const matches = text
    ? lines.filter(
        (l) =>
          l.name.toLowerCase() === text ||
          (l.lineNumber ?? "").toLowerCase() === text ||
          label(l).toLowerCase() === text,
      )
    : [];
  const exact = matches.filter((l) => label(l).toLowerCase() === text);
  if (matches.length === 1) return matches[0];
  if (exact.length === 1) return exact[0];
  if (matches.length > 1) {
    const candidates = matches.map(label).join(", ");
    throw new BadRequestException(
      tr(
        "errors.taxForms.lineAmbiguous",
        `"${typed}" matches more than one line of ${form.name}: ${candidates}. Name the line as "number name".`,
        { line: typed, form: form.name, candidates },
      ),
    );
  }
  const suggestion = didYouMean(typed, lines.map(label));
  throw new NotFoundException(
    tr(
      "errors.taxForms.unknownLine",
      `${form.name} has no line "${typed}".${suggestion}`,
      { line: typed, form: form.name, suggestion },
    ),
  );
}
