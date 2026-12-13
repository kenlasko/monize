/**
 * The lengths of a tax form's and a line's text fields, declared once for the
 * REST DTOs, the `manage_tax_forms` schemas (assistant and MCP) and the tool's
 * preview, so a card is never offered for a value the write then refuses. The
 * columns in `database/schema.sql` are the same sizes (VARCHAR(255) names,
 * VARCHAR(50) codes, a TEXT description capped here).
 */

/** A form's or a line's name. */
export const TAX_FORM_NAME_MAX = 255;

/** A form's description (not a transaction note: its own, longer cap). */
export const TAX_FORM_DESCRIPTION_MAX = 1000;

/** A short code: a form's jurisdiction or external ref, a line's number or external ref. */
export const TAX_FORM_CODE_MAX = 50;

/**
 * `line` in `manage_tax_forms` may be "number name", so it allows a code, a
 * space and a name.
 */
export const TAX_FORM_LINE_REF_MAX = TAX_FORM_CODE_MAX + 1 + TAX_FORM_NAME_MAX;

/**
 * Most lines one form create carries. A form created with its lines counts one
 * write per row against the daily AI and MCP write caps (50 by default), so a
 * full create still fits a fresh day.
 */
export const MAX_TAX_FORM_CREATE_LINES = 40;
