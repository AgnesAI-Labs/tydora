// Tydora vault operations, ported to Node from the documented CLI contract
// (notebooks / list / show / search / create / edit / write / delete).
// Every function is synchronous except the async-free filesystem helpers and
// never mutates a note before its replacement text is fully validated.

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const SKIP = new Set(['node_modules', 'target', 'dist', 'build'])
const MAX_FILES = 5000
const MAX_DEPTH = 12
const MAX_READ_BYTES = 256 * 1024
const MAX_SEARCH_FILE_BYTES = 1024 * 1024

export class VaultError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'VaultError'
    this.code = code
  }
}

export function resolveRoot(ctx, vault) {
  const base = typeof ctx?.cwd === 'string' && ctx.cwd ? ctx.cwd : process.cwd()
  const root = path.resolve(base, typeof vault === 'string' ? vault : '')
  let stat
  try {
    stat = fs.statSync(root)
  } catch {
    throw new VaultError('VAULT_NOT_FOUND', `Vault directory not found: ${root}`)
  }
  if (!stat.isDirectory()) throw new VaultError('VAULT_NOT_FOUND', `Not a directory: ${root}`)
  return root
}

function isHidden(name) {
  return name.startsWith('.') || SKIP.has(name)
}

function toId(root, absPath) {
  const rel = path.relative(root, absPath).split(path.sep).join('/')
  return rel.replace(/\.md$/iu, '')
}

function notebookOf(id) {
  const index = id.indexOf('/')
  return index === -1 ? '(root)' : id.slice(0, index)
}

