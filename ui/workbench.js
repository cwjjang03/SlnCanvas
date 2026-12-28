import './maps.css'
import { icon } from './icons'
import { $, make, action, btn, pick, tagTarget, role, variables, relationships } from './insight'
import { blueprint } from './blueprint'
const views = ['mapView', 'treeView', 'flowView', 'dataView']
const last = (f) => f.split('/').at(-1)
function quiet(message) {
  return make('div', 'mapQuiet', message)
}
function head(title, subtitle) {
  const el = make('div', 'mapHead')
  el.append(make('strong', '', title), make('span', '', subtitle))
  return el
}
function selectRow(...children) {
  const el = make('div', 'mapSelectors')
  el.append(...children)
  return el
}
function status(label, n) {
  return make('span', 'mapCount', label + ' ' + n)
}
export function workbench({ call, readEditor, notify, context, jump, render, chooseType, legacy, remember }) {
  const root = $('maps')
  let enabled = localStorage.getItem('canvasMode') !== 'legacy'
  let view = 'treeView',
    focus = '',
    methodPin = null,
    variableKey = '',
    busy = false,
    version = 0,
    flowDestroy
  let network,
    networkIdx,
    lastClass = '',
    folded = new Set(),
    filter = '전체',
    mapPair = null,
    scrollKey = '',
    currentMethod = null
  function switchMode(on) {
    enabled = on
    for (const id of ['mapTabs', 'maps', 'toMermaid', 'mapGrow']) $(id).hidden = !on
    for (const id of ['toMaps', 'oldTabs', 'orient', 'export']) $(id).hidden = on
    if (on) {
      $('stage').hidden = true
      $('mermaid').hidden = true
    } else {
      version++
      flowDestroy?.()
      flowDestroy = null
      root.replaceChildren()
    }
    localStorage.setItem('canvasMode', on ? 'maps' : 'legacy')
  }
  switchMode(enabled)
  $('toMaps').onclick = () => {
    remember()
    switchMode(true)
    render()
  }
  $('toMermaid').onclick = () => {
    remember()
    const { type } = context()
    const m =
      view === 'dataView'
        ? variables(type || { fields: [], methods: [] }).find((v) => v.key === variableKey)?.field
        : view === 'flowView'
          ? currentMethod
          : null
    switchMode(false)
    legacy(view, m)
  }
  function highlight() {
    if (!enabled) return
    const { active, file, cursor, selectedColumn } = context()
    for (const item of root.querySelectorAll('[data-file]')) {
      const match =
        item.dataset.file === file &&
        Number(item.dataset.line) === cursor &&
        (selectedColumn == null ||
          item.dataset.column == null ||
          Number(item.dataset.column) === selectedColumn ||
          (item.dataset.until != null &&
            Number(item.dataset.column) <= selectedColumn &&
            selectedColumn < Number(item.dataset.until)))
      item.classList.toggle('currentLine', match)
      if (item.classList.contains('flowBlock') && item.dataset.file === file) {
        item.querySelector('.flowWord.selectedWord')?.classList.remove('selectedWord')
        if (
          selectedColumn != null &&
          Number(item.dataset.line) <= cursor &&
          cursor <= Number(item.dataset.end)
        )
          item
            .querySelector('.flowWord[data-line="' + cursor + '"][data-column="' + selectedColumn + '"]')
            ?.classList.add('selectedWord')
      }
    }
    for (const row of root.querySelectorAll('[data-node-key]')) {
      row.classList.toggle('selected', !!active && row.dataset.nodeKey === keyOf(active))
    }
  }
  const keyOf = (m) => m.name + '@' + m.line + ':' + (m.name_pos?.[1] ?? '')
  function reset() {
    methodPin = null
    variableKey = ''
    mapPair = null
    focus = ''
    filter = '전체'
  }
  function fileChanged(recalc) {
    if (recalc) {
      network = null
      networkIdx = null
      folded.clear()
    }
    if (!busy) {
      reset()
      if (view !== 'mapView' || recalc) view = 'treeView'
    }
  }
  function found(m) {
    if (!enabled) return
    reset()
    view = 'treeView'
    if (m) folded.delete(m.kind === 'method' ? '함수' : '멤버 변수')
  }
  async function go(target, after, origin) {
    if (!target || busy) return false
    const before = context()
    busy = true
    let ok = false
    try {
      ok = await jump(target, true, origin)
    } finally {
      busy = false
    }
    if (ok && after) after()
    if (ok && (after || before.file !== context().file || before.idx !== context().idx)) render()
    else highlight()
    return !!ok
  }
  function openTree(c) {
    return go(c, () => {
      chooseType(c)
      reset()
      view = 'treeView'
    })
  }
  function inspect(m) {
    if (!m) return
    const b = m.impl || m
    return go(b, () => {
      view = 'flowView'
      methodPin = { name: m.name, line: m.line, args: m.args }
    })
  }
  function track(key, record = true) {
    if (record) remember()
    variableKey = key
    filter = '전체'
    view = 'dataView'
    render()
  }
  function setView(id) {
    if (!context().model || busy) return
    const { type, active } = context()
    if (id === 'flowView' && type?.methods.length) {
      const m =
        active?.kind === 'method'
          ? active
          : type.methods.find((m) => (m.impl || m).steps.some((s) => s.kind === '분기')) ||
            type.methods.find((m) => m.impl || m.body) ||
            type.methods[0]
      return inspect(m)
    }
    if (id !== view) remember()
    if (id === 'dataView') {
      if (active && active.kind !== 'method') variableKey = 'm:' + active.name
      filter = '전체'
    }
    if (id === 'mapView' && view !== id) {
      mapPair = null
      focus = ''
    }
    view = id
    render()
  }
  for (const id of views) $(id).onclick = () => setView(id)
  function mount(...children) {
    const key =
      view + '|' + (view === 'mapView' ? focus : lastClass) + '|' + (view === 'dataView' ? variableKey : '')
    const scroll = scrollKey === key ? root.scrollTop : 0
    scrollKey = key
    root.replaceChildren(...children)
    root.scrollTop = scroll
    highlight()
  }
  function drawTree(c, idx, file) {
    const list = idx.byFile.get(file) || [c]
    const opts = list.map((t) => ({ label: t.name, t }))
    const selector = pick(
      'mapClass',
      opts,
      '클래스 선택',
      opts.find((item) => item.t === c),
      async (item) => {
        if (!(await openTree(item.t))) render()
      },
    )
    const category = context().groups.find((g) => g.types.includes(c))
    const parent = btn(
      'up',
      category?.name || '프로젝트',
      () => {
        remember()
        focus = category?.name
        mapPair = null
        view = 'mapView'
        render()
      },
      'mapBack',
    )
    const bar = selectRow(parent, selector)
    const panel = make('div', 'outlineBody')
    const name = action('outlineName', '', () => go(c))
    name.append(icon('layers', 18), make('b', '', c.name), make('small', '', c.kind + ' · L' + c.line))
    tagTarget(name, c)
    panel.append(name)
    if (c.bases.length) {
      const row = make('div', 'baseRow')
      row.append(make('span', '', '상속'))
      for (const base of c.bases) {
        const cls = idx.lookup(base.split('::').at(-1))
        row.append(cls ? action('baseLink', base, () => openTree(cls)) : make('code', '', base))
      }
      panel.append(row)
    }
    for (const [section, items, fn] of [
      ['멤버 변수', c.fields, false],
      ['함수', c.methods, true],
    ]) {
      const group = make('details', 'outlineGroup ' + (fn ? 'methods' : 'fields'))
      group.open = !folded.has(section)
      const summary = make('summary')
      summary.append(
        icon('down', 14),
        icon(fn ? 'code' : 'box', 15),
        make('b', '', section),
        make('span', '', items.length),
      )
      group.append(summary)
      group.ontoggle = () => {
        if (group.isConnected) {
          if (group.open) folded.delete(section)
          else folded.add(section)
        }
      }
      for (const m of items) {
        const row = make('div', 'outlineRow')
        row.dataset.nodeKey = keyOf(m)
        const target = tagTarget(
          action('memberMain', '', (e) => go(e.detail === 2 ? { ...m, selectToken: true } : m)),
          m,
        )
        target.dataset.memberName = m.name
        const top = make('div', 'memberTop')
        const desc = role(m)
        top.append(
          make('span', 'visMode', m.access),
          make('b', '', m.name + (fn ? m.args || '()' : '')),
          make('code', '', m.ty),
        )
        const hint = make('small', 'memberHint', desc.text)
        hint.title = desc.hint
        if (desc.inferred) hint.dataset.inferred = 'true'
        target.title = m.ty + ' ' + m.name + (m.args || '') + ' · ' + last(m.file) + ' ' + m.line + '행'
        target.append(top, hint)
        const open = btn(
          fn ? 'graph' : 'data',
          fn ? '흐름' : '추적',
          () => (fn ? inspect(m) : go(m, () => track('m:' + m.name, false))),
          'inspectMember',
        )
        open.dataset.open = m.name
        open.title = fn ? '구현과 실행 흐름 열기' : '변수 사용처 열기'
        row.append(
          target,
          action('lineNo', 'L' + m.line, () => go(m)),
          open,
        )
        group.append(row)
      }
      panel.append(group)
    }
    panel.append(
      make(
        'div',
        'hintFoot',
        '행을 누르면 선언으로 이동합니다.  ≈ 표시는 이름과 구현에서 추정한 설명입니다.',
      ),
    )
    mount(bar, panel)
    const current = root.querySelector('.outlineRow.selected')
    if (current && !current.closest('details:not([open])')) current.scrollIntoView({ block: 'nearest' })
  }
  function drawData(c) {
    const entries = variables(c)
    const chosen =
      entries.find((v) => v.key === variableKey) ||
      entries.find((v) => v.field && v.sites.length > 1) ||
      entries[0]
    if (!chosen) return mount(quiet('이 클래스에서 추적할 멤버 또는 지역 변수를 찾지 못했습니다.'))
    variableKey = chosen.key
    const selector = pick('mapVariable', entries, '변수 선택', chosen, (v) => track(v.key))
    const bar = selectRow(
      btn('up', c.name, () => setView('treeView'), 'mapBack'),
      selector,
    )
    const panel = make('div', 'traceBody')
    panel.append(
      head(
        chosen.ty + ' ' + chosen.name,
        chosen.field ? role(chosen.field).text : chosen.owner.name + '() 내부의 지역 변수',
      ),
    )
    const declaration = chosen.sites.find((s) => s.op === '선언')
    const heading = panel.querySelector('.mapHead strong')
    if (declaration && heading)
      heading.replaceChildren(
        action('jumpHeader', heading.textContent, () => go(declaration), '선언으로 이동'),
      )
    const strip = make('div', 'usageFilters')
    const match = (s, label) => label === '전체' || s.op.includes(label)
    for (const label of ['전체', '선언', '읽기', '쓰기']) {
      const b = action('', label + ' ' + chosen.sites.filter((s) => match(s, label)).length, () => {
        filter = label
        render()
      })
      b.setAttribute('aria-pressed', String(filter === label))
      strip.append(b)
    }
    panel.append(strip)
    const sites = chosen.sites.filter((s) => match(s, filter))
    for (const site of sites) {
      const row = make('div', 'usageRow')
      row.dataset.op = site.op
      const b = tagTarget(
        action('siteJump', '', () => go(site)),
        site,
      )
      const mark = make('b', 'op', site.op)
      const text = make('div', 'siteText')
      text.append(
        make('span', '', site.method ? site.method.name + '()' : last(site.file)),
        make('code', '', site.label),
      )
      b.append(mark, text, make('small', 'lineNo', site.file.split('.').at(-1) + ' · L' + site.line))
      row.append(b)
      if (site.method) {
        const open = btn('graph', '흐름', () => inspect(site.method), 'inspectMember')
        open.title = site.method.name + '() 실행 흐름'
        row.append(open)
      }
      panel.append(row)
    }
    if (!sites.length) panel.append(quiet('이 조건에 해당하는 위치가 없습니다.'))
    panel.append(
      make('div', 'hintFoot', '현재 클래스의 함수 본문 기준 · 복합 대입과 증감은 읽기와 쓰기에 모두 포함'),
    )
    mount(bar, panel)
  }
  function drawMap(ctx) {
    const { idx, units, groups, type, model, project } = ctx
    if (!groups.length)
      return mount(quiet(ctx.loading ? '프로젝트 분석 중…' : '분석된 소스가 없는 프로젝트입니다.'))
    if (networkIdx !== idx) {
      network = relationships(groups, units, idx)
      networkIdx = idx
    }
    const g = groups.find((g) => g.name === focus) || groups.find((g) => g.types.includes(type)) || groups[0]
    focus = g.name
    const menu = groups.map((group) => ({ label: group.name + ' · 타입 ' + group.count, group }))
    const selectGroup = (group) => {
      remember()
      focus = group.name
      mapPair = null
      render()
      root.scrollTop = 0
    }
    const bar = selectRow(
      make('span', 'projectCaption', model.projects[project].name),
      icon('right', 13),
      pick(
        'mapGroup',
        menu,
        '기준 폴더',
        menu.find((o) => o.group === g),
        (o) => selectGroup(o.group),
      ),
    )
    const panel = make('div', 'projectBody')
    const net = network.get(focus)
    const edges = make('div', 'dependencyMap')
    for (const direction of ['incoming', 'outgoing']) {
      const left = direction === 'incoming'
      const side = make('div', 'folderLane')
      const pairs = [...net[direction]].sort((a, b) => b[1].length - a[1].length)
      side.append(make('h4', '', left ? '이 폴더를 사용' : '이 폴더가 사용'))
      if (!pairs.length) side.append(quiet('연결 없음'))
      for (const [group, items] of pairs) {
        const b = action('folderEdge', '', () => {
          remember()
          mapPair = { direction, name: group.name }
          render()
          root.querySelector('.evidencePanel')?.scrollIntoView({ block: 'nearest' })
        })
        if (mapPair?.name === group.name && mapPair.direction === direction) b.classList.add('active')
        b.dataset.direction = direction
        b.dataset.group = group.name
        b.title =
          (left ? group.name + ' → ' + g.name : g.name + ' → ' + group.name) +
          ' · 참조 위치 ' +
          items.length +
          '개'
        b.append(make('span', '', group.name), make('small', '', items.length))
        side.append(b)
      }
      edges.append(side)
      if (left) {
        const mid = make('div', 'middleLane')
        const center = action('focusFolder', '', () => {
          mapPair = null
          render()
          root.querySelector('.mapTypes')?.scrollIntoView({ block: 'nearest' })
        })
        center.append(
          icon('folder', 20),
          make('b', '', g.name),
          status('타입', g.count),
          status('함수', g.methods),
        )
        mid.append(make('span', 'arrowIn', '→'), center, make('span', 'arrowOut', '→'))
        edges.append(mid)
      }
    }
    panel.append(
      edges,
      make('div', 'hintFoot', '화살표는 사용하는 방향 · 숫자는 확인된 #include와 타입 참조 위치 수'),
    )
    const pair = mapPair && [...net[mapPair.direction]].find(([t]) => t.name === mapPair.name)
    if (pair) {
      const [other, items] = pair
      const block = make('div', 'evidencePanel')
      const title = selectRow(
        make('strong', '', items[0].from.name + ' → ' + items[0].to.name),
        make('span', 'grow'),
        btn('folder', other.name, () => selectGroup(other), 'mapBack'),
        btn(
          'x',
          '닫기',
          () => {
            mapPair = null
            render()
          },
          'mapBack',
        ),
      )
      block.append(title)
      for (const item of items) {
        const row = tagTarget(
          action('evidenceRow', '', () => go(item)),
          item,
        )
        row.append(make('code', '', last(item.file) + ' · L' + item.line), make('small', '', item.label))
        block.append(row)
      }
      panel.append(block)
    } else {
      const types = make('div', 'mapTypes')
      types.append(head(g.name + ' 안의 타입과 파일', g.types.length + '개'))
      for (const t of g.types) {
        const b = tagTarget(
          action('typeLink', '', () => openTree(t)),
          t,
        )
        b.append(
          icon(t.kind === 'module' ? 'file' : 'layers', 14),
          make('code', '', t.name),
          make('small', '', '변수 ' + t.fields.length + ' · 함수 ' + t.methods.length),
          icon('right', 13),
        )
        types.append(b)
      }
      panel.append(types)
    }
    mount(bar, panel)
  }
  async function paint() {
    if (!enabled || busy) return
    const ctx = context()
    if (!ctx.model) return
    const { type: c, idx, file, model, project } = ctx
    const ticket = ++version
    flowDestroy?.()
    flowDestroy = null
    for (const id of views) {
      $(id).classList.toggle('active', id === view)
      $(id).setAttribute('aria-pressed', String(id === view))
    }
    root.dataset.view = view
    lastClass = c?.key || ''
    if (view === 'mapView') return drawMap(ctx)
    if (!c)
      return mount(
        quiet(
          ctx.loading
            ? '소스를 분석하는 중…'
            : '분석할 클래스나 함수가 없습니다. 프로젝트 맵 또는 Ctrl+K로 심볼을 찾으세요.',
        ),
      )
    if (view === 'treeView') return drawTree(c, idx, file)
    if (view === 'dataView') return drawData(c)
    const m =
      c.methods.find(
        (m) => m.name === methodPin?.name && m.args === methodPin.args && m.line === methodPin.line,
      ) ||
      c.methods.find((m) => m.name === methodPin?.name && m.args === methodPin.args) ||
      (ctx.active?.kind === 'method' ? ctx.active : null) ||
      c.methods.find((m) => m.impl || m.body) ||
      c.methods[0]
    currentMethod = m
    if (!m) return mount(quiet('이 클래스에 함수가 없습니다.'))
    const opts = c.methods.map((f) => ({ label: f.name + '() · L' + (f.impl || f).line, m: f }))
    const back = btn('up', '', () => setView('treeView'), 'mapBack')
    back.append(make('span', 'name', c.name))
    back.title = c.name + ' · 구조 트리'
    const top = selectRow(
      back,
      pick(
        'mapMethod',
        opts,
        '함수 선택',
        opts.find((o) => o.m === m),
        async (o) => {
          if (!(await inspect(o.m))) render()
        },
      ),
    )
    const body = m.impl || m
    if (!body.body)
      return mount(top, quiet('구현을 찾지 못했습니다. 선언만 있는 함수는 흐름을 그릴 수 없습니다.'))
    const canvas = make('div', 'blueprintHost')
    canvas.append(quiet('실행 경로 분석 중…'))
    mount(top, canvas)
    try {
      const text =
        body.file === file
          ? readEditor()
          : (await call('read', { solution: model.path, project, file: body.file })).text
      if (ticket !== version) return
      const [line, column] = body.name_pos || [body.line]
      const data = await call('blueprint', { file: body.file, text, line, column, name: m.name })
      if (ticket !== version) return
      flowDestroy = blueprint({
        selectors: top,
        solution: model.path,
        canvas,
        text,
        data,
        body,
        m,
        c,
        go,
        track: (key) => {
          const v = variables(c).find((v) => v.key === key)
          return go(
            v?.sites.find((s) => s.op === '선언'),
            () => track(key, false),
          )
        },
        descend: (node) => {
          const edges = (idx.outgoing.get(m) || []).filter(
            ({ site }) =>
              site.line >= node.line &&
              site.line <= (node.end || node.line) &&
              (site.line !== node.line || site.column >= node.column) &&
              (site.line !== node.end || !node.until || site.column < node.until),
          )
          if (!edges.length) return null
          const { target, site } = edges[0]
          if (edges.length === 1 && target)
            return { name: site.name, open: () => visit(target.c, target.m, site) }
          return {
            name: site.name,
            uncertain: true,
            open: () => window.dispatchEvent(new CustomEvent('inspectCalls', { detail: edges })),
          }
        },
        highlight,
        notify,
        focusData: (key) => {
          variableKey = key
        },
        exportDiagram: async (source) => {
          if (await call('export', { name: m.name, source }))
            notify('실행 경로를 Mermaid 파일로 저장했습니다.')
        },
      })
    } catch (error) {
      if (ticket === version) canvas.replaceChildren(quiet(error.message))
    }
  }
  function snapshot() {
    return { enabled, view, focus, methodPin, variableKey, filter, mapPair, scroll: root.scrollTop }
  }
  function restore(s) {
    if (enabled !== s.enabled) switchMode(s.enabled)
    ;({ view, focus, methodPin, variableKey, filter, mapPair } = s)
    if (enabled)
      requestAnimationFrame(() => {
        root.scrollTop = s.scroll
      })
  }
  function folder(name) {
    remember()
    if (!enabled) switchMode(true)
    reset()
    focus = name
    view = 'mapView'
    render()
  }
  function visit(c, m, origin) {
    if (!c) return
    const dest = m?.impl || m || c
    return go(
      dest,
      () => {
        if (!enabled) switchMode(true)
        if (!m) chooseType(c)
        reset()
        view = !m ? 'treeView' : m.kind === 'method' ? 'flowView' : 'dataView'
        if (view === 'flowView') methodPin = { name: m.name, line: m.line, args: m.args }
        if (view === 'dataView') variableKey = 'm:' + m.name
      },
      origin,
    )
  }
  return {
    fileChanged,
    found,
    enabled: () => enabled,
    highlight,
    paint,
    snapshot,
    restore,
    folder,
    visit,
    track,
  }
}
