// AGH community plugin: Tydora vault tools.
//
// The upstream project is the Tydora desktop Markdown editor. Its documented
// CLI/MCP contract exposes one vault as notebooks, notes and full-text search
// over plain Markdown files. This plugin ports that vault contract to Node so
// the same notes can be read and edited from AGH, with no Rust binary, GUI or
// external service required.

import { readFileSync } from 'node:fs'
import {
  VaultError,
  createNote,
  deleteNote,
  listNotebooks,
  listNotes,
  readNote,
  replaceInNote,
  resolveRoot,
  searchNotes,
  writeNote,
} from './src/vault.mjs'

const Kind = Symbol.for('TypeBox.Kind')
const Optional = Symbol.for('TypeBox.Optional')

const optional = (schema) => ({ ...schema, [Optional]: 'Optional' })
const string = (options = {}) => ({ [Kind]: 'String', type: 'string', ...options })
const integer = (maximum, minimum = 1) => ({ [Kind]: 'Integer', type: 'integer', minimum, maximum })
const boolean = () => ({ [Kind]: 'Boolean', type: 'boolean' })
const object = (properties, required = []) => ({
  [Kind]: 'Object',
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
})

const vaultArg = () =>
  optional(
    string({
      maxLength: 512,
      description: 'Vault directory relative to the current workspace. Defaults to the workspace root.',
    }),
  )

const readMeta = {
  isReadOnly: true,
  isDestructive: false,
  isConcurrencySafe: true,
  isOpenWorld: false,
  replay: 'safe',
  deferLoading: true,
  discoveryGroup: 'Tydora vault',
  requiresApproval: 'never',
}

const createMeta = {
  isReadOnly: false,
  isDestructive: false,
  isConcurrencySafe: false,
  isOpenWorld: false,
  replay: 'never',
  deferLoading: true,
  discoveryGroup: 'Tydora vault',
  requiresApproval: 'always',
}

const writeMeta = {
  isReadOnly: false,
  isDestructive: true,
  isConcurrencySafe: false,
  isOpenWorld: false,
  replay: 'never',
  deferLoading: true,
  discoveryGroup: 'Tydora vault',
  requiresApproval: 'always',
}

function readableError(error) {
  if (error instanceof VaultError) return `${error.code}: ${error.message}`
  return error instanceof Error ? error.message : String(error)
}

function define(name, description, parameters, meta, run) {
  return {
    name,
    description,
    parameters,
    meta,
    async execute(args, ctx) {
      ctx?.signal?.throwIfAborted?.()
      try {
        const structured = await run(args || {}, ctx)
        return { content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }], structured }
      } catch (error) {
        return { content: [{ type: 'text', text: readableError(error) }], isError: true }
      }
    },
  }
}

