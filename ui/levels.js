import { icon } from './icons'

export const pageLength = 7
// Escape characters that Mermaid could read as HTML or delimiters, retaining operators and calls.
const safe = (s) =>
  String(s)
    .replace(/[&"<>#\x60]/g, (c) => '#' + c.charCodeAt(0) + ';')
    .replace(/\s+/g, ' ')
    .trim()
const abbreviated = (text, limit) => (text.length > limit ? text.slice(0, limit - 1) + '…' : text)
const meaningful = (t) => !['module', 'impl'].includes(t.kind)

export function categories(idx, project) {
  const byGroup = new Map()
  const base = project.path.split('/').slice(0, -1).join('/')
  const files = new Set(project.files)
  for (const t of idx.all) {
    if (!files.has(t.file)) continue
    const parts = t.file.split('/').slice(0, -1)
    if (parts[0] === 'Source' && parts[1] === project.name) parts.splice(0, 2)
    else if (base && t.file.startsWith(base + '/')) parts.splice(0, base.split('/').length)
    else if (parts[0] === 'Assets' && parts.length > 1) parts.shift()
    const title = parts[0] || '루트'
    if (!byGroup.has(title)) byGroup.set(title, { name: title, types: [], fields: 0, methods: 0 })
    const group = byGroup.get(title)
    group.types.push(t)
    group.fields += t.fields.length
    group.methods += t.methods.length
  }
  const groups = Array.from(byGroup.values())
  for (const group of groups) {
    group.types.sort((a, b) => Number(meaningful(b)) - Number(meaningful(a)) || a.name.localeCompare(b.name))
    group.count = group.types.filter(meaningful).length
  }
  return groups.sort(
    (a, b) =>
      Number(a.name === 'Plugins') - Number(b.name === 'Plugins') ||
      b.count - a.count ||
      a.name.localeCompare(b.name),
  )
}
function projectEntry(p, i) {
  const file =
    p.files.find((f) => f.startsWith('Source/' + p.name + '/Core/') && f.endsWith('Subsystem.h')) ||
    p.files.find((f) => /\.(?:h|cpp|cs|hpp)$/i.test(f)) ||
    p.files[0]
  return {
    label: p.name,
    sub: p.lang + ' · 파일 ' + p.files.filter((f) => !f.endsWith('proj')).length,
    kind: 'project',
    icon: 'package',
    project: i,
    target: file ? { file, line: 1 } : null,
  }
}
export function structure(model, project, groups, level, group, currentType) {
  const p = model.projects[project]
  if (level === 'solution') {
    return {
      title: model.name,
      subtitle: '프로젝트 ' + model.projects.length,
      items: model.projects.map(projectEntry),
      rootKind: 'solution',
    }
  }
  if (level === 'group' && group) {
    return {
      title: group.name,
      subtitle: '타입 ' + group.count + ' · 함수 ' + group.methods,
      rootKind: 'folder',
      items: group.types.map((t) => ({
        label: t.name,
        icon: t.kind === 'module' ? 'file' : 'layers',
        sub: (t.kind === 'module' ? '파일' : '변수 ' + t.fields.length) + ' · 함수 ' + t.methods.length,
        target: t,
        kind: 'type',
        current: t === currentType,
      })),
    }
  }
  return {
    title: p.name,
    subtitle: '분류 ' + groups.length,
    rootKind: 'package',
    items: groups.map((g) => ({
      label: g.name,
      icon: 'folder',
      sub: '타입 ' + g.count + ' · 함수 ' + g.methods + ' · 변수 ' + g.fields,
      kind: 'group',
      group: g,
      target: g.types.includes(currentType) ? currentType : g.types[0],
      current: g.types.includes(currentType),
    })),
  }
}
const colors = {
  project: 'var(--detail)',
  group: 'var(--secondary)',
  type: 'var(--detail)',
  current: 'var(--primary)',
  root: 'var(--primary)',
  분기: 'var(--warm)',
  반환: 'var(--secondary)',
  선언: 'var(--detail)',
  호출: 'var(--primary)',
  반복: 'var(--warm)',
  대입: 'var(--detail)',
  참조: 'var(--warm)',
  이동: 'var(--secondary)',
}
export function statements(c, m) {
  const impl = m.impl || m
  const method = m.kind === 'method'
  const items = []
  if (method) {
    for (const step of impl.steps) {
      items.push({
        label: step.label,
        sub: 'L' + step.line + ' · ' + step.kind,
        kind: step.kind,
        depth: Math.max(0, Math.floor((step.depth - 1) / 2)),
        line: step.line,
        target: {
          file: impl.file,
          line: step.line,
          name: step.label.trim().match(/^[\p{L}\p{N}_]+/u)?.[0],
          column: step.column,
          end: step.end,
        },
        icon: 'code',
      })
    }
    if (!items.length)
      items.push({
        label: m.name + (m.args || '()'),
        sub: 'L' + impl.line + ' · ' + (impl.body ? '본문' : '선언'),
        kind: '선언',
        target: impl,
      })
  } else {
    items.push({ label: m.ty + ' ' + m.name, sub: 'L' + m.line + ' · 선언', kind: '선언', target: m })
    for (const f of c.methods) {
      const body = f.impl || f
      if (!Object.hasOwn(body.uses, m.name)) continue
      for (const line of body.uses[m.name]) {
        const hit = body.steps.find((s) => s.line <= line && s.end >= line)
        items.push({
          label: hit?.label || f.name + '()',
          sub: 'L' + line + ' · ' + f.name + '()',
          kind: '참조',
          target: { file: body.file, line, name: m.name },
        })
      }
    }
  }
  return {
    title: m.name + (method ? '()' : ''),
    subtitle: method ? '소스 순서' : '변수 사용처',
    rootKind: 'code',
    items,
    detail: true,
  }
}
export function levelDiagram(info, requested, horizontal) {
  const pages = Math.max(1, Math.ceil(info.items.length / pageLength))
  const page = Math.max(0, Math.min(pages - 1, requested))
  const first = page * pageLength,
    items = info.items.slice(first, first + pageLength)
  const root = { label: info.title, sub: info.subtitle, icon: info.rootKind, kind: 'root' }
  const nodes = [root, ...items]
  const source = (list, slots) => {
    const dir = info.detail ? (horizontal ? 'LR' : 'TD') : horizontal ? 'TD' : 'LR'
    const lines = ['flowchart ' + dir]
    if (!slots && info.detail) lines.push('%% ' + safe(info.title) + ' · ' + info.subtitle)
    const add = (node, i) => {
      const width = info.detail ? 52 : i === 0 ? 18 : 32
      const title = slots ? '0'.repeat(width) : safe(node.label)
      const sub = slots ? '0'.repeat(width) : safe(node.sub)
      lines.push('N' + i + '["' + title + '<br/>' + sub + '"]')
    }
    if (!info.detail) add(root, 0)
    list.forEach((node, k) => {
      add(node, k + 1)
      if (!info.detail) lines.push('N0 --> N' + (k + 1))
      else if (k > 0) lines.push('N' + k + ' -.- N' + (k + 1))
    })
    return lines.join('\n') + '\n'
  }
  return { page, pages, nodes, info, source: source(info.items, false), visible: source(items, true) }
}
function svg(tag, attrs, label) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
  if (label) n.textContent = label
  return n
}
export function decorateLevel(node, entry, detail) {
  const rect = node.querySelector('rect')
  if (!rect) return
  const { width: w, height: h } = rect.getBBox()
  const x = -w / 2,
    y = -h / 2
  const tone = colors[entry.current ? 'current' : entry.kind] || 'var(--detail)'
  node.classList.add('levelCard')
  node.dataset.kind = entry.kind
  node.dataset.label = entry.label
  node.dataset.targetLine = entry.target?.line || ''
  if (entry.target?.column !== undefined) node.dataset.column = entry.target.column
  const card = svg('rect', {
    class: 'levelFrame',
    x,
    y,
    width: w,
    height: h,
    rx: 9,
    style:
      'fill:' +
      (entry.current || entry.kind === 'root' ? 'var(--soft)' : 'var(--surface)') +
      ';stroke:' +
      (entry.current || entry.kind === 'root' ? tone : 'var(--outline)') +
      ';stroke-width:1.3px',
  })
  node.replaceChildren(card)
  const offset = detail ? 16 + Math.min(4, entry.depth || 0) * 12 : 49
  if (!detail) {
    const glyph = icon(entry.icon, 18, tone)
    glyph.setAttribute('x', x + 18)
    glyph.setAttribute('y', -9)
    node.append(
      svg('rect', {
        x: x + 11,
        y: -16,
        width: 32,
        height: 32,
        rx: 8,
        style: 'stroke:none;fill:' + tone + ';fill-opacity:0.12',
      }),
      glyph,
    )
  } else {
    node.append(
      svg('rect', {
        x: x + 1,
        y: y + 6,
        width: 3,
        height: h - 12,
        rx: 1,
        style: 'fill:' + tone + ';stroke:none',
      }),
    )
  }
  const caption = svg(
    'text',
    {
      x: x + offset,
      y: detail ? 16 : -4,
      class: 'cardTitle',
      style: 'fill:' + (detail ? 'var(--text)' : tone),
    },
    abbreviated(entry.label, detail ? 54 : 36),
  )
  const sub = svg(
    'text',
    {
      x: x + offset,
      y: detail ? -7 : 16,
      class: 'cardSub',
      style: 'fill:' + (detail ? tone : 'var(--muted)'),
    },
    entry.sub,
  )
  node.append(caption, sub)
  for (const line of [caption, sub]) {
    const max = w - offset - 11,
      orig = line.textContent
    let n = orig.length
    while (n > 2 && line.getComputedTextLength() > max) line.textContent = orig.slice(0, --n) + '…'
  }
}
