'use client';

import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/Input';
import {
  SearchSyntaxHelp,
  type SearchSyntaxVariant,
} from '@/components/transactions/SearchSyntaxHelp';
import { SearchInterpretationLine } from '@/components/transactions/SearchInterpretationLine';
import type { SearchInterpretation } from '@/types/transaction';

/** How long typing rests before the search is applied: the Transactions page's. */
export const REGISTER_SEARCH_DEBOUNCE_MS = 300;

interface RegisterSearchFieldProps {
  /** The input's id, so its label names it. */
  id: string;
  label: string;
  placeholder: string;
  /** The applied search: what the register was last asked for. */
  value: string;
  /** Called with the typed text once typing rests, and never per keystroke. */
  onChange: (value: string) => void;
  /** How the server read the applied search, from the register's response. */
  interpretation?: SearchInterpretation;
  /** Which register's syntax the `?` explains. */
  variant: SearchSyntaxVariant;
}

/**
 * The search box of an Investments register's filter bar: the Transactions
 * page's search, with its `?` syntax help and the line saying how the server
 * read the search, on a register that reloads when its filters change.
 *
 * The text is the field's own while it is typed and reaches the register once
 * typing rests ({@link REGISTER_SEARCH_DEBOUNCE_MS}), so a word is one request
 * rather than one per letter. A value the field did not send itself -- Clear
 * Filters -- replaces the text; its own value coming back does not, so a
 * letter typed while the previous request ran is kept.
 */
export function RegisterSearchField({
  id,
  label,
  placeholder,
  value,
  onChange,
  interpretation,
  variant,
}: RegisterSearchFieldProps) {
  const [text, setText] = useState(value);
  // The last value this field sent, and the last applied value it saw.
  const [sent, setSent] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== sent) {
      setText(value);
      setSent(value);
    }
  }

  // The parent's callback is usually a fresh closure per render; reading it
  // through a ref keeps a re-render from restarting the pause.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (text === sent) return;
    const handle = setTimeout(() => {
      setSent(text);
      onChangeRef.current(text);
    }, REGISTER_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [text, sent]);

  return (
    <div>
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <Input
            id={id}
            label={label}
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
          />
        </div>
        <SearchSyntaxHelp onExample={setText} variant={variant} />
      </div>
      {value && <SearchInterpretationLine interpretation={interpretation} />}
    </div>
  );
}
