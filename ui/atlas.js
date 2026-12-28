import { make } from './insight'
import { methodName } from './signals'

export function systemMap({ ctx, tools, chip, hint, section, result, list, visit, analysis }, host) {
  const { idx, model } = ctx
  const groupOf = (c) => {
    const dir = c.file.split('/').slice(0, -1)
    const module = dir.lastIndexOf('Source')
    const rest = dir
      .slice(module >= 0 ? module + 2 : 0)
      .filter((s) => !['Public', 'Private', 'Classes', 'Internal', 'src'].includes(s))
    const p = model.projects[c.project]?.name || ''
    return (
      [p, (module >= 0 ? dir[module + 1] : '') || p, rest[0] && rest[0] !== p ? rest[0] : rest[1] || 'Root']
        .filter((v, i, a) => v && v !== a[i - 1])
        .join(' / ') || 'Root'
    )
  }
  const systems = new Map(),
    owner = new Map()
  for (const c of idx.all) {
    const name = groupOf(c)
    if (!systems.has(name)) systems.set(name, { name, classes: [], in: new Map(), out: new Map() })
    const node = systems.get(name)
    node.classes.push(c)
    owner.set(c, node)
  }
  const routes = []
  function link(from, target, site, kind) {
    if (!from || !target) return
    const a = owner.get(from.c),
      b = owner.get(target.c)
    if (!a || !b) return
    const route = { a, b, from, target, site, kind }
    routes.push(route)
    if (a === b) return
    for (const [store, node] of [
      [a.out, b],
      [b.in, a],
    ]) {
      if (!store.has(node)) store.set(node, [])
      store.get(node).push(route)
    }
  }
  for (const edges of idx.outgoing.values()) for (const e of edges) link(e, e.target, e.site, '호출')
  for (const e of idx.signals.rows) link(e.from, e.target, e.site, e.kind + (e.uncertain ? ' ?' : ''))
  for (const c of idx.all)
    for (const name of c.bases) {
      const parent = idx.lookup(name)
      if (parent) link({ c }, { c: parent }, c, '상속')
    }
  const root = make('div', 'systemAtlas')
  const path = make('div', 'moduleTrail')
  const filter = make('input', 'investSearch')
  filter.placeholder = '시스템, 타입, 함수 필터'
  const summary = make('div')
  const view = make('div')
  host.append(root)
  const key = 'systems:' + model.path
  let pins = []
  try {
    const data = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(data)) pins = data.filter((n) => systems.has(n))
  } catch {}
  let state = [],
    zoom = 1
  const go = (...args) => {
    state = args
    filter.value = ''
    draw()
  }
  const zoomBy = (d) => {
    zoom = Math.min(1.5, Math.max(0.75, zoom + d))
    view.style.zoom = zoom
  }
  const top = tools(
    chip('현재 위치', () => ctx.type && go(owner.get(ctx.type), ctx.type)),
    chip('−', () => zoomBy(-0.1)),
    chip('+', () => zoomBy(0.1)),
    chip('맞춤', () => zoomBy(1 - zoom)),
  )
  root.append(
    top,
    path,
    filter,
    summary,
    view,
    hint('항목을 눌러 확대하고 경로를 눌러 돌아갑니다. Ctrl+휠로 크기를 조절합니다.'),
  )
  root.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 0.1 : -0.1)
    },
    { passive: false },
  )
  const title = (t) => (t.m ? methodName(t) : t.c.name)
  function item(name, detail, fn) {
    const b = chip(name, fn)
    b.className = 'atlasItem'
    b.append(make('small', '', detail))
    return b
  }
  filter.oninput = draw
  function draw() {
    const [sys, type, method] = state
    const query = filter.value.toLowerCase()
    const match = (s) => s.toLowerCase().includes(query)
    path.replaceChildren(chip('전체 시스템', () => go()))
    state.forEach((n, i) =>
      path.append(
        make('span', '', '›'),
        chip(n.name, () => go(...state.slice(0, i + 1))),
      ),
    )
    view.replaceChildren()
    summary.replaceChildren()
    if (!sys) {
      section(summary, '시스템', systems.size)
      summary.append(hint('경로별 분류 · 들어오는 연결 ←  /  나가는 연결 →'))
      const groups = [...systems.values()].filter(
        (g) => match(g.name) || g.classes.some((c) => match(c.name) || c.rows.some((m) => match(m.name))),
      )
      groups.sort(
        (a, b) =>
          Number(pins.includes(b.name)) - Number(pins.includes(a.name)) ||
          b.classes.length - a.classes.length,
      )
      for (const g of groups) {
        const row = make('div', 'atlasGroup')
        const total = [...g.out.values()].reduce((a, x) => a + x.length, 0)
        const main = item(g.name, g.classes.length + ' types   ← ' + g.in.size + '   → ' + g.out.size, () =>
          go(g),
        )
        const mark = chip(pins.includes(g.name) ? '★' : '☆', () => {
          pins = pins.includes(g.name) ? pins.filter((n) => n !== g.name) : [...pins, g.name]
          localStorage.setItem(key, JSON.stringify(pins))
          draw()
        })
        mark.title = '즐겨찾기'
        row.append(mark, main)
        const links = make('div', 'atlasLinks')
        for (const [dest, edges] of [...g.out].sort((a, b) => b[1].length - a[1].length).slice(0, 3)) {
          const b = chip('→ ' + dest.name.split(' / ').at(-1) + '  ' + edges.length, () => go(dest))
          b.title = g.name + ' → ' + dest.name + '   ' + edges.length + ' / ' + total
          links.append(b)
        }
        row.append(links)
        view.append(row)
      }
      return
    }
    if (!type) {
      for (const [direction, neighbors] of [
        ['←', sys.in],
        ['→', sys.out],
      ]) {
        const bar = tools()
        for (const [g, edges] of neighbors) {
          const pill = chip(direction + ' ' + g.name + ' × ' + edges.length, () => go(g))
          pill.title = edges
            .slice(0, 10)
            .map((e) => title(e.from) + ' → ' + title(e.target))
            .join('\n')
          bar.append(pill)
        }
        summary.append(bar)
      }
      const rows = sys.classes.filter((c) => match(c.name) || c.rows.some((m) => match(m.name)))
      section(view, '타입과 상속', rows.length)
      list(
        view,
        rows.map(
          (c) => () =>
            item(
              c.name,
              [c.bases.join(', '), c.methods.length + ' methods'].filter(Boolean).join(' · '),
              () => go(sys, c),
            ),
        ),
      )
      return
    }
    if (!method) {
      summary.append(result(type, type.name, type.kind, type.file))
      const rows = type.rows.filter((m) => match(m.name))
      section(view, '함수와 변수', rows.length)
      list(
        view,
        rows.map(
          (m) => () =>
            item(
              m.name + m.args,
              m.kind === 'method'
                ? '← ' + (idx.incoming.get(m)?.length || 0) + '   → ' + (idx.outgoing.get(m)?.length || 0)
                : m.ty,
              () => go(sys, type, m),
            ),
        ),
      )
    } else {
      const selected = { c: type, m: method }
      summary.append(
        tools(
          chip(method.kind === 'method' ? '조건별 실행 흐름' : '변수 추적', () => visit(selected)),
          chip('영향 분석', () => analysis(selected)),
        ),
      )
      summary.append(result(method.impl || method, methodName(selected), '코드'))
    }
    const edges = routes.filter(
      (r) =>
        [r.from, r.target].some((t) => t.c === type && (!method || t.m === method)) &&
        match(title(r.from) + ' ' + title(r.target)),
    )
    const block = make('div')
    section(block, '연결 근거', edges.length)
    view.append(block)
    list(
      block,
      edges.map((e) => () => result(e.site, title(e.from) + ' → ' + title(e.target), e.kind)),
    )
  }
  draw()
}
