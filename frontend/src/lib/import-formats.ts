/**
 * The file formats the import wizard reads, and the extensions each arrives
 * under. The upload picker's filter and the count quoted on the Getting Started
 * card both come from here, so a new format cannot be accepted without being
 * counted. Kept in step with the table in website/docs/importing-transactions.md.
 *
 * An `.xml` file may also be an OFX statement; its contents decide, so the
 * extension is listed once, under KMyMoney.
 */
export const IMPORT_FORMATS = [
  { name: 'QIF', extensions: ['.qif'] },
  { name: 'QMTF', extensions: ['.qmtf'] },
  { name: 'OFX', extensions: ['.ofx'] },
  { name: 'QFX', extensions: ['.qfx'] },
  { name: 'CSV', extensions: ['.csv'] },
  { name: 'Microsoft Money', extensions: ['.mny'] },
  { name: 'KMyMoney', extensions: ['.kmy', '.xml'] },
] as const;

/** The upload input's `accept` attribute. */
export const IMPORT_ACCEPT = IMPORT_FORMATS.flatMap(
  (format) => format.extensions,
).join(',');
