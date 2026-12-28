import { signals } from './signals'
// Keep ambiguous sites in the graph without inventing a definition.
const bare = (s) =>
  (s || '')
    .replace(/\b(const|ref|out|in|readonly|static|params)\b/g, '')
    .replace(
      /\b(?:TObjectPtr|TWeakObjectPtr|TSharedPtr|TUniquePtr|TSharedRef|TStrongObjectPtr)\s*<\s*(\w+)\s*>/g,
      '$1',
    )
    .replace(/<.*>/, '')
    .replace(/[?*&\s]/g, '')
    .split(/::|\./)
    .at(-1)
function params(m) {
  const text = m.args?.trim().replace(/^\(|\)$/g, '')
  return text
    ? text
        .replace(/<[^<>]*>/g, '')
        .split(',')
        .map((v) => {
          const [, type, name] =
            v
              .split('=')[0]
              .trim()
              .match(/^(.*?)([\p{L}_][\p{L}\p{N}_]*)$/u) || []
          return { type: bare(type), name, optional: v.includes('='), variadic: /\bparams\b|\.\.\./.test(v) }
        })
    : []
}
function receiver(c, m, r, line) {
  if (!r || r === 'this') return c.name
  if (r === 'base' || r === 'Super') return bare(c.bases[0])
  const key = r.replace(/^this(?:\.|->)/, '')
  if (!/^[\p{L}\p{N}_:]+$/u.test(key)) return null
  const local = m.locals?.findLast(([n, , l]) => n === key && l <= line)
  return bare(
    local?.[1] ||
      params(m).find((p) => p.name === key)?.type ||
      c.fields.find((f) => f.name === key)?.ty ||
      key,
  )
}
export const siteId = (file, s) => JSON.stringify([file, s.line, s.column])
export function methodAt(group, file, name, line, column) {
  if (name && column != null)
    for (const t of group) {
      const m = t.methods.find(
        (m) =>
          m.name === name &&
          [m, m.impl].some((d) => d?.file === file && d.name_pos?.[0] === line && d.name_pos[1] === column),
      )
      if (m) return { t, m }
    }
}
// A name alone isn't enough: two calls on the same line may have different receivers.
export function functionAt(idx, point) {
  const { file, name, line, column } = point
  const group = idx.byFile.get(file) || []
  const method = methodAt(group, file, name, line, column)
  if (method) return { target: { c: method.t, m: method.m } }
  for (const c of group) {
    for (const m of c.methods) {
      const body = m.impl || m
      if (body.file !== file || line < body.line || line > body.end) continue
      const edge = idx.outgoing
        .get(m)
        ?.find(({ site }) => site.line === line && site.column === column && site.name === name)
      if (edge) return edge
    }
  }
}
export function connect(idx, model, semantic = new Map()) {
  const methods = new Map(),
    types = new Map(),
    byFile = new Map(),
    owners = new Map()
  for (const [i, p] of model.projects.entries()) for (const f of p.files) if (!byFile.has(f)) byFile.set(f, i)
  const add = (map, key, row) => {
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(row)
  }
  for (const c of idx.all) {
    c.project = byFile.get(c.file)
    add(types, c.name, c)
    for (const m of c.rows) {
      owners.set(m, c)
      if (m.kind === 'method') add(methods, m.name, { c, m, params: params(m) })
    }
  }
  const outgoing = new Map(),
    incoming = new Map(),
    addresses = new Map(),
    uses = new Map(),
    reads = new Map()
  for (const c of idx.all)
    for (const m of c.methods) {
      const b = m.impl || m
      for (const [owner, name, line, column] of b.addresses || []) {
        const targets = (methods.get(name) || []).filter((x) => x.c.name === owner)
        for (const { m: target } of targets)
          add(addresses, target, {
            c,
            m,
            site: { file: b.file, name, line, column, op: targets.length === 1 ? '함수 포인터' : '미확정' },
          })
      }
      for (const s of b.invocations || []) {
        const site = { ...s, file: b.file, kind: 'site' }
        const resolved = semantic.get(siteId(b.file, s))
        const type = receiver(c, b, s.receiver, s.line)
        const candidates = methods.get(s.name) || []
        // Unqualified calls may resolve in a base class. Stop at the nearest
        // declaration and retain ambiguity when several bases match.
        let owners = null
        if (!resolved && (!s.receiver || s.receiver === 'this') && candidates.length) {
          const seen = new Set()
          let level = [c]
          while (level.length) {
            owners = new Set(level)
            if (candidates.some((x) => owners.has(x.c))) break
            for (const t of level) seen.add(t)
            level = [
              ...new Set(
                level.flatMap((t) =>
                  t.bases.map((n) => idx.lookup(bare(n))).filter((v) => v && !seen.has(v)),
                ),
              ),
            ]
          }
        }
        let options = candidates.filter((x) => {
          if (resolved)
            return [x.m, x.m.impl].some((d) => d?.file === resolved.file && d.line === resolved.line)
          if (!s.receiver || s.receiver === 'this') {
            if (!owners?.has(x.c)) return false
          } else if (!type || x.c.name !== type) return false
          return (
            s.argc >= x.params.filter((p) => !p.optional && !p.variadic).length &&
            (x.params.length >= s.argc || x.params.at(-1)?.variadic)
          )
        })
        if (options.length > 1 && !resolved) {
          const referenced = options.filter(
            (x) =>
              x.c.project === c.project || model.edges.some(([a, b]) => a === c.project && b === x.c.project),
          )
          if (referenced.length) options = referenced
        }
        const target = options.length === 1 ? options[0] : null
        const edge = {
          receiverType: type,
          c,
          m,
          site,
          target,
          options: target ? [] : options.length ? options : candidates,
          engine: resolved ? 'Semantic' : 'Static',
        }
        add(outgoing, m, edge)
        if (target) add(incoming, target.m, edge)
      }
      const seen = new Set()
      function fieldUse(field, line, column, op) {
        if (!field) return
        const key = field.file + '#' + field.name + '@' + line + ':' + column
        if (seen.has(key)) return
        seen.add(key)
        const edge = {
          c,
          m,
          field,
          owner: owners.get(field),
          site: { file: b.file, name: field.name, line, column, op },
        }
        add(uses, field, edge)
        add(reads, m, edge)
      }
      const qualified = new Set()
      for (const [name, r, l, col] of b.qualified || []) {
        qualified.add(l + ':' + col)
        const matches = types.get(receiver(c, b, r, l)) || []
        if (matches.length === 1)
          fieldUse(
            matches[0].fields.find((f) => f.name === name),
            l,
            col,
            b.refs?.find((v) => v[1] === l && v[2] === col)?.[3] || 'ref',
          )
      }
      for (const [name, l, col, op, local] of b.refs || []) {
        if (!local && !qualified.has(l + ':' + col))
          fieldUse(
            c.fields.find((f) => f.name === name),
            l,
            col,
            op,
          )
      }
    }
  Object.assign(idx, { byProject: byFile, owners, outgoing, incoming, addresses, uses, reads })
  idx.signals = signals(idx)
  return idx
}
