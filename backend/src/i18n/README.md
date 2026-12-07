# Backend translations

This folder holds server-rendered translations: exception messages, validation
errors, email subjects, and any other string the API surfaces to a user. The
language is selected per request by `nestjs-i18n` using (in order): the
`?lang=` query parameter, the `x-locale` header (set by the frontend proxy),
the `NEXT_LOCALE` cookie, or the `Accept-Language` header.

## English only

monizeAUD ships in English alone (`en/`), plus the generated `xx`
pseudo-locale for QA. The other languages and the `en-GB`, `en-US` and `en-CA`
regional variants were removed so that no change ever needs translating. Do not
add another language folder. After editing `en/*.json`, run
`npm run i18n:pseudo`.

## Namespaces

| File              | Contents                                                  |
|-------------------|-----------------------------------------------------------|
| `common.json`     | Shared phrases used in multiple modules                   |
| `errors.json`     | Exception messages (NotFoundException, BadRequest, ...)   |
| `validation.json` | class-validator messages (see `@i18nValidationMessage`)   |
| `emails.json`     | Email subjects, body fragments, button labels             |

Subsequent PRs will populate these as the backend services are migrated.
