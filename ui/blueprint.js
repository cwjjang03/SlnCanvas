import { scenarios } from './scenarios'
import ELK from 'elkjs/lib/elk-api'
import { make, action, btn, pick, role, variables, tagTarget } from './insight'
import { icon } from './icons'
let elk
async function arrange(graph) {
  if (!elk) elk = new ELK({ workerUrl: '/elk.js' })
  let timer
  try {
    return await Promise.race([
      elk.layout(graph),
      new Promise((_, fail) => {
        timer = setTimeout(() => fail(Error('배치 시간 초과')), 9000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
function svg(tag, attrs) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, val] of Object.entries(attrs)) n.setAttribute(key, val)
  return n
}
const tones = {
  시작: ['mint', 'graph'],
  종료: ['purple', 'stop'],
  반환: ['purple', 'up'],
  예외: ['purple', 'warn'],
  분기: ['gold', 'branch'],
  반복: ['gold', 'refresh'],
  선택: ['gold', 'branch'],
  대입: ['blue', 'data'],
  선언: ['blue', 'box'],
  데이터: ['blue', 'data'],
  초기화: ['blue', 'data'],
  호출: ['mint', 'code'],
}
function describe(node, m, c) {
  const label = node.label.replace(/;$/, '')
  if (node.kind === '시작') return role(m).text
  if (node.kind === '종료') return '마지막 문장까지 도달'
  if (node.kind === '반환') return label === 'return' ? '즉시 함수 종료' : '결과 반환 후 종료'
  if (node.kind === '대입') return '변수 값 변경'
  if (node.kind === '선언') return '지역 변수 생성'
  if (node.kind === '반복') return '조건을 확인하고 반복'
  if (node.kind === '선택') return '값에 맞는 경로 선택'
  if (node.kind === '데이터') return '클릭하여 사용처 추적'
  if (node.kind === '분기') {
    const symbol = c.rows.find((x) => label === x.name || label === x.name + '()')
    return symbol ? role(symbol).text : '조건에 따라 예 또는 아니요'
  }
  if (node.kind === '호출') {
    if (/\.Broadcast\(/.test(label)) return '이벤트 구독자에게 알림'
    if (/^(UE_LOG|LOG_\w+)\(/.test(label)) return '로그 기록'
    const fn = c.methods.find((f) => label.startsWith(f.name + '('))
    return fn ? role(fn).text : '함수 호출'
  }
  return node.kind
}
function belongs(site, node) {
  if (['시작', '종료', '데이터'].includes(node.kind)) return false
  return (
    (site.line > node.line || (site.line === node.line && site.column >= node.column)) &&
    (site.line < node.end || (site.line === node.end && site.column < node.until))
  )
}
function reachable(nodes, start, choices) {
  const seen = new Set(),
    pending = [start]
  while (pending.length) {
    const id = pending.pop()
    if (seen.has(id)) continue
    seen.add(id)
    const node = nodes[id]
    node.links.forEach(([dest], i) => {
      if (!choices.has(id) || i === choices.get(id)) pending.push(dest)
    })
  }
  return seen
}
function arrow(points, color) {
  const end = points.at(-1),
    before = points.at(-2)
  const angle = (Math.atan2(end.y - before.y, end.x - before.x) * 180) / Math.PI
  return svg('path', {
    d: 'M -8 -4 L 0 0 L -8 4',
    stroke: color,
    'stroke-width': 2,
    fill: 'none',
    transform: 'translate(' + end.x + ' ' + end.y + ') rotate(' + angle + ')',
  })
}
function paths(nodes, start) {
  // List small acyclic branch combinations for inspection. Never enumerate arbitrary loops.
  const result = [],
    stack = [{ id: start, choices: [], seen: new Set() }]
  let budget = 2500
  while (stack.length && --budget > 0) {
    const { id, choices, seen } = stack.pop(),
      n = nodes[id]
    if (seen.has(id) || seen.size > 160 || result.length >= 24) return []
    if (!n.links.length) {
      const via = choices.map(([id, i]) => nodes[id].links[i][1]).join(' → ')
      result.push({ choices, label: via + '  ·  L' + n.line + ' ' + n.kind })
    }
    seen.add(id)
    for (let i = n.links.length - 1; i >= 0; i--)
      stack.push({
        id: n.links[i][0],
        choices: n.links.length > 1 ? [...choices, [id, i]] : choices,
        seen: n.links.length > 1 ? new Set(seen) : seen,
      })
  }
  return budget > 0 && result.length > 1 ? result : []
}
function exportFlow(nodes, ids, edges, variable, horizontal) {
  const safe = (s) =>
    String(s)
      .replace(/[&"<>#\x60|{}]/g, (c) => '#' + c.charCodeAt(0) + ';')
      .replace(/\s+/g, ' ')
  const lines = ['flowchart ' + (horizontal ? 'LR' : 'TD')]
  for (const id of ids) {
    const n = nodes[id],
      test = n.links.length > 1
    lines.push(
      'F' +
        id +
        (test ? '{"' : '["') +
        n.kind +
        ' · L' +
        n.line +
        '<br/>' +
        safe(n.label) +
        (test ? '"}' : '"]'),
    )
  }
  if (variable) lines.push('Fvar["' + safe(variable.name) + '"]')
  for (const e of edges) {
    const from = 'F' + (e.back ? e.dest : e.id),
      to = 'F' + (e.back ? e.id : e.dest)
    const wire = e.variable ? ' -.->' : ' -->'
    const label = e.label ? '|"' + safe(e.label) + '"|' : ''
    lines.push(from + wire + label + ' ' + to)
    if (e.both) lines.push(to + wire + label + ' ' + from)
  }
  return lines.join('\n') + '\n'
}
export function blueprint({
  selectors,
  solution,
  canvas,
  text,
  data,
  body,
  m,
  c,
  go,
  track,
  descend,
  highlight,
  notify,
  exportDiagram,
  focusData,
}) {
  const { nodes, start } = data
  const lines = text.split('\n'),
    encoder = new TextEncoder(),
    decoder = new TextDecoder()
  // Resolve a clicked word against the source, including repeated names on
  // the same line. Captions can be shortened and whitespace-normalized.
  function codeLabel(node) {
    const { label } = node
    const code = make('code')
    // Match UTF-16 caption indices to source bytes. Stop at the first mismatch
    // so a truncated caption can't accidentally jump to a later identifier.
    let offset = 0,
      index = 0
    const words = new Map()
    for (const match of label.matchAll(/[\p{L}_][\p{L}\p{M}\p{N}_]*/gu)) {
      const word = make('span', 'flowWord', match[0])
      words.set(match.index, word)
      code.append(label.slice(offset, match.index), word)
      offset = match.index + match[0].length
    }
    code.append(label.slice(offset))
    scan: for (let line = node.line; line <= node.end && line <= node.line + 200; line++) {
      const row = lines[line - 1] || ''
      const begin =
        line === node.line ? decoder.decode(encoder.encode(row).subarray(0, node.column)).length : 0
      for (let i = begin; i < row.length; i++) {
        if (/\s/.test(row[i])) continue
        while (index < label.length && /\s/.test(label[index])) index++
        if (label[index] !== row[i]) break scan
        const word = words.get(index++)
        if (word && row.startsWith(word.textContent, i)) {
          word.dataset.line = line
          word.dataset.column = encoder.encode(row.slice(0, i)).length
        }
      }
    }
    return code
  }
  function clickedWord(e, target) {
    const word = e.target.closest('.flowWord[data-column]')
    if (!word) return target
    return {
      ...target,
      name: word.textContent,
      line: +word.dataset.line,
      column: +word.dataset.column,
      selectToken: e.detail === 2,
    }
  }
  const ids = [...reachable(nodes, start, new Map())]
  const vars = variables(c).filter((v) => v.sites.some((s) => s.body === body && s.column != null))
  const choices = new Map()
  let disposed = false,
    seq = 0,
    scale = 1,
    left = 0,
    top = 0,
    drag,
    initial = true,
    layout,
    selectedData = null,
    horizontal = false
  const toolbar = make('div', 'wireTools')
  const byUse = vars
    .map((v) => ({ v, count: v.sites.filter((site) => site.body === body).length }))
    .sort((a, b) => b.count - a.count)
  focusData(byUse[0]?.v.key || '')
  const all = [{ label: '실행 경로만' }, ...vars.map((v) => ({ label: '데이터 · ' + v.name, v }))]
  const variable = pick('wireSelect', all, '점선으로 표시할 변수', all[0], (o) => {
    selectedData = o.v
    focusData(o.v?.key || '')
    draw()
  })
  variable.disabled = !vars.length
  const help = make('span', 'flowHelp', data.partial ? '일부 구문 생략' : '정적 분석')
  help.title = data.partial
    ? '예외 처리, 전처리기, 이동문 등 미지원 구문이 포함되어 있거나 크기 제한에 도달했습니다.'
    : '소스에서 추출한 가능한 경로입니다. 실제 실행 기록은 아닙니다.'
  const reset = btn(
    'refresh',
    '',
    () => {
      choices.clear()
      simulation.changed()
      light()
    },
    'resetPath',
  )
  const flip = btn(
    'orient',
    '',
    () => {
      horizontal = !horizontal
      draw()
    },
    'icon',
  )
  flip.title = '세로 / 가로 전환'
  const routes = paths(nodes, start),
    options = [{ label: '전체 경로', choices: [] }, ...routes]
  const route = pick(
    'pathSelect',
    options,
    '경로 선택 · 각 조건에서 선택할 답과 마지막 줄',
    options[0],
    (opt) => {
      if (!opt) return
      choices.clear()
      for (const [id, index] of opt.choices) choices.set(id, index)
      simulation.changed()
      light()
    },
  )
  route.hidden = !routes.length
  const download = btn('download', '', () => exportDiagram(download.dataset.mmd), 'icon')
  download.title = '전체 실행 경로를 Mermaid로 저장'
  download.disabled = true
  reset.title = '경로 초기화'
  reset.setAttribute('aria-label', reset.title)
  toolbar.append(route, variable, reset, flip, download)
  selectors.classList.add('flowPickers')
  selectors.append(toolbar)
  const stage = make('div', 'wiresStage'),
    world = make('div', 'wiresWorld')
  stage.append(world)
  const foot = make('div', 'flowLegend')
  const hint = make('span', 'branchHint')
  const pct = action('zoomPct', '100%', () => zoom(1))
  const zoomBar = make('div', 'mapZoom')
  const minus = btn('minus', '', () => zoom(scale / 1.22), 'icon'),
    plus = btn('plus', '', () => zoom(scale * 1.22), 'icon'),
    fitBtn = btn('fit', '', () => fit(true), 'icon')
  minus.title = '축소'
  plus.title = '확대'
  fitBtn.title = '전체 맞춤'
  zoomBar.append(minus, pct, plus, fitBtn)
  const mini = svg('svg', { class: 'flowMini', 'aria-label': '미니맵' })
  const windowRect = svg('rect', { class: 'mapWindow' })
  const miniToggle = btn(
    'layers',
    '',
    () => {
      const hidden = mini.classList.toggle('closed')
      miniToggle.setAttribute('aria-pressed', String(!hidden))
    },
    'icon',
  )
  mini.classList.add('closed')
  miniToggle.id = 'toggleMini'
  miniToggle.title = '미니맵'
  stage.append(mini)
  mini.onpointerdown = (e) => {
    e.stopPropagation()
    if (!layout) return
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(mini.getScreenCTM().inverse())
    left = stage.clientWidth / 2 - pt.x * scale
    top = stage.clientHeight / 2 - pt.y * scale
    initial = false
    transform()
  }
  function center(id, force = false) {
    const node = layout?.children.find((n) => n.id === String(id))
    if (!node) return
    if (
      !force &&
      node.x * scale + left >= 0 &&
      node.y * scale + top >= 0 &&
      (node.x + node.width) * scale + left <= stage.clientWidth &&
      (node.y + node.height) * scale + top <= stage.clientHeight
    )
      return
    left = stage.clientWidth / 2 - (node.x + node.width / 2) * scale
    top = stage.clientHeight / 2 - (node.y + node.height / 2) * scale
    initial = false
    transform()
  }
  const filter = make('input', 'flowFilter')
  filter.placeholder = '그래프 검색'
  const count = make('span', 'flowHits')
  let found = [],
    activeHit = 0
  function mark() {
    const q = filter.value.trim().toLowerCase()
    found = ids.filter((i) => q && nodes[i].label.toLowerCase().includes(q))
    activeHit = Math.max(0, Math.min(found.length - 1, activeHit))
    for (const b of world.querySelectorAll('[data-block]')) {
      b.classList.toggle('flowMatch', found.includes(+b.dataset.block))
      b.classList.toggle('flowChosen', found[activeHit] === +b.dataset.block)
    }
    count.textContent = q ? (found.length ? activeHit + 1 : 0) + '/' + found.length : ''
    if (found.length) center(found[activeHit], true)
  }
  filter.oninput = () => {
    activeHit = 0
    mark()
  }
  filter.onkeydown = (e) => {
    if (e.key === 'Escape') {
      filter.value = ''
      mark()
    }
    if (e.key === 'Enter' && found.length) {
      e.preventDefault()
      if (e.ctrlKey) {
        const n = nodes[found[activeHit]]
        return go({ ...n, file: body.file })
      }
      activeHit = (activeHit + (e.shiftKey ? -1 : 1) + found.length) % found.length
      mark()
    }
  }
  filter.title = 'Enter / Shift+Enter · Ctrl+Enter 코드 이동'
  const searchBox = make('label', 'flowSearch')
  filter.setAttribute('aria-label', filter.placeholder)
  searchBox.append(icon('search', 14), filter, count)
  foot.append(searchBox, hint, make('span', 'grow'), miniToggle, zoomBar)
  const simulation = scenarios({
    solution,
    center,
    nodes,
    start,
    body,
    go,
    world,
    light,
    choices,
    routes,
    partial: data.partial,
  })
  const controls = make('div', 'flowControls')
  // Short, acyclic methods can expose each outcome directly. The full menu
  // remains available for larger methods and paths with a common suffix.
  const quick = make('div', 'quickPaths')
  quick.setAttribute('role', 'group')
  quick.setAttribute('aria-label', '조건별 경로')
  if (routes.length && routes.length <= 4) {
    const labels = routes.map(({ choices }) => {
      const [id, k] = choices.at(-1)
      // A repeated terminal branch needs its preceding choices to distinguish routes.
      return nodes[id].label + ' · ' + nodes[id].links[k][1].trim()
    })
    routes.forEach(({ choices: steps, label }, i) => {
      const title = steps.map(([id, k]) => nodes[id].label + ' → ' + nodes[id].links[k][1]).join('  /  ')
      const b = action(
        'routeChip',
        '',
        () => {
          route.selectedIndex = b.getAttribute('aria-pressed') === 'true' ? 0 : i + 1
          route.dispatchEvent(new Event('change'))
        },
        title + '  /  ' + label,
      )
      const [id, k] = steps.at(-1)
      const ending = nodes[id].links[k][1]
      const prefix =
        labels.filter((l) => l === labels[i]).length === 1
          ? nodes[id].label
          : steps
              .slice(0, -1)
              .map(([n, j]) => nodes[n].links[j][1])
              .join(' → ')
      b.append(make('span', '', prefix), make('strong', '', ending))
      b.setAttribute('aria-label', title)
      quick.append(b)
    })
  }
  controls.append(simulation.box, quick, help)
  canvas.replaceChildren(controls, stage, foot)
  function transform() {
    for (const [k, v] of Object.entries({
      x: -left / scale,
      y: -top / scale,
      width: stage.clientWidth / scale,
      height: stage.clientHeight / scale,
    }))
      windowRect.setAttribute(k, v)
    world.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + scale + ')'
    pct.textContent = Math.round(scale * 100) + '%'
  }
  function fit(entire = false) {
    if (!layout || !stage.clientWidth) return
    const w = stage.clientWidth,
      h = stage.clientHeight
    scale = Math.max(
      entire ? 0.018 : selectedData ? 0.56 : 0.68,
      Math.min(1.18, (w - 18) / layout.width, (h - 18) / layout.height),
    )
    left = (w - layout.width * scale) / 2
    top = (h - layout.height * scale) / 2
    if (!entire) {
      const first = layout.children.find((n) => n.id === String(start))
      const dataNode = layout.children.find((n) => n.id === 'var')
      if (top < 0) top = Math.min(9, 15 - Math.min(first.y, dataNode?.y ?? first.y) * scale)
      if (left < 0) left = Math.min(10, w / 2 - (first.x + first.width / 2) * scale)
    }
    initial = true
    transform()
  }
  function zoom(next, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    next = Math.max(0.02, Math.min(3.3, next))
    left = x - ((x - left) * next) / scale
    top = y - ((y - top) * next) / scale
    scale = next
    initial = false
    transform()
  }
  stage.onwheel = (e) => {
    e.preventDefault()
    const b = stage.getBoundingClientRect()
    zoom(scale * Math.exp(-e.deltaY * 0.0015), e.clientX - b.left, e.clientY - b.top)
  }
  stage.onpointerdown = (e) => {
    if (e.button || e.target.closest('button')) return
    stage.setPointerCapture(e.pointerId)
    drag = [e.clientX - left, e.clientY - top]
  }
  stage.onpointermove = (e) => {
    if (!drag) return
    initial = false
    left = e.clientX - drag[0]
    top = e.clientY - drag[1]
    transform()
  }
  stage.onlostpointercapture = () => (drag = null)
  stage.ondblclick = (e) => {
    if (!e.target.closest('button')) fit(true)
  }
  const observer = new ResizeObserver(() => {
    if (initial) {
      fit()
      const target = world.querySelector('.simFocus')
      if (target) center(+target.dataset.block)
    }
  })
  observer.observe(stage)
  function light() {
    const on = reachable(nodes, start, choices)
    for (const n of world.querySelectorAll('[data-block]'))
      n.classList.toggle('offPath', !on.has(+n.dataset.block))
    for (const link of world.querySelectorAll('[data-origin]')) {
      const id = +link.dataset.origin,
        index = +link.dataset.slot
      const active = on.has(id) && (!choices.has(id) || choices.get(id) === index)
      link.classList.toggle('offPath', !active)
      link.classList.toggle('pathLit', active && choices.size > 0)
      if (link.tagName === 'BUTTON') link.setAttribute('aria-pressed', String(choices.get(id) === index))
    }
    simulation.paint()
    reset.disabled = choices.size === 0
    reset.hidden = !routes.length && !choices.size
    const chosen = options.findIndex(
      (o) => o.choices.length === choices.size && o.choices.every(([id, i]) => choices.get(id) === i),
    )
    if (chosen < 0 && route.options.length === options.length)
      route.add(new Option('부분 경로', String(options.length)))
    if (chosen >= 0 && route.options.length > options.length) route.remove(options.length)
    route.selectedIndex = chosen < 0 ? options.length : chosen
    Array.from(quick.children).forEach((button, i) =>
      button.setAttribute('aria-pressed', String(i + 1 === chosen)),
    )
    route.title = '경로 선택 · ' + route.selectedOptions[0]?.text
    hint.textContent = selectedData
      ? '점선 · ' + selectedData.name + ' 읽기 / 쓰기'
      : choices.size
        ? '선택한 분기 ' + choices.size + '개 · 가정한 경로'
        : ids.some((i) => nodes[i].links.length > 1)
          ? '분기 라벨로 경로 선택 · 노드 클릭으로 코드 이동'
          : '실선 · 실행 순서'
  }
  function renderLayout(placed, edges) {
    if (selectedData && edges.every((e) => !e.variable)) notify('이 변수와 연결되는 실행 문장이 없습니다.')
    layout = placed
    mini.setAttribute('viewBox', '0 0 ' + placed.width + ' ' + placed.height)
    mini.replaceChildren(
      ...placed.children.map(({ x, y, width, height }) =>
        svg('rect', { x, y, width, height, rx: 6, fill: 'var(--detail)' }),
      ),
      windowRect,
    )
    download.dataset.mmd = exportFlow(nodes, ids, edges, selectedData, horizontal)
    download.disabled = false
    const layer = svg('svg', { class: 'wireLines', width: placed.width, height: placed.height })
    world.replaceChildren(layer)
    world.style.width = placed.width + 'px'
    world.style.height = placed.height + 'px'
    for (const e of placed.edges) {
      const edge = edges[Number(e.id.substring(1))]
      const group = svg('g', {})
      if (!edge.variable) {
        group.dataset.origin = edge.id
        group.dataset.slot = edge.slot
      }
      const color = edge.variable
        ? 'var(--detail)'
        : edge.label === '아니요'
          ? 'var(--warm)'
          : edge.label === '예'
            ? 'var(--secondary)'
            : 'var(--muted)'
      for (const section of e.sections || []) {
        const points = [section.startPoint, ...(section.bendPoints || []), section.endPoint]
        const line = svg('polyline', {
          points: points.map((p) => p.x + ',' + p.y).join(' '),
          stroke: color,
          'stroke-width': 2,
          fill: 'none',
          'stroke-linejoin': 'round',
        })
        if (edge.variable) line.setAttribute('stroke-dasharray', '5 4')
        group.append(line, arrow(edge.back ? [...points].reverse() : points, color))
        if (edge.both) group.append(arrow([...points].reverse(), color))
        for (const p of [points[0], points.at(-1)])
          group.append(svg('circle', { cx: p.x, cy: p.y, r: 3, fill: color }))
      }
      layer.append(group)
      if (e.labels?.length) {
        const l = e.labels[0]
        const label = edge.variable
          ? make('span', 'wireLabel wireRead', edge.label)
          : action('wireLabel', edge.label, () => {
              if (choices.get(edge.id) === edge.slot) choices.delete(edge.id)
              else choices.set(edge.id, edge.slot)
              const reached = reachable(nodes, start, choices)
              for (const key of choices.keys()) if (!reached.has(key)) choices.delete(key)
              simulation.changed()
              light()
            })
        if (!edge.variable) {
          label.dataset.origin = edge.id
          label.dataset.slot = edge.slot
          label.title = nodes[edge.id].label + ' · ' + edge.label
        }
        Object.assign(label.style, {
          left: l.x + 'px',
          top: l.y + 'px',
          width: l.width + 'px',
          height: l.height + 'px',
          color,
        })
        world.append(label)
      }
    }
    for (const el of placed.children) {
      const variable = el.id === 'var'
      const node = variable ? { kind: '데이터', label: selectedData.name } : nodes[Number(el.id)]
      const [tone, glyph] = tones[node.kind] || ['gray', 'code']
      const title = describe(node, m, c)
      const label = node.label
      const target = {
        file: body.file,
        line: node.line,
        column: node.column,
        name:
          node.kind === '시작'
            ? m.name
            : node.kind === '종료'
              ? null
              : label.match(/[\p{L}_][\p{L}\p{N}_]*/u)?.[0],
        label,
      }
      const b = action('flowBlock ' + tone, '', (e) =>
        variable ? track(selectedData.key) : go(clickedWord(e, target)),
      )
      if (!variable) {
        b.dataset.block = el.id
        b.dataset.end = node.end || node.line
        tagTarget(b, target)
        if (node.end === node.line) b.dataset.until = node.until
      }
      b.dataset.kind = node.kind
      b.title = label + ' · ' + title + (node.line ? ' · ' + node.line + '행' : '')
      Object.assign(b.style, {
        left: el.x + 'px',
        top: el.y + 'px',
        width: el.width + 'px',
        height: el.height + 'px',
      })
      const header = make('span', 'flowTop')
      header.append(
        icon(glyph, 13),
        make('strong', '', node.kind),
        make('span', 'grow'),
        make('small', '', node.line ? 'L' + node.line : '추적 ↗'),
      )
      if (node.kind === '시작' || node.kind === '종료') {
        b.classList.add('compactBlock')
        header.insertBefore(make('code', '', label), header.querySelector('.grow'))
        b.append(header)
      } else {
        const note = make('span', 'flowExplain', title)
        header.insertBefore(note, header.querySelector('.grow'))
        b.append(header, variable ? make('code', '', label) : codeLabel(node))
      }
      world.append(b)
      // A separate link drills into the callee. The code itself always selects the call site.
      if (!variable && !b.classList.contains('compactBlock')) {
        const link = descend(node)
        if (link) {
          const deeper = btn('dive', link.uncertain ? '후보' : '하위', link.open, 'flowDive')
          b.classList.add('hasCallee')
          deeper.title = link.name + '() · ' + (link.uncertain ? '호출 위치 및 후보' : '흐름 열기')
          deeper.dataset.callee = link.name
          Object.assign(deeper.style, { left: el.x + el.width - 105 + 'px', top: el.y + 2 + 'px' })
          world.append(deeper)
        }
      }
    }
    fit()
    mark()
    light()
    highlight()
  }
  async function draw() {
    const request = ++seq,
      edges = []
    download.disabled = true
    const children = ids.map((id) => {
      const node = nodes[id]
      node.links.forEach(([dest, label], slot) => edges.push({ id, slot, dest, label }))
      const width =
        node.kind === '시작'
          ? Math.min(395, Math.max(229, node.label.length * 9 + 112))
          : Math.min(350, Math.max(236, Math.min(node.label.length, 44) * 8.7 + 27))
      const compact = node.kind === '종료' || node.kind === '시작'
      return { id: String(id), width, height: compact ? 40 : 60 }
    })
    if (selectedData) {
      children.push({ id: 'var', width: 208, height: 60 })
      for (const id of ids) {
        const hits = selectedData.sites.filter((s) => s.body === body && belongs(s, nodes[id]))
        if (!hits.length) continue
        const read = hits.some((s) => s.op.includes('읽기')),
          write = hits.some((s) => s.op.includes('쓰기') || s.op === '선언')
        edges.push({
          id: 'var',
          dest: id,
          variable: true,
          label: read && write ? '읽기·쓰기' : write ? '쓰기' : '읽기',
          back: write && !read,
          both: read && write,
        })
      }
    }
    const graph = {
      id: 'flow',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': horizontal ? 'RIGHT' : 'DOWN',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.layered.spacing.nodeNodeBetweenLayers': '23',
        'elk.spacing.nodeNode': '32',
        'elk.spacing.edgeNode': '18',
        'elk.edgeLabels.placement': 'CENTER',
        'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
        'elk.padding': '[top=17,left=16,bottom=17,right=16]',
      },
      children,
      edges: edges.map((e, i) => ({
        id: 'e' + i,
        sources: [String(e.id)],
        targets: [String(e.dest)],
        labels: e.label
          ? [{ text: e.label, width: Math.min(160, Math.max(40, e.label.length * 13 + 14)), height: 24 }]
          : [],
      })),
    }
    try {
      const placed = await arrange(graph)
      if (!disposed && seq === request) renderLayout(placed, edges)
    } catch (e) {
      if (disposed || seq !== request) return
      notify('자동 배치 실패 · ' + e.message)
      const list = make('div', 'layoutFallback')
      for (const id of ids.sort((a, b) => nodes[a].line - nodes[b].line)) {
        const n = nodes[id]
        list.append(action('', 'L' + n.line + ' ' + n.label, () => go({ ...n, file: body.file })))
      }
      canvas.replaceChildren(list)
    }
  }
  draw()
  return () => {
    disposed = true
    observer.disconnect()
  }
}
