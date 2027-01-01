---
title: "A pair's suffix is read from an append-only list of every word ever shipped, and only on an account known to be half of a pair"
author: Node
date: 2027-01-01
branch: claude/issue-3501
cost: { minutes: 12, tokens: 202029 }
id: l-c5eec279
scope: repo
status: active
src: agent
touches:
  - backend/src/accounts/pair-suffix-words.ts
  - frontend/src/lib/pair-suffix-words.ts
---

## Decided
Issue #3501: an investment pair's suffix is stored inside the account name in the language and release that wrote it. Stripping it now checks every word ever shipped, so a language switch or a reworded translation no longer breaks display, name matching or renames. A test in each layer fails when a catalog word is missing from the list.
The full list applies only when the account's sub-type says it is half of a pair. Other names keep the old rule: English plus the current language.
On a rename, the pair's stored names decide first: a base they already have is kept whole, a full stored name is reduced to its base, and a new name loses only English and current-language words.

In the code: backend/src/accounts/pair-suffix-words.ts, frontend/src/lib/pair-suffix-words.ts, stripPairSuffix(name, storedNames).

## Tried and ruled out
Matching every language's word on any account: a standalone "Comdirect - Depot" would lose half its name for an English reader.
Using the full list when renaming: the edit form resends the base on every save, so a pair stored as "Comdirect - Depot - Brokerage" would be renamed to "Comdirect" by an unrelated edit. Limiting it to the words the stored names carry has the same fault for "Comdirect - Depot - Depot".
Storing the base name in its own column: it needs a migration and a backfill that reads the same words, so it was not done without the maintainer's agreement.

## Watch out
Never remove a word from the list, even when no catalog uses it any more.
Importing a QIF file finds an existing pair by its base name too, on the server and in the import wizard. Both must know every cash word, or the import creates a second pair and books the money there. When several pairs share a base, both sides must choose in the same order (open, then English, then list order, then older), or one file is split across two pairs.