function walk(root, startDir, out, depth) {
  if (out.length >= MAX_FILES || depth > MAX_DEPTH) return
  let entries
  try {
    entries = fs.readdirSync(startDir, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    if (isHidden(entry.name)) continue
    const abs = path.join(startDir, entry.name)
    if (entry.isDirectory()) walk(root, abs, out, depth + 1)
    else if (entry.isFile() && /\.md$/iu.test(entry.name)) {
      out.push(abs)
      if (out.length >= MAX_FILES) return
    }
  }
}

/** All markdown notes under a vault, deterministically ordered by id. */
export function scanNotes(root, { notebook } = {}) {
  const files = []
  if (notebook && notebook !== '(root)') {
    const dir = path.resolve(root, notebook)
    if (!isInside(root, dir)) throw new VaultError('NOTEBOOK_INVALID', `Notebook escapes the vault: ${notebook}`)
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      const available = listNotebooks(root).map((row) => row.name)
      throw new VaultError(
        'NOTEBOOK_NOT_FOUND',
        `Notebook "${notebook}" not found. Available notebooks: ${available.join(', ') || '(none)'}`,
      )
    }
    walk(root, dir, files, 0)
  } else if (notebook === '(root)') {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isFile() && /\.md$/iu.test(entry.name) && !isHidden(entry.name)) files.push(path.join(root, entry.name))
    }
  } else {
    walk(root, root, files, 0)
  }
  return files
    .map((abs) => ({ abs, id: toId(root, abs) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function listNotebooks(root) {
  const rows = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || isHidden(entry.name)) continue
    let count = 0
    try {
      const files = []
      walk(root, path.join(root, entry.name), files, 0)
      count = files.length
    } catch {
      count = 0
    }
    rows.push({ name: entry.name, noteCount: count })
  }
  rows.sort((a, b) => (a.name < b.name ? -1 : 1))
  const rootNotes = fs.readdirSync(root, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && /\.md$/iu.test(entry.name) && !isHidden(entry.name),
  ).length
  return { notebooks: rows, rootNotes }
}

export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/u.exec(text)
  if (!match) return { frontmatter: {}, body: text }
  const frontmatter = {}
  for (const line of match[1].split(/\r?\n/u)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/u.exec(line)
    if (!kv) continue
    let value = kv[2].trim()
    if (/^\[.*\]$/u.test(value)) {
      value = value
        .slice(1, -1)
        .split(',')
        .map((item) => item.trim().replace(/^["']|["']$/gu, ''))
        .filter(Boolean)
    } else {
      value = value.replace(/^["']|["']$/gu, '')
    }
    frontmatter[kv[1]] = value
  }
  return { frontmatter, body: text.slice(match[0].length) }
}

export function titleOf(id, raw) {
  const { frontmatter, body } = parseFrontmatter(raw)
  if (typeof frontmatter.title === 'string' && frontmatter.title.trim()) return frontmatter.title.trim()
  const heading = /^#\s+(.+)$/mu.exec(body)
  if (heading) return heading[1].trim()
  return path.posix.basename(id)
}

export function readNote(root, id) {
  const abs = notePath(root, id)
  if (!fs.existsSync(abs)) throw new VaultError('NOTE_NOT_FOUND', `Note not found: ${id}`)
  const size = fs.statSync(abs).size
  const raw = fs.readFileSync(abs, 'utf8').slice(0, MAX_READ_BYTES)
  const { frontmatter, body } = parseFrontmatter(raw)
  return {
    schema: 'tydora.note.v1',
    id,
    title: titleOf(id, raw),
    notebook: notebookOf(id),
    frontmatter,
    body,
    truncated: size > MAX_READ_BYTES,
  }
}

export function listNotes(root, { notebook, limit = 100 } = {}) {
  const notes = scanNotes(root, { notebook }).slice(0, Math.max(1, Math.min(Number(limit) || 100, 500)))
  const rows = notes.map(({ abs, id }) => {
    const stat = fs.statSync(abs)
    let raw = ''
    try {
      raw = fs.readFileSync(abs, 'utf8').slice(0, 8192)
    } catch {
      raw = ''
    }
    return { id, title: titleOf(id, raw), notebook: notebookOf(id), size: stat.size, modified: stat.mtime.toISOString() }
  })
  return { schema: 'tydora.notebook.v1', notebook: notebook || '(all)', notes: rows }
}

function isInside(root, target) {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export function notePath(root, id) {
  if (typeof id !== 'string' || !id.trim()) throw new VaultError('NOTE_ID_REQUIRED', 'A note id is required.')
  const clean = id.trim().replace(/^\/+/u, '').replace(/\\/gu, '/')
  if (clean.split('/').some((segment) => segment === '..')) {
    throw new VaultError('NOTE_ID_INVALID', `Note id escapes the vault: ${id}`)
  }
  const abs = path.resolve(root, `${clean.replace(/\.md$/iu, '')}.md`)
  if (!isInside(root, abs)) throw new VaultError('NOTE_ID_INVALID', `Note id escapes the vault: ${id}`)
  return abs
}

function atomicWrite(abs, text) {
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`)
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, abs)
}

function slugify(title) {
  const slug = String(title)
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]+/gu, '-')
    .replace(/\s+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '')
  return slug || `untitled-${new Date().toISOString().slice(0, 10).replace(/-/gu, '')}`
}

export function createNote(root, { notebook, title, body, dryRun }) {
  const text = typeof body === 'string' ? body : ''
  if (!text.trim()) throw new VaultError('NOTE_EMPTY', 'A non-empty note body is required.')
  const docTitle =
    (typeof title === 'string' && title.trim()) || /^#\s+(.+)$/mu.exec(text)?.[1]?.trim() || `untitled-${Date.now()}`
  const folder = typeof notebook === 'string' && notebook.trim() ? notebook.trim().replace(/^\/+|\/+$/gu, '') : ''
  const dir = path.resolve(root, folder)
  if (!isInside(root, dir)) throw new VaultError('NOTEBOOK_INVALID', `Notebook escapes the vault: ${notebook}`)
  const base = slugify(docTitle)
  let id = `${folder ? `${folder}/` : ''}${base}`
  let candidate = notePath(root, id)
  for (let suffix = 2; fs.existsSync(candidate) && suffix < 100; suffix += 1) {
    id = `${folder ? `${folder}/` : ''}${base}-${suffix}`
    candidate = notePath(root, id)
  }
  const created = new Date().toISOString()
  const bodyWithFrontmatter = /^---\r?\n/u.test(text)
    ? text
    : `---\ntitle: "${docTitle.replace(/"/gu, '\\"')}"\ncreated: ${created}\ntags: []\n---\n\n${text}`
  if (!dryRun) atomicWrite(candidate, bodyWithFrontmatter)
  return { schema: 'tydora.create.v1', id, path: path.relative(root, candidate).split(path.sep).join('/'), title: docTitle, dryRun: Boolean(dryRun) }
}

export function replaceInNote(root, { id, oldText, newText, dryRun }) {
  if (typeof oldText !== 'string' || !oldText) throw new VaultError('OLD_REQUIRED', 'oldText is required.')
  if (typeof newText !== 'string') throw new VaultError('NEW_REQUIRED', 'newText is required.')
  const abs = notePath(root, id)
  if (!fs.existsSync(abs)) throw new VaultError('NOTE_NOT_FOUND', `Note not found: ${id}`)
  const before = fs.readFileSync(abs, 'utf8')
  const first = before.indexOf(oldText)
  if (first === -1) throw new VaultError('OLD_NOT_FOUND', `oldText does not occur in ${id}.`)
  if (before.indexOf(oldText, first + oldText.length) !== -1) {
    throw new VaultError('OLD_NOT_UNIQUE', `oldText must occur exactly once in ${id}; it occurs multiple times.`)
  }
  const after = before.slice(0, first) + newText + before.slice(first + oldText.length)
  if (!after.trim()) throw new VaultError('NOTE_EMPTY', 'The edit would leave the note empty.')
  if (!dryRun) atomicWrite(abs, after)
  return {
    schema: 'tydora.edit.v1',
    id,
    dryRun: Boolean(dryRun),
    bytesDelta: Buffer.byteLength(after, 'utf8') - Buffer.byteLength(before, 'utf8'),
    preview: after.slice(Math.max(0, first - 80), first + newText.length + 80),
  }
}

export function writeNote(root, { id, body, dryRun }) {
  if (typeof body !== 'string' || !body.trim()) throw new VaultError('NOTE_EMPTY', 'A non-empty note body is required.')
  const abs = notePath(root, id)
  if (!dryRun) atomicWrite(abs, body)
  return { schema: 'tydora.write.v1', id, dryRun: Boolean(dryRun), size: Buffer.byteLength(body, 'utf8') }
}

export function deleteNote(root, { id, dryRun }) {
  const abs = notePath(root, id)
  if (!fs.existsSync(abs)) throw new VaultError('NOTE_NOT_FOUND', `Note not found: ${id}`)
  const flat = id.replace(/[/\\]+/gu, '_')
  const vaultHash = createHash('sha256').update(root).digest('hex').slice(0, 8)
  const trashDir = path.join(root, '.tydora-trash', vaultHash)
  const trashPath = path.join(trashDir, `${flat}-${Date.now()}.md`)
  if (!dryRun) {
    fs.mkdirSync(trashDir, { recursive: true })
    fs.renameSync(abs, trashPath)
  }
  return {
    schema: 'tydora.delete.v1',
    id,
    dryRun: Boolean(dryRun),
    originalPath: path.relative(root, abs).split(path.sep).join('/'),
    trashPath: path.relative(root, trashPath).split(path.sep).join('/'),
  }
}

export function searchNotes(root, { query, notebook, limit = 20 }) {
  const needle = String(query || '').trim().toLowerCase()
  if (!needle) throw new VaultError('QUERY_REQUIRED', 'A non-empty search query is required.')
  const cap = Math.max(1, Math.min(Number(limit) || 20, 50))
  const hits = []
  for (const { abs, id } of scanNotes(root, { notebook })) {
    let raw
    try {
      const stat = fs.statSync(abs)
      if (stat.size > MAX_SEARCH_FILE_BYTES) continue
      raw = fs.readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    const index = raw.toLowerCase().indexOf(needle)
    if (index === -1) continue
    hits.push({
      id,
      title: titleOf(id, raw),
      notebook: notebookOf(id),
      excerpt: raw.slice(Math.max(0, index - 60), index + needle.length + 60).replace(/\s+/gu, ' ').trim(),
    })
    if (hits.length >= cap) break
  }
  return { schema: 'tydora.search.v1', query, notebook: notebook || '(all)', hits }
}
