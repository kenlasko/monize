---
title: "Settings Documents shows real storage paths to administrators only, and compose passes the host attachment folder to the backend for display"
author: Ken
date: 2026-12-18
branch: feat/settings-documents-library
cost: { minutes: 76, tokens: 248042 }
id: l-6af61867
scope: repo
status: active
src: agent
touches:
  - backend/src/attachments/document-library.service.ts
  - docker-compose.dev.yml
  - docker-compose.prod.yml
  - frontend/src/components/settings/documents/DocumentLocationCell.tsx
---

## Decided
- Ken (2026-12-18): the Settings > Documents library lists every file a user uploaded, and the Path column shows the real location (host or container path for the local provider, s3://bucket/key for S3) only to administrators. Other users see the provider name (Database / Local folder / S3) with no path.
- Ken (2026-12-18): docker-compose dev and prod now pass ATTACHMENT_HOST_DIR into the backend environment (same default as the volume mount, ./monize/attachments) so the page can show the host path. The backend only displays it; nothing reads or writes there.
- The library routes are session-only (@NoPat), because they list shared-group and shared-entry names that every shared-expenses route refuses to a personal access token.
- Summary bases: by type and by attached-to count documents (a visible file plus its scan original, bytes include the original); by storage location counts every stored file, originals included, because an original can sit in another backend mid-relocation.

## Tried and ruled out
- Every user seeing the path: on a multi-user instance or the public demo it discloses the operator's folder layout, home directory names or S3 bucket and prefix to non-admins; nothing else in the app does that.
- Leaving ATTACHMENT_HOST_DIR as a compose-only variable: the backend then always shows the container path (/data/attachments/...), which is not where the files are on the host.

## Watch out
- A relative ATTACHMENT_HOST_DIR is relative to the compose project directory, which the backend cannot know; it is shown as written, never resolved against the backend's cwd.
- The path is the sharded location; files written before sharding still sit at the flat legacy path. The page does not stat the filesystem.

In the code: backend/src/attachments/document-library.service.ts (revealPaths from req.user.role === "admin"), document-library.sql.ts, storage/*-storage.provider.ts locate(), attachments.controller.ts (@NoPat on librarySummary/listLibrary), docker-compose.dev.yml / docker-compose.prod.yml backend environment, .env.example ATTACHMENT_HOST_DIR, frontend/src/components/settings/documents/DocumentLocationCell.tsx.
