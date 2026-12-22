# Tydora vault for AGH

Tydora is a Markdown editor with an infinite canvas, a relationship graph and a
"publish to static site" flow. Its documented CLI/MCP contract exposes a vault
as notebooks, notes and full-text search over plain Markdown files.

This AGH community plugin ports that vault contract to Node, so an AGH session
can work on the same notes without the desktop app, the Rust CLI or an external
service. Tools read and write Markdown files inside the current workspace (or a
`vault` subdirectory you name).

## Tools

| Tool | Access | Purpose |
| --- | --- | --- |
| `tydora_vault_overview` | read-only | notebooks, note counts, top-level notes |
| `tydora_list_notes` | read-only | note ids, titles, sizes and modification times |
| `tydora_read_note` | read-only | frontmatter, body and title of one note |
| `tydora_search_notes` | read-only | case-insensitive full-text search with excerpts |
| `tydora_create_note` | write | new note; the id is slugged and never overwrites |
| `tydora_replace_in_note` | write | exact single-occurrence replacement |
| `tydora_write_note` | write | atomic full-body overwrite |
| `tydora_delete_note` | write | moves the note to `.tydora-trash/` |

Read-only tools never modify files. Write tools are atomic (temporary file plus
rename), validate before writing, and support `dryRun: true` for a preview.
There is no permanent delete: `tydora_delete_note` moves the file into the
vault-local `.tydora-trash/` directory, which scans ignore.

Bundled skill `tydora-vault` explains the vault conventions and the recommended
read-then-edit workflow.

## Install

```sh
agh plugins add ./tydora-<version>.tgz --yes
```

No dependencies, no credentials and no network access are required.

## License

Apache-2.0. See [LICENSE](LICENSE).
