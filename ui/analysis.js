import { $, make, action, variables } from './insight'
import { diffLines } from 'diff'
import { toSvg, toPng } from 'html-to-image'

export function selected(ctx) {
  const { type: c, maps: s } = ctx
  if (!c) return null
  if (s.enabled && s.view === 'dataView') {
    const v = variables(c).find((v) => v.key === s.variableKey)
    return v?.field || v?.owner || ctx.active
  }
  if (s.enabled && s.view === 'flowView' && s.methodPin)
    return c.methods.find((m) => m.name === s.methodPin.name && m.args === s.methodPin.args) || ctx.active
  return ctx.active
}
export async function graphImage(el, ext, save) {
  if (!el) throw Error('Open a graph first')
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  const width = Math.ceil(Math.max(el.scrollWidth, el.clientWidth)),
    height = Math.ceil(Math.max(el.scrollHeight, el.clientHeight))
  if (!width || !height) throw Error('Graph is empty')
  const opts = {
    width,
    height,
    style: { transform: 'none', position: 'relative', top: '0', left: '0', overflow: 'visible', margin: '0' },
    backgroundColor: bg,
    skipFonts: true,
    pixelRatio: Math.min(2, 12000 / width, 12000 / height, Math.sqrt(32000000 / (width * height))),
  }
  const url = ext === 'png' ? await toPng(el, opts) : await toSvg(el, opts)
  return save(ext, ext === 'png' ? url.split(',')[1] : decodeURIComponent(url.slice(url.indexOf(',') + 1)))
}
export function scene(host, nodes, edges, save) {
  if (!nodes.length) return
  const wrap = make('div', 'diagramScroll'),
    world = make('div', 'trail')
  const counts = new Map()
  const byId = new Map()
  let height = 0,
    width = 0
  for (const n of nodes) {
    const col = n.level || 0
    const y = counts.get(col) || 0
    n.x = 20 + col * 254
    n.y = 20 + y * 82
    counts.set(col, y + 1)
    height = Math.max(height, n.y + 82)
    width = Math.max(width, n.x + 218)
    byId.set(n.id, n)
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', width)
  svg.setAttribute('height', height)
  world.style.width = width + 'px'
  world.style.height = height + 'px'
  world.append(svg)
  const lines = new Set()
  for (const [from, to] of edges) {
    const a = byId.get(from),
      b = byId.get(to)
    if (!a || !b || a === b) continue
    const key = [a.x, a.y, b.x, b.y].join()
    if (lines.has(key)) continue
    lines.add(key)
    const path = document.createElementNS(svg.namespaceURI, 'path')
    const x = a.x + 194,
      y = a.y + 30,
      tx = b.x,
      ty = b.y + 30
    const d =
      tx > x
        ? 'C' + (x + 36) + ' ' + y + ' ' + (tx - 36) + ' ' + ty + ' ' + tx + ' ' + ty
        : 'h12 V' + (ty - 37) + ' H' + (tx - 10) + ' V' + ty + ' H' + tx
    path.setAttribute('d', 'M' + x + ' ' + y + ' ' + d + ' m-6 -4 l6 4 -6 4')
    svg.append(path)
  }
  for (const n of nodes) {
    const b = action('trailNode ' + (n.tone || ''), '', n.open, n.title || [n.label, n.detail].join('\n'))
    b.append(make('strong', '', n.label), make('small', '', n.detail))
    b.style.left = n.x + 'px'
    b.style.top = n.y + 'px'
    b.onpointerenter = () => {
      for (const item of nodes)
        item.el?.classList.toggle(
          'lit',
          n === item ||
            edges.some(([f, t]) => (f === n.id && t === item.id) || (t === n.id && f === item.id)),
        )
    }
    b.onpointerleave = () => nodes.forEach((x) => x.el.classList.remove('lit'))
    n.el = b
    world.append(b)
  }
  wrap.append(world)
  const tools = make('div', 'toolActions')
  for (const ext of ['png', 'svg'])
    tools.append(action('mini', ext.toUpperCase(), () => graphImage(world, ext, save)))
  const fit = action('mini', '맞춤', () => {
    world.style.zoom = world.style.zoom
      ? ''
      : String(Math.min(1, wrap.clientWidth / width, wrap.clientHeight / height))
  })
  tools.append(fit)
  host.append(tools, wrap)
}
export function projects(ctx, host, open, save) {
  const { projects, edges } = ctx.model,
    levels = projects.map(() => 0)
  // Collapse cyclic dependencies into one column by keeping a visited set.
  const incoming = new Set(edges.map((e) => e[1]))
  const queue = projects.flatMap((_, i) => (incoming.has(i) ? [] : [i]))
  const visited = new Set()
  for (const i of queue) {
    if (visited.has(i)) continue
    visited.add(i)
    for (const [a, b] of edges)
      if (a === i && !visited.has(b)) {
        levels[b] = Math.max(levels[b], levels[a] + 1)
        queue.push(b)
      }
  }
  host.append(make('p', 'lead', '프로젝트 → 참조하는 프로젝트'))
  scene(
    host,
    projects.map((p, i) => ({
      id: i,
      label: p.name,
      detail: p.lang + ' · ' + p.files.length + ' files',
      level: levels[i],
      tone: ctx.project === i ? 'seed' : '',
      open: () => open(i),
    })),
    edges,
    save,
  )
  for (const [a, b] of edges)
    host.append(action('toolRow', projects[a].name + ' → ' + projects[b].name, () => open(b)))
}
export function impact(ctx, host, open, save, links) {
  const { idx } = ctx
  const m = selected(ctx)
  const list = make('select', 'wide')
  const locals = ctx.type ? variables(ctx.type).filter((v) => v.owner) : []
  const choices = [...(ctx.type?.rows || []), ...locals]
  for (const v of choices) {
    const label = v.owner ? v.owner.name + ' / ' + v.name : v.name + v.args
    const active = v.owner ? ctx.maps.view === 'dataView' && ctx.maps.variableKey === v.key : v === m
    list.add(new Option(label + ' · L' + v.line, String(list.length), false, active))
  }
  const result = make('div')
  const check = action('mini', '정밀 분석', links)
  host.append(list, check, result)
  if (!list.length) {
    result.textContent = '함수나 변수를 먼저 선택하세요.'
    return
  }
  function paint() {
    result.replaceChildren()
    const first = choices[list.selectedIndex]
    const queue = [first],
      levels = new Map([[first, 0]]),
      edges = [],
      sites = []
    for (const child of queue) {
      const references = child.owner
        ? child.sites.map((site) => ({ m: child.owner, c: ctx.type, site }))
        : (child.kind === 'method' ? idx.incoming : idx.uses).get(child) || []
      for (const edge of references) {
        const parent = edge.m
        if (!levels.has(parent)) {
          levels.set(parent, levels.get(child) + 1)
          queue.push(parent)
        }
        edges.push([child, parent])
        sites.push({ edge, child })
      }
    }
    result.append(make('p', 'lead', '변경 대상 → 직접 사용처 → 상위 호출자 · ' + (queue.length - 1)))
    const nodes = queue.slice(0, 220).map((v) => {
      const c = idx.owners.get(v.owner || v)
      return {
        id: v,
        label: c.name + '.' + v.name,
        detail: ctx.model.projects[c.project]?.name + ' · L' + v.line,
        level: levels.get(v),
        tone: v === first ? 'seed' : '',
        open: () => (v.owner ? open(null, null, v.sites[0]) : open(c, v)),
      }
    })
    scene(result, nodes, edges, save)
    if (queue.length > 220)
      result.append(make('p', '', '그래프는 220개까지 표시합니다. 아래에 전체 호출 위치가 있습니다.'))
    for (const { edge, child } of sites)
      result.append(
        action(
          'toolRow',
          edge.c.name +
            '.' +
            edge.m.name +
            ' → ' +
            child.name +
            ' · ' +
            edge.site.file +
            ' L' +
            edge.site.line +
            ' ' +
            (edge.site.op || edge.engine || ''),
          () => open(null, null, edge.site),
        ),
      )
    if (first.kind === 'method') {
      const calls = idx.outgoing.get(first) || []
      if (calls.length) result.append(make('h4', '', '직접 호출'))
      for (const e of calls)
        result.append(
          action(
            'toolRow',
            (e.target?.c.name || e.site.receiver || '?') +
              '.' +
              e.site.name +
              ' · L' +
              e.site.line +
              ' · ' +
              (e.target ? e.engine : '?'),
            () =>
              e.target
                ? open(e.target.c, e.target.m)
                : window.dispatchEvent(new CustomEvent('inspectCalls', { detail: [e] })),
          ),
        )
    }
  }
  list.onchange = paint
  paint()
}
export function compare(host, oldText, newText) {
  const view = make('div', 'codeDiff')
  let a = 1,
    b = 1
  const changes = diffLines(oldText, newText, { timeout: 1300 })
  if (!changes) {
    host.append(make('p', '', 'Diff timeout'))
    return
  }
  let total = 0
  for (const part of changes) {
    const rows = part.value.replace(/\n$/, '').split('\n')
    for (let i = 0; i < rows.length; i++) {
      if (total > 8000) {
        view.append(make('p', '', '… 8,000 lines'))
        host.append(view)
        return
      }
      const left = part.added ? '' : a++,
        right = part.removed ? '' : b++
      if (!part.added && !part.removed && i > 3 && i < rows.length - 4) {
        if (i === 4) view.append(make('div', 'folded', '··· ' + (rows.length - 8) + ' ···'))
        continue
      }
      const line = make('div', part.added ? 'ins' : part.removed ? 'del' : '')
      line.append(
        make('small', '', left),
        make('small', '', right),
        make('code', '', (part.added ? '+ ' : part.removed ? '- ' : '  ') + rows[i]),
      )
      view.append(line)
      total++
    }
  }
  host.append(view)
}
export async function gitView(ctx, host, call, open, save) {
  const bar = make('form', 'toolActions')
  const input = (value, placeholder) => {
    const i = make('input')
    i.value = value
    i.placeholder = placeholder
    return i
  }
  const from = input('HEAD', 'HEAD~1'),
    to = input('', '작업 폴더')
  const run = make('button', 'primary', '비교')
  bar.append(from, make('span', '', '→'), to, run)
  const result = make('div')
  host.append(
    bar,
    make('p', 'lead', '비교할 커밋 또는 브랜치를 입력하세요. 오른쪽을 비우면 디스크 내용과 비교합니다.'),
    result,
  )
  bar.onsubmit = async (e) => {
    e?.preventDefault()
    run.disabled = true
    result.textContent = 'Git …'
    try {
      const data = await call('changes', {
        solution: ctx.model.path,
        from: from.value.trim(),
        to: to.value.trim(),
      })
      result.replaceChildren(
        make(
          'p',
          'lead',
          data.from.slice(0, 9) +
            ' → ' +
            (data.to?.slice(0, 9) || 'Working tree') +
            ' · ' +
            data.rows.length +
            ' files',
        ),
      )
      const pane = make('div'),
        nodes = [],
        edges = [],
        list = make('div')
      const changed = new Map()
      const connections = make('details', 'gitArchitecture')
      const summary = make('summary', '', '의존 관계 변경')
      connections.append(summary)
      let linkCount = 0
      for (const row of data.rows) {
        const { file, before, after } = row
        const show = () => {
          pane.replaceChildren(make('h4', '', file))
          compare(pane, before, after)
          pane.scrollIntoView({ block: 'nearest' })
        }
        const button = action('toolRow', file, show)
        list.append(button)
        const links = (unit) =>
          new Set([
            ...unit.includes.map(([name]) => '#include ' + name),
            ...unit.classes.flatMap((c) => [
              ...c.bases.map((name) => c.name + ' → ' + name),
              ...c.members.flatMap((m) =>
                (m.invocations || []).map(
                  (s) => c.name + '::' + m.name + ' → ' + [s.receiver, s.name].filter(Boolean).join('.'),
                ),
              ),
            ]),
          ])
        const beforeAfter = []
        const versions = await Promise.all(
          [before, after].map(async (text, i) => {
            const unit = await call('parse', { file, text })
            beforeAfter[i] = links(unit)
            const lines = text.split('\n')
            return new Map(
              unit.classes.flatMap((c) =>
                c.members.map((m) => [
                  c.name + '.' + m.name + m.args,
                  { m, c, body: lines.slice(m.line - 1, m.end).join('\n') },
                ]),
              ),
            )
          }),
        )
        const [old, current] = versions
        for (const [i, values] of beforeAfter.entries())
          for (const link of values) {
            if (beforeAfter[1 - i].has(link)) continue
            linkCount++
            connections.append(action('toolRow', (i ? '+ ' : '− ') + link, show, file))
          }
        for (const key of new Set([...old.keys(), ...current.keys()])) {
          if (old.get(key)?.body === current.get(key)?.body) continue
          const { c, m } = current.get(key) || old.get(key)
          const live = ctx.idx.byFile.get(file)?.find((v) => v.name === c.name)
          const member = live?.rows.find(
            (v) => v.name === m.name && (v.args === m.args || v.impl?.args === m.args),
          )
          const prefix = old.has(key) ? (current.has(key) ? 'Δ ' : '− ') : '+ '
          const go = () => (!data.to && member && current.has(key) ? open(live, member) : show())
          list.append(action('toolRow subRow', prefix + key + ' · L' + m.line, go))
          const id = member || file + '#' + key
          if (member) changed.set(member, id)
          nodes.push({
            id,
            label: prefix + c.name + '.' + m.name,
            detail: file + ' · L' + m.line,
            level: 0,
            tone: 'seed',
            open: go,
          })
        }
      }
      const known = new Set(changed.keys())
      for (const m of changed.keys())
        for (const edge of (m.kind === 'method' ? ctx.idx.incoming : ctx.idx.uses).get(m) || []) {
          edges.push([m, edge.m])
          if (!known.has(edge.m)) {
            known.add(edge.m)
            nodes.push({
              id: edge.m,
              label: edge.c.name + '.' + edge.m.name,
              detail: edge.site.file + ' L' + edge.site.line,
              level: 1,
              open: () => open(null, null, edge.site),
            })
          }
        }
      if (linkCount) {
        summary.textContent += ' · ' + linkCount
        result.append(connections)
      }
      if (nodes.length) result.append(make('p', 'lead', '변경한 심볼 → 현재 솔루션의 사용처'))
      scene(result, nodes.slice(0, 180), edges, save)
      if (nodes.length > 180) result.append(make('small', '', '180 / ' + nodes.length))
      result.append(list, pane)
      if (data.omitted.length) result.append(make('pre', '', data.omitted.join('\n')))
    } catch (e) {
      result.textContent = e.message
    } finally {
      run.disabled = false
    }
  }
  await bar.onsubmit()
}
