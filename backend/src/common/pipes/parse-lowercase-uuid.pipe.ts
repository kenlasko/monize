import { ArgumentMetadata, Injectable, ParseUUIDPipe } from "@nestjs/common";

/**
 * `ParseUUIDPipe`, then the id in its one spelling (lower case). The base pipe
 * accepts upper case and passes it through as sent, and PostgreSQL matches it,
 * so a service that compares the id with ids it reads back (always lower case)
 * would otherwise take its own row for another's.
 */
@Injectable()
export class ParseLowercaseUUIDPipe extends ParseUUIDPipe {
  async transform(value: string, metadata: ArgumentMetadata): Promise<string> {
    const id = await super.transform(value, metadata);
    // Only an optional pipe passes a missing value through, as it came.
    return typeof id === "string" ? id.toLowerCase() : value;
  }
}
