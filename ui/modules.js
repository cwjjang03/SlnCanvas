import { systemMap } from './atlas'
import { make } from './insight'

// Each view is a one-hop neighborhood. The trail keeps the route through larger graphs.
export function architecture(api) {
  const { body, data, ctx, tools, chip, hint, result, section, list, enginePage } = api
  const { idx, model, project, file } = ctx
  const graph = new Map()
  const parent = (f) => f.slice(0, f.lastIndexOf('/') + 1)
  const moduleMode = data.project.length > 0 || file.startsWith('UE:/')
  const nodes = moduleMode
    ? [...data.project, ...(data.engine || [])]
    : model.projects.map((p, i) => ({ ...p, id: i, file: p.path })).filter((p) => !p.engine)
  const add = (id, name, file, p) =>
    graph.set(id, { id, name, file, p, incoming: new Map(), outgoing: new Map() })
  for (const n of nodes) {
    const id = moduleMode ? n.name : n.id
    if (!graph.has(id)) add(id, n.name, n.file, n)
  }
  const link = (a, b, kind) => {
    if (a === b || !graph.has(a) || !graph.has(b)) return
    const source = graph.get(a),
      target = graph.get(b)
    if (!source.outgoing.has(b)) {
      const labels = new Map()
      source.outgoing.set(b, labels)
      target.incoming.set(a, labels)
    }
    const tags = source.outgoing.get(b)
    tags.set(kind, (tags.get(kind) || 0) + 1)
  }
  if (moduleMode) {
    for (const n of [...graph.values()])
      for (const [dep, kinds] of Object.entries(n.p.deps)) {
        if (!graph.has(dep)) add(dep, dep)
        for (const kind of kinds) link(n.id, dep, kind)
      }
  } else {
    for (const [a, b] of model.edges) link(a, b, 'SLN')
    for (const edges of idx.outgoing.values())
      for (const { c, target } of edges) if (target) link(c.project, target.c.project, 'Calls')
  }
  const start = moduleMode
    ? nodes.filter((n) => file.startsWith(parent(n.file))).sort((a, b) => b.file.length - a.file.length)[0]
        ?.name ||
      data.project.find((n) => n.name === model.projects[project].name)?.name ||
      nodes[0]?.name
    : project
  if (!graph.has(start)) {
    body.replaceChildren(hint('표시할 모듈이 없습니다.'))
    return
  }
  const trail = [start]
  const search = make('input')
  search.id = 'moduleSearch'
  search.placeholder = moduleMode ? '모듈 이름으로 이동' : '프로젝트 이름으로 이동'
  const found = make('div', 'moduleFound')
  const map = make('div')
  const all = [...graph.values()]
  function visit(id) {
    if (id !== trail.at(-1)) trail.push(id)
    draw()
  }
  search.oninput = () => {
    const query = search.value.trim().toLowerCase()
    found.replaceChildren()
    if (!query) return
    const items = all
      .filter((n) => n.name.toLowerCase().includes(query))
      .sort(
        (a, b) =>
          Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query)) ||
          a.name.length - b.name.length,
      )
    if (!items.length) found.append(hint('검색 결과가 없습니다.'))
    for (const n of items.slice(0, 12)) found.append(chip(n.name, () => visit(n.id)))
  }
  search.onkeydown = (e) => {
    if (e.key === 'Enter') found.querySelector('button')?.click()
  }
  const atlas = make('div')
  const moduleView = make('div')
  moduleView.append(search, found, map)
  const view = (next) => {
    moduleView.hidden = next
    atlas.hidden = !next
    if (next && !atlas.childElementCount) systemMap(api, atlas)
    moduleBtn.setAttribute('aria-pressed', String(!next))
    systemBtn.setAttribute('aria-pressed', String(next))
  }
  const moduleBtn = chip('모듈', () => view(false)),
    systemBtn = chip('시스템 지도', () => view(true))
  systemBtn.id = 'systemMap'
  body.replaceChildren(tools(moduleBtn, systemBtn), moduleView, atlas)
  view(false)
  function draw() {
    search.value = ''
    found.replaceChildren()
    map.replaceChildren()
    body.scrollTop = 0
    const node = graph.get(trail.at(-1))
    const path = make('div', 'moduleTrail')
    trail.forEach((id, i) => {
      if (i && i < trail.length - 4) return
      if (i) path.append(make('span', '', i === trail.length - 4 && i > 1 ? '…' : '›'))
      path.append(
        chip(graph.get(id).name, () => {
          trail.length = i + 1
          draw()
        }),
      )
    })
    map.append(path)
    const canvas = make('div', 'moduleMap')
    const focus = make('div', 'moduleCenter')
    focus.append(
      make(
        'small',
        '',
        moduleMode ? (node.file?.startsWith('UE:/') ? 'UE' : node.file ? 'Build.cs' : 'External') : 'SLN',
      ),
      make('b', '', node.name),
    )
    const column = (edges, title) => {
      const col = make('div', 'moduleSide')
      section(col, title, edges.size)
      const rows = make('div', 'moduleRows')
      if (!edges.size) rows.append(make('span', 'navHint', '—'))
      list(
        rows,
        [...edges].map(([id, tags]) => () => {
          const n = graph.get(id)
          const button = chip(n.name, () => visit(id))
          button.className = 'moduleNode'
          button.title = [n.name, n.file].filter(Boolean).join('\n')
          button.dataset.module = n.name
          button.append(
            make('small', '', [...tags].map(([k, v]) => (k === 'Calls' ? k + ' × ' + v : k)).join(' · ')),
          )
          return button
        }),
      )
      col.append(rows)
      return col
    }
    canvas.append(
      column(node.incoming, '사용 주체'),
      make('b', 'navArrow', '→'),
      focus,
      make('b', 'navArrow', '→'),
      column(node.outgoing, '의존 대상'),
    )
    map.append(
      canvas,
      hint(
        moduleMode
          ? '화살표는 의존 방향입니다. Build.cs에 적힌 모듈을 표시하며 조건문은 평가하지 않습니다.'
          : '화살표는 프로젝트 참조와 정적 호출 방향입니다.',
      ),
    )
    if (!node.file) return
    if (moduleMode)
      map.append(result({ file: node.file, line: 1 }, node.name + '.Build.cs', '규칙', node.file))
    const folder = parent(node.file)
    if (node.file.startsWith('UE:/')) {
      map.append(tools(chip('이 모듈의 소스 찾기', () => enginePage('files', '', folder, true))))
    }
    const match = (f) => (moduleMode ? f.startsWith(folder) : node.p.files.includes(f))
    const types = idx.all.filter((c) => match(c.file) && c.kind !== 'module')
    section(map, '분석된 타입', types.length)
    const rows = make('div')
    map.append(rows)
    list(
      rows,
      types.map((c) => () => result(c, c.name, c.kind, c.bases.join(' · ') || c.file)),
    )
    if (!types.length && !node.file.startsWith('UE:/')) {
      const files = moduleMode
        ? [...new Set(model.projects.flatMap((p) => p.files).filter(match))]
        : node.p.files
      list(
        map,
        files.map((file) => () => result({ file, line: 1 }, file)),
      )
    }
  }
  draw()
}
