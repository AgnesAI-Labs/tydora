---
name: tydora-vault
description: Use the tydora_* tools to read, search, create and edit notes in a Tydora Markdown vault.
---

# Tydora vault

A Tydora vault is a directory of Markdown notes. The first directory level is a
notebook; notes directly under the vault root belong to `(root)`. A note id is
the vault-relative path without the `.md` suffix, for example `inbox/welcome`.

## Workflow

1. Start with `tydora_vault_overview` to see notebooks and note counts.
2. Use `tydora_list_notes` or `tydora_search_notes` to find the right note id.
3. Read with `tydora_read_note` before changing anything.
4. Prefer `tydora_replace_in_note` for small edits: `oldText` must occur
   exactly once, otherwise the tool refuses and reports why.
5. Use `tydora_write_note` only for a full rewrite, and `tydora_create_note`
   for a new note (it never overwrites an existing id).
6. `tydora_delete_note` moves the file into `.tydora-trash/`; it is not a
   permanent delete.

## Rules

- All tools act on Markdown files inside the vault and default to the current
  workspace root; pass `vault` to work in a subdirectory.
- Hidden directories and files are ignored by scans; `.tydora-trash` is
  therefore never listed as a notebook.
- Set `dryRun: true` on any write first when the change is large or the note
  matters. Dry runs validate the same conditions as the real write.
- Writes are atomic (temporary file plus rename), so a failed write leaves the
  previous note content intact.
- Report the actual tool result: a refusal (`NOTE_NOT_FOUND`, `OLD_NOT_UNIQUE`,
  `OLD_NOT_FOUND`) is not a success.
