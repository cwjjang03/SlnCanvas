const signature = (args) =>
  args
    .replace(/\s*=\s*[^,)]*/g, '')
    .replace(/\s+[\w_]+(?=[,)])/g, '')
    .replace(/\s/g, '')
const stem = (f) => f.replace(/\.[^.]+$/, '').toLowerCase()
const isImpl = (c) => c.kind === 'impl'
export function assemble(units) {
  const types = [],
    byFile = new Map(),
    byName = new Map()
  for (const unit of units.values())
    for (const c of unit.classes) {
      const entry = { ...c, file: unit.file, members: c.members.map((m) => ({ ...m, file: unit.file })) }
      types.push(entry)
      if (!byName.has(entry.name)) byName.set(entry.name, [])
      byName.get(entry.name).push(entry)
    }
  for (const c of types.filter(isImpl)) {
    const decls = byName.get(c.name).filter((o) => !isImpl(o))
    const decl = decls.find((o) => stem(o.file) === stem(c.file)) || (decls.length === 1 ? decls[0] : null)
    if (!decl) continue
    c.owner = decl
    for (const body of c.members) {
      const candidates = decl.members.filter(
        (m) => m.kind === 'method' && m.name === body.name && !m.impl && !m.body,
      )
      const match =
        candidates.find((m) => signature(m.args) === signature(body.args)) ||
        (candidates.length === 1 && c.members.filter((x) => x.name === body.name).length === 1
          ? candidates[0]
          : null)
      if (match) match.impl = body
      else decl.members.push(body)
    }
  }
  for (const c of types) {
    if (!byFile.has(c.file)) byFile.set(c.file, [])
    const fileTypes = byFile.get(c.file)
    if (!fileTypes.includes(c.owner || c)) fileTypes.push(c.owner || c)
  }
  for (const c of types.filter((c) => !c.owner)) {
    c.fields = c.members.filter((m) => m.kind !== 'method')
    c.methods = c.members.filter((m) => m.kind === 'method')
    c.rows = [...c.fields, ...c.methods]
    c.key = c.file + '#' + c.line + '#' + c.name
  }
  return {
    all: types.filter((c) => !c.owner),
    byFile,
    lookup(name) {
      const set = byName.get(name)?.filter((c) => !c.owner) || []
      return set.length === 1 ? set[0] : null
    },
  }
}
const plain = (s) =>
  s
    .replace(/[^\p{L}\p{N}_ .:,*&?·/+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const type = (s) => plain(s).replace(/::/g, '.')
const safeName = (s) => plain(s).replace(/[^_\p{N}\p{L}.]/gu, '_') || 'value'
function row(m) {
  const access = m.access,
    name = safeName(m.name),
    ty = type(m.ty)
  if (m.kind !== 'method') return access + (ty ? ty + ' ' : '') + name
  const args = type(m.args.replace(/=[^,)]*/g, '').replace(/[()]/g, ''))
  return (access + name + '(' + args + ') ' + ty).trimEnd()
}
export function uml(c, index, rows, horizontal) {
  const labels = [c],
    relations = []
  const seen = new Set([c.name])
  function link(name, inheritance) {
    if (!name || seen.has(name) || labels.length >= 5) return
    seen.add(name)
    const ref = index.lookup(name)
    if (!ref && !inheritance) return
    const n = labels.length
    labels.push(ref || { name })
    relations.push(inheritance ? 'C' + n + ' <|-- C0' : 'C0 --> C' + n)
  }
  for (const base of c.bases) link(base.replace(/<.+>/, '').split('::').at(-1), true)
  for (const m of c.fields)
    for (const token of m.ty.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || []) link(token, false)
  const head = ['classDiagram', 'direction ' + (horizontal ? 'LR' : 'TB')]
  for (const [i, k] of labels.entries()) head.push('class C' + i + '["' + plain(k.name) + '"]')
  const source = (members) =>
    [...head, ...members.map((m) => 'C0 : ' + row(m)), ...relations].join('\n') + '\n'
  return { labels, rows, source: source(c.rows), visible: source(rows) }
}

export function flowchart(c, method, horizontal, idx) {
  const b = method.impl || method
  const nodes = [],
    lines = ['flowchart ' + (horizontal ? 'LR' : 'TD')]
  function add(label, kind, member, role) {
    const id = 'N' + nodes.length
    nodes.push({ label, kind, member, role })
    const value = plain(label.replace('()', '')).replace(/:/g, ' ') + (label.endsWith('()') ? '()' : '')
    lines.push(id + '["' + value + '"]:::' + kind)
    return id
  }
  const root = add(method.name + '()', 'selected', method, '구현')
  for (const edge of idx.incoming.get(method) || []) {
    lines.push(
      add(edge.c.name + '.' + edge.m.name + '()', 'caller', edge.m, '호출하는 함수') + ' -->|호출| ' + root,
    )
  }
  for (const { site, target } of idx.outgoing.get(method) || []) {
    const label = (target ? target.c.name + '.' : site.receiver ? site.receiver + '.' : '') + site.name + '()'
    lines.push(
      root +
        ' -->|호출| ' +
        add(label, target ? 'callee' : 'external', target?.m || site, target ? '호출 대상' : '호출 위치'),
    )
  }
  for (const field of new Set((idx.reads.get(method) || []).map((e) => e.field))) {
    lines.push(root + ' -.->|참조| ' + add(field.name, 'field', field, '멤버 변수'))
  }
  for (const [name, ty, line] of b.locals) {
    lines.push(
      root +
        ' -.->|지역| ' +
        add(name + ' · ' + ty, 'local', { file: b.file, line, name, end: line }, '지역 변수'),
    )
  }
  for (const [kind, color] of Object.entries({
    selected: '#66e2c2',
    caller: '#b29afb',
    callee: '#83acff',
    field: '#e8bd82',
    local: '#b6c7df',
    external: '#8898b6',
  })) {
    lines.push(
      'classDef ' + kind + ' fill:#1b2534,stroke:' + color + ',color:' + color + ',stroke-width:1.4px',
    )
  }
  const source = lines.join('\n') + '\n'
  return { nodes, source, visible: source }
}
