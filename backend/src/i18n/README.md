# Backend translations

This folder holds server-rendered translations: exception messages, validation
errors, email subjects, and any other string the API surfaces to a user. The
language is selected per request by `nestjs-i18n` using (in order): the
`?lang=` query parameter, the `x-locale` header (set by the frontend proxy),
the `NEXT_LOCALE` cookie, or the `Accept-Language` header.

## English only

monizeAUD ships in English alone: `en/`, its regional variants (`en-US`,
`en-GB`, and `en-CA`, which ships no folder), plus the generated `xx`
pseudo-locale for QA. The other languages were removed so that no change ever
needs translating. Do not add another language folder. After editing
`en/*.json`, run `npm run i18n:pseudo`.

## Regional variants (lean overrides)

A regional variant (e.g. `en-US`) lists only the keys whose wording differs from
its base. nestjs-i18n falls back to `en` (via `fallbackLanguage` and the
`fallbacks` map in `i18n.module.ts`) for every other key, and for variants that
ship no folder at all.

1. Add the code to `SUPPORTED_LOCALE_CODES` and an entry to `LOCALE_BASES`
   (`{ "en-US": "en" }`) in `backend/src/i18n/config.ts`.
2. Create `locales/en-US/<file>.json` with only the changed keys, mirroring the
   base structure. Omit files (or the whole folder) that have no changes.
3. The parity test checks variants as a subset of `en` (keys must exist in `en`,
   values must differ, placeholders must match). Mirror the matching variant
   under `frontend/src/i18n/`.

## Namespaces

| File              | Contents                                                  |
|-------------------|-----------------------------------------------------------|
| `common.json`     | Shared phrases used in multiple modules                   |
| `errors.json`     | Exception messages (NotFoundException, BadRequest, ...)   |
| `validation.json` | class-validator messages (see `@i18nValidationMessage`)   |
| `emails.json`     | Email subjects, body fragments, button labels             |

Subsequent PRs will populate these as the backend services are migrated.
