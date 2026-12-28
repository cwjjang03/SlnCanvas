import { connect, functionAt, methodAt, siteId } from './links'
import { wiki } from './wiki'
import { codexPanel } from './ask'
import { workbench } from './workbench'
import { assemble, uml, flowchart } from './model'
import { icon } from './icons'
import { categories, structure, statements, levelDiagram, decorateLevel, pageLength } from './levels'
const $ = (id) => document.getElementById(id)
const host = $('diagram'),
  stage = $('stage')
const ns = 'http://www.w3.org/2000/svg'
const shape = (tag, attrs) => {
  const el = document.createElementNS(ns, tag)
  for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, val)
  return el
}
function clickable(el, label, fn) {
  el.setAttribute('tabindex', '0')
  el.setAttribute('role', 'button')
  el.setAttribute('aria-label', label)
  const title = shape('title', {})
  title.textContent = label
  el.append(title)
  el.classList.add('jump')
  el.onclick = fn
  el.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      fn()
    }
  }
}
function viewport() {
  let x = 0,
    y = 0,
    z = 1,
    drag,
    w = 0,
    h = 0,
    auto = true
  function transform() {
    host.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + z + ')'
    $('percent').textContent = Math.round(z * 100) + '%'
  }
  function fit() {
    if (!w || !h || !stage.clientWidth) return
    z = Math.max(0.04, Math.min(1.28, (stage.clientWidth - 52) / w, (stage.clientHeight - 132) / h))
    x = (stage.clientWidth - w * z) / 2
    y = (stage.clientHeight - h * z) / 2 - 4
    auto = true
    transform()
  }
  function zoom(next, a = stage.clientWidth / 2, b = stage.clientHeight / 2) {
    auto = false
    next = Math.max(0.04, Math.min(4, next))
    x = a - ((a - x) * next) / z
    y = b - ((b - y) * next) / z
    z = next
    transform()
  }
  $('fit').onclick = fit
  $('minus').onclick = () => zoom(z / 1.2)
  $('plus').onclick = () => zoom(z * 1.2)
  $('percent').onclick = () => zoom(1)
  stage.onwheel = (e) => {
    if (e.target.closest('#symbolNav')) return
    e.preventDefault()
    const r = stage.getBoundingClientRect()
    zoom(z * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top)
  }
  stage.onpointerdown = (e) => {
    if (e.button || e.target.closest('button,select,.jump,#zoom,#symbolNav')) return
    stage.setPointerCapture(e.pointerId)
    drag = [e.clientX - x, e.clientY - y]
    stage.classList.add('moving')
  }
  stage.onpointermove = (e) => {
    if (drag) {
      auto = false
      x = e.clientX - drag[0]
      y = e.clientY - drag[1]
      transform()
    }
  }
  stage.onlostpointercapture = () => {
    drag = null
    stage.classList.remove('moving')
  }
  stage.ondblclick = (e) => {
    if (!e.target.closest('button,.jump,select')) fit()
  }
  new ResizeObserver(() => {
    if (auto) fit()
  }).observe(stage)
  return {
    fit,
    mount(svg) {
      const b = svg.viewBox.baseVal
      w = b.width
      h = b.height
      svg.setAttribute('width', w)
      svg.setAttribute('height', h)
      svg.style.maxWidth = 'none'
      host.replaceChildren(svg)
      fit()
    },
  }
}
export function graph({
  call,
  notify,
  openLine,
  openProject,
  resolvePoint,
  readEditor,
  readSelection,
  onSymbols,
}) {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    theme: 'base',
    maxTextSize: 200000,
    themeVariables: {
      background: '#10141c',
      primaryColor: '#1c2533',
      primaryBorderColor: '#4b637d',
      lineColor: '#85a5c6',
      primaryTextColor: '#dde7f6',
      secondaryColor: '#232d3d',
      tertiaryColor: '#19212d',
      edgeLabelBackground: '#151e2b',
      fontSize: '15px',
      fontFamily: 'Cascadia Mono, Consolas, Malgun Gothic, monospace',
    },
    class: { htmlLabels: false, useMaxWidth: false, nodeSpacing: 30, rankSpacing: 42 },
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
      useMaxWidth: false,
      wrappingWidth: 660,
      nodeSpacing: 16,
      rankSpacing: 36,
      padding: 12,
    },
  })
  const canvas = viewport(),
    search = $('symbolSearch'),
    results = $('results')
  let units = new Map(),
    idx = assemble(units),
    scope = '',
    file = '',
    model,
    project
  let type,
    active,
    mode = 'class',
    source = false,
    page = 0,
    horizontal = false,
    sequence = 0,
    epoch = 0,
    parseTimer,
    lastParse = 0,
    parsed = -1,
    loading = false
  let history = [],
    future = [],
    restoring = false,
    lastTarget = null,
    searchIndex = 0,
    cursor = 1,
    selectedColumn,
    sourceVersion = 0
  let groups = [],
    level = 'project',
    categoryName = '',
    viewPage = 0,
    pin = null
  const maps = workbench({
    call,
    readEditor,
    notify,
    jump,
    remember,
    render,
    context: () => ({
      type,
      active,
      file,
      cursor,
      selectedColumn,
      model,
      project,
      idx,
      groups,
      units,
      loading,
    }),
    chooseType(c) {
      type = idx.all.find((t) => t.key === c.key) || type
      active = null
      page = 0
      details()
    },
    legacy(view, m) {
      if (view === 'mapView') return structureView('project')
      if (m && type) {
        active = type.rows.find((k) => k.name === m.name && k.line === m.line) || active
        if (active) return focusMember(type, active)
      }
      show('class')
    },
  })
  const context = () => ({
    idx,
    type,
    file,
    groups,
    model,
    project,
    active,
    cursor,
    loading,
    mode,
    level,
    categoryName,
    source,
    maps: maps.snapshot(),
  })
  window.addEventListener('language', () => {
    if (model) setTimeout(render, 0)
  })
  const guide = wiki({
    context,
    jump,
    visit: maps.visit,
    folder: maps.folder,
    higher,
    remember,
    structureView,
    focusMember,
  })
  const ask = codexPanel({ context, call, readEditor, readSelection, visit: maps.visit, jump, notify })
  const limit = 13
  const detailTarget = () => {
    if (!pin) return null
    const c = idx.all.find((c) => c.key === pin?.key)
    const m =
      c?.rows.find(
        (row) =>
          row.name === pin.name && row.line === pin.line && (pin.args == null || row.args === pin.args),
      ) || c?.rows.find((row) => row.name === pin.name)
    return m ? { c, m } : null
  }
  function focusMember(c, m) {
    if (!m) return
    pin = { key: c.key, name: m.name, line: m.line, args: m.args }
    viewPage = 0
    show('detail')
  }
  function structureView(next, category = '', p = 0) {
    level = next
    categoryName = category
    viewPage = p
    show('overview')
  }
  function higher() {
    if (mode === 'calls' || mode === 'detail') return show('class')
    if (mode === 'class') {
      const category = groups.find((g) => g.types.includes(type))
      if (!category) return structureView('project')
      return structureView('group', category.name, Math.floor(category.types.indexOf(type) / pageLength))
    }
    if (level === 'group')
      structureView(
        'project',
        '',
        Math.floor(
          Math.max(
            0,
            groups.findIndex((g) => g.name === categoryName),
          ) / pageLength,
        ),
      )
    else if (level === 'project') structureView('solution')
  }
  $('upLevel').onclick = () => {
    remember()
    higher()
  }
  function showCategory(g, target) {
    structureView('group', g.name, Math.floor(Math.max(0, g.types.indexOf(target)) / pageLength))
  }
  async function selectLevel(item) {
    if (item.kind === 'root') return higher()
    if (item.kind === 'project') {
      if (await openProject(item.project, item.target?.file)) structureView('project')
      return
    }
    const oldPin = pin,
      wasSource = source,
      oldPage = viewPage
    if (!(await jump(item.target))) return
    if (item.kind === 'group') showCategory(item.group, item.target)
    else if (item.kind === 'type') {
      type = idx.all.find((c) => c.key === item.target.key) || type
      active = null
      page = 0
      show('class')
    } else {
      pin = oldPin
      viewPage = oldPage
      if (wasSource) {
        source = true
        mode = 'detail'
        render()
      } else if (mode !== 'detail') show('detail')
      else details()
    }
  }
  const historyEntry = () => ({
    file,
    line: cursor,
    column: selectedColumn,
    name: lastTarget?.file === file && lastTarget.line === cursor ? lastTarget.name : undefined,
    key: type?.key,
    member: active?.name,
    memberLine: active?.line,
    memberArgs: active?.args,
    state: maps.snapshot(),
    mode,
    source,
    page,
    level,
    categoryName,
    viewPage,
    pin,
    horizontal,
  })
  function navigation() {
    $('symbolBack').disabled = !history.length || restoring
    $('symbolForward').disabled = !future.length || restoring
  }
  function remember(entry = historyEntry()) {
    if (!entry.file || restoring) return
    if (JSON.stringify(history.at(-1)) !== JSON.stringify(entry)) history.push(entry)
    if (history.length > 70) history.shift()
    future = []
    navigation()
  }
  async function travel(from, to) {
    const dest = from.at(-1)
    if (!dest || restoring) return
    const back = historyEntry()
    restoring = true
    navigation()
    try {
      if (!(await jump(dest, false))) return
      from.pop()
      to.push(back)
      type = idx.all.find((t) => t.key === dest.key) || type
      active =
        type?.rows.find(
          (m) =>
            m.name === dest.member &&
            m.line === dest.memberLine &&
            (dest.memberArgs == null || m.args === dest.memberArgs),
        ) || type?.rows.find((m) => m.name === dest.member)
      ;({ mode, source, page, level, categoryName, viewPage, pin, horizontal } = dest)
      maps.restore(dest.state)
      guide.close()
      render()
    } finally {
      restoring = false
      navigation()
    }
  }
  const setText = (id, v) => ($(id).textContent = v)
  function details() {
    maps.highlight()
    guide.refresh()
    const m = active
    $('declaration').disabled = !type
    $('definition').disabled = !(m?.impl || m?.body)
    const label = (m ? m.name + (m.kind === 'method' ? '()' : '') : type?.name) || '선언을 선택하세요'
    setText('symbolLabel', label)
    $('symbolLabel').title = m ? m.ty + ' ' + label + ' · ' + m.file + ':' + m.line : label
    host
      .querySelectorAll('[data-member]')
      .forEach((el) => el.classList.toggle('picked', !!m && +el.dataset.member === type?.rows.indexOf(m)))
    $('calls').disabled = !type?.methods.length
    $('detail').disabled = !type?.rows.length && !detailTarget()
    for (const card of host.querySelectorAll('.levelCard[data-file]'))
      card.classList.toggle(
        'picked',
        card.dataset.file === file &&
          +card.dataset.targetLine === cursor &&
          (selectedColumn === undefined ||
            !card.hasAttribute('data-column') ||
            +card.dataset.column === selectedColumn),
      )
  }
  function onCursor(line, memberName, column) {
    selectedColumn = column
    cursor = line
    if (!type) {
      details()
      return
    }
    const group = idx.byFile.get(file) || []
    let matched = methodAt(group, file, memberName, line, column)
    if (!matched)
      for (const t of group) {
        for (const m of t.members) {
          if (![m, m.impl].some((k) => k && k.file === file && k.line <= line && k.end >= line)) continue
          if (!matched || m.name === memberName) matched = { t, m }
          if (!memberName || m.name === memberName) break
        }
        if (matched && (!memberName || matched.m.name === memberName)) break
      }
    if (!matched) {
      const cls = group.find(
        (t) => t.file === file && t.line === line && (!memberName || t.name === memberName),
      )
      if (cls && (cls !== type || mode === 'calls')) {
        type = cls
        active = null
        page = 0
        if (mode === 'calls') mode = 'class'
        render()
        return
      }
      if (mode !== 'calls') active = null
      details()
      return
    }
    const nextPage = Math.floor(matched.t.rows.indexOf(matched.m) / limit)
    const redraw =
      matched.t !== type ||
      page !== nextPage ||
      (mode === 'calls' && active !== matched.m && matched.m.kind === 'method')
    if (mode === 'calls' && matched.m.kind !== 'method' && !memberName) return
    type = matched.t
    active = matched.m
    page = nextPage
    if (redraw && mode !== 'detail' && mode !== 'overview') render()
    else details()
  }
  async function jump(location, record = true, origin) {
    if (!location) return
    const back = historyEntry()
    if (origin?.file === file)
      Object.assign(back, { line: origin.line, column: origin.column, name: origin.name })
    const [line, column] = location.name_pos || [location.line, location.column]
    const ok = await openLine(location.file, line, location.name, column, location.selectToken)
    if (!ok) return
    if (record) remember(back)
    lastTarget = { file: location.file, line, name: location.name }
    guide.close()
    onCursor(line, location.name, column)
    return true
  }
  $('symbolBack').onclick = () => travel(history, future)
  $('symbolForward').onclick = () => travel(future, history)
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        !e.altKey ||
        e.ctrlKey ||
        e.shiftKey ||
        document.querySelector('dialog[open]') ||
        e.target.closest?.('select,textarea,input')
      )
        return
      const id = {
        ArrowLeft: 'symbolBack',
        ArrowRight: 'symbolForward',
        ArrowUp: 'wikiUp',
        ArrowDown: 'wikiDive',
      }[e.key]
      if (id) {
        e.preventDefault()
        e.stopPropagation()
        $(id).click()
      }
    },
    true,
  )
  $('declaration').onclick = () => jump(active || type)
  $('definition').onclick = () => jump(active?.impl || active)
  async function chooseMember(m, implementation, selectToken = false) {
    const dest = { ...(implementation && m.impl ? m.impl : m), selectToken }
    const follow = mode === 'calls' && m.kind === 'method'
    if (!(await jump(dest))) return
    if (follow && active?.kind === 'method' && mode !== 'calls') show('calls')
    if (mode === 'calls' && (m.kind === 'field' || m.kind === 'property')) {
      show('class')
      onCursor(dest.line)
    }
  }
  function decorate(svg, diagram) {
    for (const node of svg.querySelectorAll('g.node')) {
      if (diagram.nodes) {
        const m = diagram.nodes[+node.id.match(/N(\d+)/)?.[1]]
        if (!m) continue
        if (diagram.info) {
          decorateLevel(node, m, diagram.info.detail)
          if (diagram.info.detail) node.dataset.file = m.target.file
          if (m.kind !== 'root' || level !== 'solution')
            clickable(
              node,
              m.kind === 'root'
                ? '상위 분류'
                : m.label + ' · ' + m.sub + (m.target ? ' · ' + m.target.file + ':' + m.target.line : ''),
              () => selectLevel(m),
            )
          continue
        }
        node.setAttribute('data-role', m.role)
        node.querySelectorAll('rect').forEach((rect) => {
          rect.setAttribute('rx', '7')
        })
        if (m.member) clickable(node, m.role + ' · ' + m.label, () => chooseMember(m.member, true))
        continue
      }
      const i = +node.id.match(/classId-C(\d+)/)?.[1],
        t = diagram.labels[i]
      if (!t) continue
      node.classList.add(i === 0 ? 'mainType' : 'related')
      const outer = node.querySelector('.outer-path')
      if (outer) {
        const box = outer.getBBox()
        const panel = shape('rect', {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          rx: 10,
          class: 'classFrame',
        })
        outer.replaceChildren(panel)
        if (i === 0) {
          const stripe = shape('rect', {
            x: box.x + 12,
            y: box.y + 12,
            width: 3,
            height: 17,
            rx: 1.5,
            class: 'stripe',
          })
          outer.append(stripe)
        }
      }
      const header = node.querySelector('.label-group')
      const target = t.file ? t : { name: t.name, file: diagram.labels[0].file, line: diagram.labels[0].line }
      const heading = i === 0 ? header : node
      if (heading)
        clickable(heading, t.name + ' · ' + target.file, async () => {
          if ((await jump(target)) && t.file) {
            type = idx.all.find((k) => k.key === t.key) || type
            active = null
            page = 0
            show('class')
          }
        })
      if (i !== 0) continue
      for (const group of ['members', 'methods']) {
        const rows = diagram.rows.filter((m) => (m.kind === 'method') === (group === 'methods'))
        node.querySelectorAll('.' + group + '-group > g.label').forEach((el, k) => {
          const m = rows[k]
          if (!m) return
          el.dataset.member = String(t.rows.indexOf(m))
          el.dataset.symbol = m.name
          const bg = el.querySelector('rect.background')
          if (bg) {
            const b = el.querySelector('text').getBBox()
            bg.removeAttribute('style')
            bg.setAttribute('x', -5)
            bg.setAttribute('y', b.y - 2)
            bg.setAttribute('height', b.height + 4)
            bg.setAttribute('width', Math.max(120, b.width + 12, (outer?.getBBox().width || 0) - 24))
            bg.setAttribute('rx', 3)
          }
          const label =
            m.ty +
            ' ' +
            m.name +
            (m.args || '') +
            ' · ' +
            m.file +
            ':' +
            m.line +
            (m.impl ? ' · 구현 ' + m.impl.file + ':' + m.impl.line : '')
          clickable(el, label, (e) => chooseMember(m, false, e?.detail === 2))
        })
      }
    }
  }
  function renderSource(diagram) {
    const raw = $('mmd')
    const fragment = document.createDocumentFragment()
    let memberIndex = 0
    for (const text of diagram.source.trimEnd().split('\n')) {
      let target, action
      const id = text.match(/^N(\d+)\[/)?.[1]
      if (id !== undefined) {
        const item = diagram.info?.items[Number(id) - 1]
        if (item) {
          target = item.target
          action = () => selectLevel(item)
        } else if (!diagram.info) {
          const m = diagram.nodes[id].member
          target = m?.impl || m
          if (m) action = () => chooseMember(m, true)
        }
      } else if (text.startsWith('C0 : ')) {
        target = diagram.labels[0].rows[memberIndex++]
        action = () => chooseMember(target, false)
      } else if (text.startsWith('class C')) {
        const t = diagram.labels[text.match(/^class C(\d+)/)[1]]
        target = t.file ? t : { name: t.name, file: diagram.labels[0].file, line: diagram.labels[0].line }
        action = () => jump(target)
      }
      if (!action) {
        fragment.append(text + '\n')
        continue
      }
      const line = document.createElement('span')
      line.textContent = text
      line.title = target ? target.file + ' · ' + target.line + '행' : '프로젝트 열기'
      line.tabIndex = 0
      line.setAttribute('role', 'link')
      line.onclick = () => {
        if (window.getSelection()?.isCollapsed !== false) action()
      }
      line.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          action()
        }
      }
      fragment.append(line, '\n')
    }
    raw.replaceChildren(fragment)
  }
  function note(text) {
    $('viewNote').hidden = !text
    setText('viewNote', text)
  }
  async function render() {
    const token = ++sequence
    if (maps.enabled()) {
      navigation()
      setText(
        'indexCount',
        loading
          ? '분석 중…'
          : idx.all.filter((c) => c.kind !== 'module' && c.kind !== 'impl').length + '개 타입',
      )
      details()
      maps.paint()
      return
    }
    const group = idx.byFile.get(file) || []
    const select = $('types')
    let info
    const pinned = mode === 'detail' ? detailTarget() : null
    if (mode === 'detail' && !pinned) mode = 'class'
    if (mode === 'calls' && active?.kind !== 'method')
      active = type?.methods.find((m) => m.impl || m.body) || type?.methods[0]
    if (mode === 'calls' && !active) mode = 'class'
    if (mode === 'overview') {
      const g = groups.find((g) => g.name === categoryName)
      if (level === 'group' && !g) level = 'project'
      info = structure(model, project, groups, level, g, type)
      select.title = '솔루션, 프로젝트, 폴더 선택'
      select.replaceChildren(
        new Option('솔루션 전체', 'solution', false, level === 'solution'),
        new Option(model.projects[project].name + ' · 전체 분류', 'project', false, level === 'project'),
        ...groups.map(
          (item, i) =>
            new Option(item.name + ' · 타입 ' + item.count, i, false, level === 'group' && g === item),
        ),
      )
    } else if (pinned) {
      info = statements(pinned.c, pinned.m)
      select.title = pinned.c.name + ' · 상세 항목 선택'
      select.replaceChildren(
        ...pinned.c.rows.map(
          (m, i) =>
            new Option(
              m.name + (m.kind === 'method' ? '()' : '') + ' · L' + (m.impl || m).line,
              i,
              false,
              m === pinned.m,
            ),
        ),
      )
    } else {
      select.title = '파일의 클래스 선택'
      select.replaceChildren(...group.map((t) => new Option(t.name, t.key, false, t === type)))
    }
    select.hidden = !type && !info
    $('upLevel').hidden = mode === 'overview' ? level === 'solution' : !type
    $('upLevel').title =
      mode === 'overview'
        ? level === 'group'
          ? '프로젝트 분류로'
          : '솔루션 전체로'
        : mode === 'class'
          ? '이 타입의 상위 분류로'
          : '클래스로'
    navigation()
    setText(
      'indexCount',
      loading
        ? '분석 중…'
        : idx.all.filter((c) => c.kind !== 'module' && c.kind !== 'impl').length + '개 타입',
    )
    for (const id of ['overview', 'visual', 'calls', 'detail', 'source'])
      $(id).classList.toggle('active', source ? id === 'source' : id === (mode === 'class' ? 'visual' : mode))
    const overview = info ? levelDiagram(info, viewPage, horizontal) : null
    if (overview) viewPage = overview.page
    setText(
      'fieldsCount',
      info ? (info.detail ? info.subtitle : '') : type ? '변수 ' + type.fields.length : '',
    )
    setText(
      'methodCount',
      info
        ? info.detail
          ? info.items.length + '개'
          : info.subtitle
        : type
          ? '함수 ' + type.methods.length
          : '',
    )
    const pages = overview?.pages ?? (type ? Math.ceil(type.rows.length / limit) : 0)
    if (!info) page = Math.max(0, Math.min(page, pages - 1))
    const current = info ? viewPage : page
    for (const id of ['prev', 'pageNum', 'next']) $(id).hidden = mode === 'calls' || pages < 2
    setText('pageNum', current + 1 + ' / ' + pages)
    $('prev').disabled = current === 0
    $('next').disabled = current + 1 >= pages
    $('stage').hidden = source
    $('mermaid').hidden = !source
    details()
    if (info ? !info.items.length : !type) {
      host.replaceChildren()
      setText('mmd', '')
      $('export').disabled = true
      note(
        loading
          ? '코드에서 클래스와 멤버를 찾는 중…'
          : '이 파일에 표시할 클래스나 함수가 없습니다. 위에서 심볼을 검색하세요.',
      )
      return
    }
    note('')
    const rows = type?.rows.slice(page * limit, (page + 1) * limit)
    const d =
      overview ||
      (mode === 'class' ? uml(type, idx, rows, horizontal) : flowchart(type, active, !horizontal, idx))
    if (source) renderSource(d)
    else setText('mmd', d.source)
    setText(
      'sourceScope',
      mode === 'class' ? 'classDiagram · ' + type.name : 'flowchart · ' + (info?.title || active.name),
    )
    $('export').disabled = false
    if (source) return
    try {
      const output = await mermaid.render('uml' + token, d.visible)
      if (sequence !== token) return
      const doc = new DOMParser().parseFromString(output.svg, 'image/svg+xml')
      if (doc.querySelector('parsererror')) throw Error('SVG 해석 실패')
      const svg = document.importNode(doc.documentElement, true)
      canvas.mount(svg)
      decorate(svg, d)
      details()
    } catch (e) {
      if (token !== sequence) return
      host.replaceChildren()
      note('다이어그램을 그릴 수 없습니다. Mermaid 탭에서 원문을 확인하세요.')
      console.warn(e.message)
    }
  }
  const semantics = new Map()
  let report = null
  function reportIndex(r) {
    report = r
    $('diagnostics').textContent =
      '✓ ' + r.parsed + '  /  △ ' + (r.failures.length + r.warnings.length + r.skipped.length)
    $('diagnostics').classList.toggle('warn', !!(r.failures.length + r.warnings.length))
  }
  function rebuild() {
    const old = type,
      oldMember = active
    idx = connect(assemble(units), model, semantics)
    if (parsed === lastParse && file) onSymbols(idx, file, units.get(file)?.roles)
    groups = categories(idx, model.projects[project])
    const group = idx.byFile.get(file) || []
    type =
      group.find((t) => t.name === old?.name) ||
      group.find((t) => t.kind !== 'module' && t.members.length) ||
      group[0]
    active = type?.members.find(
      (m) => m.name === oldMember?.name && m.line === oldMember.line && m.args === oldMember.args,
    )
    if (mode === 'calls' && !type?.methods.length) mode = 'class'
    render()
    if (document.activeElement === search) find()
  }
  async function load(sln, i, target, content, discarded) {
    model = sln
    project = i
    const key = sln.path
    const recalc = scope !== key
    const changed = file !== target
    if (changed && model && typeof project === 'number') {
      const a = $('codexSearch')
      a.title = 'AI · ' + model.projects[project].name + ' (Ctrl+Shift+K)'
    }
    if (changed || recalc) maps.fileChanged(recalc)
    if (!recalc && discarded && changed && file) {
      clearTimeout(parseTimer)
      lastParse++
      units.set(file, await call('parse', { file, text: discarded.text }))
    }
    if (recalc) {
      semantics.clear()
      report = null
      scope = key
      units = new Map()
      idx = assemble(units)
      history = []
      future = []
      lastTarget = null
      guide.close()
      ask.reset()
      groups = []
      pin = null
      epoch++
      loading = true
    }
    const ticket = epoch
    if (changed || recalc) {
      type = null
      page = 0
      cursor = 1
      active = null
      file = target
      mode = 'class'
      source = false
    }
    // Only keep per-token data for the open buffer.
    for (const unit of units.values()) if (unit.roles) delete unit.roles
    const parseId = ++lastParse
    const version = ++sourceVersion
    clearTimeout(parseTimer)
    if (recalc) {
      call('index', { solution: model.path, project })
        .then(({ units: list, report }) => {
          if (ticket !== epoch) return
          reportIndex(report)
          for (const unit of list) if (!units.has(unit.file)) units.set(unit.file, unit)
        })
        .catch((e) => {
          if (ticket === epoch) notify(e.message)
        })
        .finally(() => {
          if (ticket === epoch) {
            loading = false
            rebuild()
            onCursor(cursor)
          }
        })
    }
    if (!target) {
      rebuild()
      return
    }
    const current = await call('parse', { file: target, text: content })
    if (parseId !== lastParse || version !== sourceVersion) return
    parsed = parseId
    units.set(target, current)
    rebuild()
  }
  async function parseBuffer(token) {
    const current = await call('parse', { file, text: readEditor() })
    if (token !== lastParse || parsed === token) return
    parsed = token
    units.set(file, current)
    rebuild()
    onCursor(cursor, undefined, selectedColumn)
  }
  function changed() {
    semantics.clear()
    const token = ++lastParse
    clearTimeout(parseTimer)
    parseTimer = setTimeout(() => parseBuffer(token), 340)
  }
  async function ensureEngine(path) {
    const engine = model.projects.at(-1)
    if (!engine?.engine || !path.startsWith('UE:/')) return false
    if (engine.files.includes(path) && units.has(path)) return true
    const ticket = epoch
    const list = await call('engineUnits', { solution: model.path, file: path })
    if (ticket !== epoch) return false
    for (const unit of list) {
      if (!units.has(unit.file)) units.set(unit.file, unit)
      if (!engine.files.includes(unit.file)) engine.files.push(unit.file)
    }
    rebuild()
    return true
  }
  async function ready() {
    const token = lastParse
    if (file && parsed !== token) {
      clearTimeout(parseTimer)
      await parseBuffer(token)
    }
    return token === lastParse
  }
  async function goToFunction(origin) {
    if (!(await ready()) || file !== origin.file) return
    let edge = functionAt(idx, origin)
    if (loading && !edge?.target) return notify('솔루션을 분석 중입니다. 잠시 후 F12를 다시 누르세요.')
    if (!edge?.target) {
      const include = units.get(file)?.includes?.find(([, line]) => line === origin.line)?.[0]
      if (await resolvePoint(origin, edge, include)) return
      edge = functionAt(idx, origin) || edge
    }
    if (!edge?.target) {
      if (edge?.options?.length)
        return window.dispatchEvent(new CustomEvent('inspectCalls', { detail: [edge] }))
      return notify('솔루션에서 함수 정의를 찾지 못했습니다.')
    }
    const initial = edge.target
    if (!initial.m.impl && !initial.m.body && initial.m.file.startsWith('UE:/')) {
      const key = initial.c.name + '::' + initial.m.name
      const token = lastParse
      notify('엔진 구현 검색 중…')
      const data = await call('engineSearch', {
        mode: 'implementation',
        solution: model.path,
        file: initial.m.file,
        query: key,
      })
      for (const hit of data.hits) {
        if (token !== lastParse) return
        await ensureEngine(hit.file)
      }
      if (token !== lastParse) return
      edge = functionAt(idx, origin)
      if (!edge?.target) return notify('솔루션에서 함수 정의를 찾지 못했습니다.')
    }
    const { c, m } = edge.target
    const dest = m.impl || m
    if (!dest.body) notify('구현을 찾지 못해 선언으로 이동했습니다.')
    if (maps.enabled() && maps.snapshot().view === 'flowView' && dest.body) return maps.visit(c, m, origin)
    if (await jump(dest, true, origin)) {
      if (maps.enabled()) {
        maps.found(m)
        render()
      } else if (mode === 'detail') focusMember(c, m)
    }
  }
  const show = (m) => {
    mode = m
    source = false
    render()
  }
  $('overview').onclick = () => {
    if (!model) return
    remember()
    if (mode === 'overview' && source) show('overview')
    else structureView('project')
  }
  $('detail').onclick = async () => {
    if (mode === 'detail' && detailTarget()) return show('detail')
    const c = type,
      m = active || c?.methods.find((m) => m.impl || m.body) || c?.rows[0]
    if (!m) return
    const target = m.impl || m
    if ((file !== target.file || cursor < target.line || cursor > target.end) && !(await jump(target))) return
    focusMember(c, m)
  }
  $('visual').onclick = () => {
    remember()
    show('class')
  }
  $('calls').onclick = () => {
    remember()
    show('calls')
  }
  $('source').onclick = () => {
    remember()
    source = true
    render()
  }
  $('orient').onclick = () => {
    horizontal = !horizontal
    render()
  }
  function movePage(step) {
    if (mode === 'overview' || mode === 'detail') viewPage += step
    else page += step
    render()
  }
  $('prev').onclick = () => movePage(-1)
  $('next').onclick = () => movePage(1)
  $('types').onchange = async () => {
    const val = $('types').value
    if (mode === 'overview') {
      if (val === 'project' || val === 'solution') return structureView(val)
      const group = groups[Number(val)]
      const target = group.types.includes(type) ? type : group.types[0]
      if (await jump(target)) showCategory(group, target)
      else render()
      return
    }
    if (mode === 'detail') {
      const { c } = detailTarget(),
        m = c.rows[Number(val)]
      if (await jump(m.impl || m)) focusMember(c, m)
      else render()
      return
    }
    const choice = idx.all.find((t) => t.key === $('types').value)
    if (choice) {
      type = choice
      active = null
      page = 0
      show('class')
      jump(type)
    }
  }
  function find() {
    const q = search.value.trim().toLowerCase()
    const options = []
    const add = (c, m, rank) => options.push({ c, m, rank })
    for (const c of idx.all) {
      if ($('scopeSearch').value === 'project' && c.project !== project) continue
      const name = c.name.toLowerCase()
      if (!q || name.includes(q)) add(c, null, name === q ? 0 : name.startsWith(q) ? 2 : 4)
      if (q)
        for (const m of c.members) {
          const key = m.name.toLowerCase()
          if (key.includes(q) || (name + '::' + key).includes(q))
            add(c, m, key === q ? 1 : key.startsWith(q) ? 3 : 5)
        }
    }
    options.sort(
      (a, b) =>
        a.rank - b.rank || Number(b.c.file.startsWith('Source/')) - Number(a.c.file.startsWith('Source/')),
    )
    results.replaceChildren()
    searchIndex = 0
    for (const { c, m } of options.slice(0, 75)) {
      const row = document.createElement('button'),
        title = document.createElement('b'),
        sub = document.createElement('small')
      row.type = 'button'
      title.textContent = m ? m.name + (m.kind === 'method' ? '()' : '') : c.name
      sub.textContent =
        (model.projects[c.project]?.name || '') +
        ' · ' +
        (m ? c.name + ' · L' + m.line : c.file.split('/').at(-1))
      row.append(
        icon(
          !m ? 'layers' : m.kind === 'method' ? 'code' : 'box',
          14,
          !m ? 'var(--primary)' : m.kind === 'method' ? 'var(--secondary)' : 'var(--warm)',
        ),
        title,
        sub,
      )
      row.title = model.projects[c.project]?.name + ' · ' + c.file + ' · ' + (m || c).line
      row.onclick = async () => {
        results.hidden = true
        search.value = ''
        search.blur()
        if (!(await jump(m || c))) return
        source = false
        mode = 'class'
        if (file === (m || c).file) {
          type = idx.all.find((t) => t.name === c.name && t.file === c.file) || type
          active = m ? type?.members.find((k) => k.name === m.name && k.line === m.line) : null
          page = active ? Math.floor(type.rows.indexOf(active) / limit) : 0
          maps.found(active)
          render()
        }
      }
      results.append(row)
    }
    if (!options.length)
      results.textContent = loading ? '프로젝트 분석 중…' : '이름이 일치하는 항목이 없습니다.'
    if (q) {
      const offer = document.createElement('button')
      offer.id = 'suggestCodex'
      offer.append(icon('bot', 14), document.createTextNode('Codex로 설명 검색 열기'))
      offer.onclick = ask.prepare
      results.append(offer)
    }
    results.firstElementChild?.classList.add('active')
    results.hidden = false
  }
  search.onfocus = search.oninput = find
  search.onkeydown = (e) => {
    if (e.key === 'Escape') {
      results.hidden = true
      search.blur()
      return
    }
    if (!results.children.length) return
    if (e.key === 'Enter') results.children[searchIndex].click()
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    results.children[searchIndex].classList.remove('active')
    searchIndex =
      (searchIndex + (e.key === 'ArrowDown' ? 1 : -1) + results.children.length) % results.children.length
    results.children[searchIndex].classList.add('active')
    results.children[searchIndex].scrollIntoView({ block: 'nearest' })
  }
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.symbolPicker')) results.hidden = true
  })
  $('scopeSearch').onchange = () => {
    search.focus()
    find()
  }
  return {
    context: () => ({ ...context(), report }),
    visit: maps.visit,
    goToFunction,
    ensureEngine,
    ready,
    openProject,
    bookmark: historyEntry,
    restore: (entry) => travel([entry], history),
    async semantic(buffers, detailed = false, rename = null) {
      const sites = idx.all.flatMap((c) =>
        c.methods
          .map((m) => m.impl || m)
          .filter((m) => m.file === file)
          .flatMap((m) => m.invocations || []),
      )
      if (!sites.length && !detailed) throw Error('No call sites in this file')
      const before = idx
      const data = await call('semantic', {
        solution: model.path,
        file,
        sites: rename ? [] : sites,
        buffers,
        rename,
      })
      const { matches } = data
      if (before !== idx) throw Error('Source changed. Retry.')
      if (rename) return data
      for (const r of matches) semantics.set(siteId(file, r.site), r)
      rebuild()
      if (detailed) return { ...data, total: sites.length }
      return matches.length + ' / ' + sites.length
    },
    async rescan(sln, i, buffers) {
      model = sln
      project = i
      const ticket = ++epoch
      semantics.clear()
      const data = await call('index', { solution: sln.path, project: i })
      if (ticket !== epoch) return
      const next = new Map(data.units.map((u) => [u.file, u]))
      for (const [f, text] of Object.entries(buffers())) next.set(f, await call('parse', { file: f, text }))
      if (ticket !== epoch) return
      if (file && (sln.projects[i].files.includes(file) || Object.hasOwn(buffers(), file)))
        next.set(file, await call('parse', { file, text: readEditor() }))
      if (ticket !== epoch) return
      for (const [path, unit] of units) if (path.startsWith('UE:/') && !next.has(path)) next.set(path, unit)
      units = next
      reportIndex(data.report)
      loading = false
      rebuild()
      onCursor(cursor)
    },
    load,
    refresh() {
      scope = ''
    },
    changed,
    onCursor,
    pairs() {
      return [...new Set([type?.file, ...(type?.members || []).map((m) => m.impl?.file)])].filter(
        (f) => f && f !== file,
      )
    },
    focus() {
      search.focus()
      search.select()
      find()
    },
    snapshot() {
      const pack = (m) => ({
        name: m.name,
        kind: m.kind,
        file: m.file,
        line: m.line,
        end: m.end,
        ...(m.impl ? { implementation: { file: m.impl.file, line: m.impl.line, end: m.impl.end } } : {}),
      })
      return {
        className: type?.name || '',
        symbol: active ? pack(active) : null,
        members: type?.members.map(pack) || [],
      }
    },
    reveal: jump,
    async pairChanged(path, text) {
      const ticket = epoch
      const u = await call('parse', { file: path, text })
      if (ticket === epoch && path !== file) {
        delete u.roles
        units.set(path, u)
        rebuild()
      }
    },
  }
}