const tools = [
  define(
    'tydora_vault_overview',
    'Summarize a Tydora Markdown vault: notebooks, their note counts and top-level notes. Read-only and local.',
    object({ vault: vaultArg() }),
    readMeta,
    (args, ctx) => {
      const root = resolveRoot(ctx, args.vault)
      const { notebooks, rootNotes } = listNotebooks(root)
      return {
        schema: 'tydora.vault.v1',
        root,
        notebooks,
        rootNotes,
        totalNotes: notebooks.reduce((sum, row) => sum + row.noteCount, 0) + rootNotes,
      }
    },
  ),
  define(
    'tydora_list_notes',
    'List Markdown notes in one Tydora notebook (or every notebook when omitted), with ids, titles and modification times. Read-only and local.',
    object(
      {
        notebook: optional(string({ maxLength: 256, description: 'First-level notebook directory, or "(root)" for top-level notes.' })),
        limit: optional(integer(500)),
        vault: vaultArg(),
      },
    ),
    readMeta,
    (args, ctx) => listNotes(resolveRoot(ctx, args.vault), { notebook: args.notebook, limit: args.limit }),
  ),
  define(
    'tydora_read_note',
    'Read one Tydora note by its vault-relative id, returning frontmatter, body and title. Read-only and local.',
    object({ id: string({ maxLength: 1024, description: 'Vault-relative note id without the .md suffix.' }), vault: vaultArg() }, ['id']),
    readMeta,
    (args, ctx) => readNote(resolveRoot(ctx, args.vault), args.id),
  ),
  define(
    'tydora_search_notes',
    'Case-insensitive full-text search across Tydora Markdown notes, optionally limited to one notebook. Read-only and local.',
    object(
      {
        query: string({ minLength: 1, maxLength: 512 }),
        notebook: optional(string({ maxLength: 256 })),
        limit: optional(integer(50)),
        vault: vaultArg(),
      },
      ['query'],
    ),
    readMeta,
    (args, ctx) =>
      searchNotes(resolveRoot(ctx, args.vault), { query: args.query, notebook: args.notebook, limit: args.limit }),
  ),
  define(
    'tydora_create_note',
    'Create a new Markdown note in a Tydora notebook. The id is derived from the title and never overwrites an existing note. Supports dryRun preview.',
    object(
      {
        title: string({ minLength: 1, maxLength: 256 }),
        notebook: optional(string({ maxLength: 256 })),
        body: optional(string({ maxLength: 200000 })),
        dryRun: optional(boolean()),
        vault: vaultArg(),
      },
      ['title'],
    ),
    createMeta,
    (args, ctx) =>
      createNote(resolveRoot(ctx, args.vault), {
        notebook: args.notebook,
        title: args.title,
        body: args.body,
        dryRun: args.dryRun,
      }),
  ),
  define(
    'tydora_replace_in_note',
    'Replace text that occurs exactly once in a Tydora note. Refuses ambiguous or missing matches; supports dryRun preview.',
    object(
      {
        id: string({ maxLength: 1024 }),
        oldText: string({ minLength: 1, maxLength: 50000 }),
        newText: string({ maxLength: 50000 }),
        dryRun: optional(boolean()),
        vault: vaultArg(),
      },
      ['id', 'oldText', 'newText'],
    ),
    writeMeta,
    (args, ctx) =>
      replaceInNote(resolveRoot(ctx, args.vault), {
        id: args.id,
        oldText: args.oldText,
        newText: args.newText,
        dryRun: args.dryRun,
      }),
  ),
  define(
    'tydora_write_note',
    'Overwrite the full Markdown body of an existing Tydora note atomically. Supports dryRun preview.',
    object(
      {
        id: string({ maxLength: 1024 }),
        body: string({ minLength: 1, maxLength: 500000 }),
        dryRun: optional(boolean()),
        vault: vaultArg(),
      },
      ['id', 'body'],
    ),
    writeMeta,
    (args, ctx) =>
      writeNote(resolveRoot(ctx, args.vault), { id: args.id, body: args.body, dryRun: args.dryRun }),
  ),
  define(
    'tydora_delete_note',
    'Move a Tydora note to the vault trash directory (.tydora-trash) instead of deleting it permanently. Supports dryRun preview.',
    object({ id: string({ maxLength: 1024 }), dryRun: optional(boolean()), vault: vaultArg() }, ['id']),
    writeMeta,
    (args, ctx) => deleteNote(resolveRoot(ctx, args.vault), { id: args.id, dryRun: args.dryRun }),
  ),
]

export const main = {
  inject: ['tools', 'skills'],
  apply(ctx) {
    for (const tool of tools) ctx.tools.register(tool)
    ctx.skills.register({
      name: 'tydora-vault',
      description:
        'Work with a Tydora Markdown vault through the tydora_* tools: read, search, create, replace text, overwrite and trash notes without leaving the workspace.',
      body: readFileSync(new URL('./skills/tydora-vault/SKILL.md', import.meta.url), 'utf8'),
    })
  },
}
