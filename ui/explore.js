import { eventInspector } from './signals'
import { investigation } from './investigate'
import { compilerPanel, automatic } from './compiler'
import './analysis.css'
import { $, make, action, btn, tagTarget } from './insight'
import { functionAt } from './links'
import { architecture } from './modules'

const leaf = (f) => f.split('/').at(-1)
const baseName = (n) => n.replace(/<.*>/, '').split(/::|\./).at(-1).trim()
const names = (c) => c.bases.map(baseName)
const label = (c, m) => (m ? c.name + '::' + m.name + (m.args || '') : c.name)
const engineType = (n) => /^[UAFISET][A-Z]\w*$/.test(n)
const same = (s, p) => s.line === p.line && s.column === p.column && s.name === p.name
const signature = (m) =>
  (m.args || '')
    .replace(/=[^,)]*/g, '')
    .replace(/\s+\w+\s*(?=[,)])/g, '')
    .replace(/\s/g, '')
function variants(c, m) {
  if (m?.kind !== 'method') return []
  const options = c.methods.filter((v) => v.name === m.name)
  const exact = options.filter((v) => signature(v) === signature(m))
  return exact.length ? exact : options
}
function subject(ctx, point) {
  const { idx, file, type, active } = ctx
  if (!point) return { c: type, m: active }
  const edge = functionAt(idx, point)
  if (edge?.target) return edge.target
  if (edge) return { edge }
  const { name, line, column } = point
  const group = idx.byFile.get(file) || []
  for (const c of group) {
    for (const m of c.methods) {
      const b = m.impl || m
      if (b.file !== file || line < b.line || line > b.end) continue
      const ref = b.refs?.find(([n, l, col]) => n === name && l === line && col === column)
      if (ref?.[4]) return { c, local: ref[4], b, name }
      const field = idx.reads.get(m)?.find((e) => same(e.site, point))
      if (field) return { c: field.owner, m: field.field }
    }
    const field = c.fields.find((f) => f.name === name && f.file === file && line >= f.line && line <= f.end)
    if (field) return { c, m: field }
  }
  const c = idx.lookup(name)
  if (c) return { c }
  const scope = point.prefix.match(/(\w+)\s*::\s*$/)?.[1]
  const owner = scope ? idx.lookup(scope) : type
  const found = owner?.rows.filter((m) => m.name === name)
  return found?.length === 1 ? { c: owner, m: found[0] } : {}
}

export function explorer({ flow, call, notify, buffers, codePoint, reload, showGraph, applyEdits, editor }) {
  const auto = automatic({ flow, buffers, editor, notify })
  const panel = $('inspector')
  const ctx = flow.context
  const ask = (cmd, params = {}) => call(cmd, { solution: ctx().model.path, ...params })
  const safe =
    (fn) =>
    (...args) =>
      Promise.resolve()
        .then(() => fn(...args))
        .catch((e) => notify(e.message))
  const hint = (text) => make('div', 'navHint', text)
  const tools = (...items) => {
    const box = make('div', 'navTools')
    box.append(...items.filter(Boolean))
    return box
  }
  const chip = (text, fn) => action('navChip', text, safe(fn))
  const headings = {
    events: '이벤트 연결',
    investigate: '경로와 변경 영향',
    compiler: '코드 검사',
    findUsages: '사용처 찾기',
    goParent: '부모 선언',
    hierarchy: '상속 계층',
    architecture: '모듈 구조도',
    engine: 'Unreal Engine',
  }
  let ticket = 0,
    searchMode = 'files',
    searchTerm = '',
    scope = '',
    searchId = 0
  function close() {
    ticket++
    panel.hidden = true
    panel.replaceChildren()
    for (const id in headings) $(id).removeAttribute('aria-pressed')
  }
  for (const id of ['explainCode', 'codexSearch', 'expandCode']) $(id).addEventListener('click', close, true)
  $('symbolSearch').addEventListener('focus', close)
  function open(id, title) {
    close()
    showGraph()
    $(id).setAttribute('aria-pressed', 'true')
    const head = make('div', 'navHead')
    const exit = btn('x', '', close, 'icon')
    exit.title = 'Esc'
    exit.setAttribute('aria-label', '닫기')
    head.append(make('b', '', headings[id]), make('code', '', title), exit)
    const body = make('div', 'navBody')
    panel.append(head, body)
    panel.hidden = false
    return body
  }
  function section(body, title, count) {
    const row = make('div', 'navSection')
    row.append(make('span', '', title))
    if (count != null) row.append(make('small', '', count))
    body.append(row)
  }
  function result(dest, text, badge = '', detail = '', origin) {
    const loc = {
      ...dest,
      line: dest.name_pos?.[0] || dest.line || 1,
      column: dest.name_pos?.[1] ?? dest.column,
    }
    const row = tagTarget(
      action(
        'navHit',
        '',
        safe(async () => {
          if (await flow.reveal({ ...loc, selectToken: !!loc.name }, true, origin)) {
            panel.querySelectorAll('.navHit.current').forEach((el) => el.classList.remove('current'))
            row.classList.add('current')
          }
        }),
      ),
      loc,
    )
    const top = make('span', 'navHitTop')
    if (badge) top.append(make('small', '', badge))
    top.append(make('code', '', text || leaf(loc.file)), make('span', '', leaf(loc.file) + ' · ' + loc.line))
    row.append(top)
    if (detail) row.append(make('code', 'navPreview', detail))
    row.title = [text, detail, row.title].filter(Boolean).join('\n')
    return row
  }
  function list(host, rows) {
    let pos = 0
    const more = action('navChip', '더 보기', draw)
    function draw() {
      more.remove()
      for (const row of rows.slice(pos, pos + 60)) host.append(row())
      pos += 60
      if (pos < rows.length) host.append(more)
    }
    draw()
  }
  function hits(host, data, page, offset = 0) {
    if (!offset) host.replaceChildren()
    if (!data.hits.length) host.append(hint('검색 결과가 없습니다.'))
    else {
      section(
        host,
        '검색 결과',
        offset +
          data.hits.length +
          (data.limited ? '+' : '') +
          (data.total ? ' / ' + data.total.toLocaleString() : ''),
      )
      list(
        host,
        data.hits.map((h) => () => result(h, h.name || leaf(h.file), '', h.preview || h.file)),
      )
      if (page && data.limited) {
        const more = chip('다음 150개', async () => {
          more.disabled = true
          try {
            const start = offset + data.hits.length
            const rows = await page(start)
            if (!more.isConnected) return
            more.remove()
            hits(host, rows, page, start)
          } finally {
            more.disabled = false
          }
        })
        host.append(more)
      }
    }
  }
  async function enginePage(mode = searchMode, query = searchTerm, folder = scope, auto = false) {
    const { model } = ctx()
    const engine = model.engine
    const body = open('engine', engine?.label || '')
    const connect = chip(engine ? '폴더 변경' : '엔진 폴더 선택', async () => {
      if (await ask('chooseEngine')) await reload()
    })
    if (!engine) {
      body.append(
        hint('.uproject의 엔진을 찾지 못했습니다. 설치 폴더나 Engine/Source를 선택하세요.'),
        connect,
      )
      return
    }
    body.append(tools(make('span', 'navStatus', '읽기 전용'), connect), make('code', 'navPath', engine.root))
    const form = make('form', 'navForm')
    const select = make('select')
    select.id = 'ueMode'
    for (const [v, k] of Object.entries({
      files: '파일',
      types: '타입',
      text: '본문',
      calls: '호출 후보',
      derived: '파생 타입',
    }))
      select.add(new Option(k, v, false, mode === v))
    const input = make('input')
    input.id = 'ueQuery'
    input.placeholder = '파일명 또는 검색어'
    input.value = query
    const filter = make('input')
    filter.id = 'ueFolder'
    filter.placeholder = '경로 필터 (선택)'
    filter.value = folder
    const send = make('button', '', '검색')
    send.type = 'submit'
    form.append(select, input, send, filter)
    const host = make('div')
    body.append(
      form,
      tools(
        ...['Actor.h', 'WorldSubsystem.h', 'Object.h'].map((n) =>
          chip(n, () => enginePage('files', n, '', true)),
        ),
      ),
      host,
    )
    host.append(hint('본문은 대소문자를 구분합니다. 첫 타입 검색은 시간이 걸릴 수 있습니다.'))
    form.onsubmit = (e) => {
      e.preventDefault()
      searchMode = select.value
      searchTerm = input.value.trim()
      scope = filter.value.trim()
      const id = ++searchId
      host.replaceChildren(
        hint(searchMode === 'files' ? '파일 검색 중…' : '엔진 소스 분석 중… 편집을 계속할 수 있습니다.'),
      )
      const args = { mode: searchMode, query: searchTerm, folder: scope }
      const page = (offset) => ask('engineSearch', { ...args, offset })
      page(0)
        .then((data) => {
          if (id === searchId && host.isConnected) hits(host, data, page)
        })
        .catch((e) => {
          if (id === searchId) host.replaceChildren(hint(e.message))
        })
    }
    if (auto) form.requestSubmit()
    else {
      input.focus()
      input.select()
    }
  }
  async function lookup(name, token) {
    const { idx, model } = ctx()
    if (!name || idx.lookup(name) || !model.engine || !engineType(name)) return
    const paths = await ask('engineLookup', { query: name })
    for (const file of paths.slice(0, 4)) {
      if (token !== ticket) return
      await flow.ensureEngine(file)
    }
  }
  async function resolve(point, edge, include) {
    const token = ticket
    const { name, prefix } = point
    if (include) {
      const { model } = ctx()
      const matches = (f) => f === include || f.endsWith('/' + include)
      const candidates = [
        ...new Set(model.projects.filter((p) => !p.engine).flatMap((p) => p.files.filter(matches))),
      ]
      if (!candidates.length && model.engine) {
        const files = await ask('engineSearch', { mode: 'files', query: include })
        candidates.push(...files.hits.map((h) => h.file).filter(matches))
      }
      if (token !== ticket || point.file !== ctx().file || !ctx().model) return true
      if (candidates.length === 1) return flow.reveal({ file: candidates[0], line: 1 }, true, point)
      if (candidates.length > 1) {
        hits(open('engine', include), { hits: candidates.map((file) => ({ file, line: 1 })) })
        return true
      }
    }
    if (point.literal) return false
    let owner = edge?.receiverType || prefix.match(/(\w+)\s*::\s*$/)?.[1]
    if (owner === 'Super') owner = names(ctx().type || { bases: [] })[0]
    const query = owner || name
    if (!ctx().idx.lookup(query) && ctx().model.engine && engineType(query)) notify('엔진 선언 검색 중…')
    if (
      edge &&
      (!edge.site.receiver || edge.site.receiver === 'this') &&
      !edge.c.methods.some((m) => m.name === name)
    ) {
      for (const base of names(edge.c)) await lookup(base, token)
    } else await lookup(query, token)
    if (ticket !== token || ctx().file !== point.file) return true
    const now = ctx()
    const resolved = functionAt(now.idx, point)
    if (resolved?.target || edge) return false
    const target = subject(now, point)
    if (target?.local)
      return flow.reveal({ file: point.file, line: target.local, name, selectToken: true }, true, point)
    if (target?.m) return flow.reveal({ ...(target.m.impl || target.m), selectToken: true }, true, point)
    if (target?.c) return flow.reveal({ ...target.c, selectToken: true }, true, point)
    if (owner) {
      const matches = now.idx.lookup(owner)?.rows.filter((m) => m.name === name)
      if (matches?.length === 1)
        return flow.reveal({ ...(matches[0].impl || matches[0]), selectToken: true }, true, point)
    }
    return false
  }

  function usages(point) {
    const now = ctx()
    const { idx, model } = now
    const { c, m, b, local, name } = point?.literal ? {} : subject(now, point)
    const word = name || m?.name || c?.name || point?.name
    if (!word) return notify('이름에 커서를 놓으세요.')
    const body = open('findUsages', c && !local ? label(c, m) : word)
    const host = make('div')
    async function text() {
      host.replaceChildren(hint('파일 검색 중…'))
      const values = buffers()
      const page = (offset) => ask('projectText', { query: word, buffers: values, offset })
      hits(host, await page(0), page)
    }
    const bar = tools(
      chip('솔루션 본문', text),
      model.engine && chip('엔진 호출 후보', () => enginePage('calls', word, '', true)),
      model.engine && chip('엔진 본문', () => enginePage('text', word, '', true)),
    )
    if (c) bar.append(chip('영향 분석', () => analysis({ c, m })))
    body.append(bar, host)
    if (!c || (!m && !local)) return text()
    if (m?.kind === 'method') bar.append(chip('계층', () => hierarchy(point, false)))
    host.append(
      hint('솔루션과 열어 본 엔진 파일에서 분석한 결과입니다. 콜백과 주석은 본문 검색으로 확인하세요.'),
    )
    function group(title, rows) {
      section(host, title, rows.length)
      const container = make('div')
      host.append(container)
      list(container, rows)
    }
    if (local) {
      const rows = (b.refs || []).filter((r) => r[0] === word && r[4] === local)
      group(
        '지역 참조',
        rows.map(
          ([, line, column, op]) =>
            () =>
              result(
                { file: b.file, line, column, name: word },
                word,
                op,
                b.steps.findLast((s) => s.line <= line && s.end >= line)?.label,
              ),
        ),
      )
      return
    }
    host.append(result(m, label(c, m), '선언', m.doc || m.declaration))
    if (m.impl) host.append(result(m.impl, label(c, m), '구현'))
    const caller = (e) => () =>
      result(
        e.site,
        label(e.c, e.m),
        e.site.op || '호출',
        (e.m.impl || e.m).steps.findLast((s) => s.line <= e.site.line && s.end >= e.site.line)?.label,
      )
    if (m.kind !== 'method') {
      group('멤버 사용처', (idx.uses.get(m) || []).map(caller))
      return
    }
    const pointers = idx.addresses.get(m) || []
    if (pointers.length) group('함수 주소 참조', pointers.map(caller))
    const incoming = idx.incoming.get(m) || []
    group('이 함수를 호출하는 곳', incoming.map(caller))
    const candidates = []
    for (const edges of idx.outgoing.values())
      for (const e of edges) if (!e.target && e.options.some((opt) => opt.m === m)) candidates.push(caller(e))
    if (candidates.length) group('동일 이름의 미확정 호출', candidates)
    group(
      '이 함수가 호출하는 곳',
      (idx.outgoing.get(m) || []).map(
        (e) => () =>
          result(
            e.site,
            e.target
              ? label(e.target.c, e.target.m)
              : [e.site.receiver, e.site.name].filter(Boolean).join(' · '),
            e.target ? '호출' : '미확정',
          ),
      ),
    )
    const fields = idx.reads.get(m) || []
    if (fields.length)
      group(
        '멤버 접근',
        fields.map((e) => () => result(e.site, label(e.owner, e.field), e.site.op)),
      )
  }
  async function hierarchy(point, direct) {
    const now = ctx()
    const subjectAt = subject(now, point)
    const c = subjectAt.c || now.type
    if (!c) return notify('타입이나 함수에 커서를 놓으세요.')
    const m = subjectAt.c ? subjectAt.m : now.active
    const bases = names(c)
    if (direct && !bases.length) return notify('부모 선언이 없습니다.')
    const origin = point || { file: now.file, line: now.cursor }
    const body = open(direct ? 'goParent' : 'hierarchy', label(c, m))
    const token = ticket
    body.append(hint('부모 선언 검색 중…'))
    for (const base of bases) {
      await lookup(base, token)
      if (token !== ticket) return
    }
    const { idx, model } = ctx()
    const parents = idx.all.filter((t) => bases.includes(t.name))
    const missing = bases.filter((base) => !parents.some((p) => p.name === base))
    const targets = parents.flatMap((p) => {
      const found = variants(p, m)
      return found.length ? found.map((v) => [p, v]) : [[p]]
    })
    if (
      direct &&
      targets.length === 1 &&
      !missing.length &&
      origin.file === ctx().file &&
      (!targets[0][1] || signature(targets[0][1]) === signature(m))
    ) {
      const [p, v] = targets[0]
      if (await flow.reveal({ ...(v || p), selectToken: true }, true, origin)) return close()
    }
    body.replaceChildren()
    section(body, '부모 타입', bases.length)
    for (const [p, v] of targets)
      body.append(
        result(
          v || p,
          label(p, v),
          v ? (signature(v) === signature(m) ? '함수' : '같은 이름') : '부모',
          v?.doc || p.file,
        ),
      )
    for (const name of missing) {
      const search = chip(name + ' ↗', () =>
        model.engine ? enginePage('types', name, '', true) : enginePage(),
      )
      body.append(tools(hint('해석하지 못한 부모'), search))
    }
    if (direct) return
    if (parents.some((p) => p.bases.length))
      body.append(
        chip('최상위 부모까지 찾기', async () => {
          const path = make('div')
          body.insertBefore(path, body.querySelector('.navArrow'))
          const stack = parents.map((p) => ({ c: p, depth: 2 }))
          const seen = new Set([c.name, ...bases])
          for (const row of stack) {
            for (const key of names(row.c)) {
              if (seen.size >= 64 || ticket !== token) return
              if (seen.has(key)) continue
              seen.add(key)
              await lookup(key, token)
              if (ticket !== token) return
              const options = ctx().idx.all.filter((v) => v.name === key)
              if (!options.length) path.append(hint(row.c.name + ' → ' + key + ' ?'))
              for (const p of options) {
                stack.push({ c: p, depth: row.depth + 1 })
                path.append(result(p, row.c.name + ' → ' + p.name, '↑ ' + row.depth, p.file))
              }
            }
          }
        }),
      )
    body.append(make('div', 'navArrow', '↑'))
    body.append(result(m || c, label(c, m), '현재', m?.doc || c.file))
    const kids = [],
      queue = [c.name],
      seen = new Set(queue)
    const children = new Map()
    for (const child of idx.all)
      for (const name of names(child)) {
        if (!children.has(name)) children.set(name, [])
        children.get(name).push(child)
      }
    for (const name of queue)
      for (const child of children.get(name) || []) {
        if (seen.has(child.name)) continue
        seen.add(child.name)
        queue.push(child.name)
        kids.push([child, name])
      }
    section(body, '파생 타입 · 분석 범위', kids.length)
    const rows = make('div')
    body.append(rows)
    list(
      rows,
      kids.flatMap(([child, parent]) => {
        const matches = variants(child, m)
        return (matches.length ? matches : [null]).map(
          (v) => () =>
            result(
              v || child,
              label(child, v),
              v ? '같은 이름' : '파생',
              '↳ ' + parent + '  ·  ' + child.file,
            ),
        )
      }),
    )
    if (model.engine)
      body.append(chip('엔진에서 직접 파생 타입 찾기', () => enginePage('derived', c.name, '', true)))
  }
  async function visit(t) {
    const c = ctx().idx.all.find((c) => c.key === t.c.key)
    const m = t.m && c?.rows.find((m) => m.name === t.m.name && m.args === t.m.args)
    if (!c || (t.m && !m)) return notify('코드가 변경되었습니다. 다시 분석해 주세요.')
    close()
    return flow.visit(c, m)
  }
  function api(id, title) {
    const body = open(id, title)
    return {
      ctx: ctx(),
      body,
      tools,
      chip,
      hint,
      result,
      section,
      list,
      visit,
      analysis,
      enginePage,
      live: ctx,
      call,
    }
  }
  function analysis(t) {
    if (t?.c) {
      const c = ctx().idx.all.find((c) => c.key === t.c.key)
      const m = t.m && c?.rows.find((m) => m.name === t.m.name && m.args === t.m.args)
      t = { c, m }
    }
    investigation({ ...api('investigate', t?.c ? label(t.c, t.m) : ctx().model.name), focus: t })
  }
  const run = safe(async (id) => {
    const token = ticket
    if (!ctx().model || !(await flow.ready()) || token !== ticket) return
    const point = codePoint()
    if (id === 'engine') return enginePage()
    if (id === 'architecture') {
      const config = api(id, 'Build.cs  /  SLN')
      const { body } = config
      body.append(hint('모듈 의존성 분석 중…'))
      const data = await ask('modules', { buffers: buffers() })
      if (body.isConnected) architecture({ ...config, data, ctx: ctx() })
      return
    }
    if (ctx().loading) return notify('프로젝트 분석 중…')
    const picked = subject(ctx(), point)
    const focus = picked?.c ? picked : { c: ctx().type, m: ctx().active }
    if (id === 'events') return eventInspector({ ...api(id, ctx().type?.name || ''), point: focus })
    if (id === 'investigate') return analysis(focus)
    if (id === 'compiler')
      return compilerPanel({
        ...api(id, ctx().file.split('/').at(-1)),
        flow,
        buffers,
        point,
        applyEdits,
        auto,
      })
    if (id === 'findUsages') {
      const edge = point && functionAt(ctx().idx, point)
      if (edge && !edge.target && edge.receiverType && engineType(edge.receiverType) && ctx().model.engine) {
        notify('엔진 선언 검색 중…')
        await lookup(edge.receiverType, token)
        if (token !== ticket || point.file !== ctx().file) return
      }
      return usages(point)
    }
    return hierarchy(point, id === 'goParent')
  })
  for (const id in headings) $(id).onclick = () => run(id)
  function key(e) {
    if (e.key === 'Escape' && !panel.hidden) {
      close()
      return true
    }
    if (e.target.closest?.('input,select,textarea,[contenteditable="true"]:not(.cm-content)')) return
    const k = (e.ctrlKey ? 'C' : '') + (e.altKey ? 'A' : '') + (e.shiftKey ? 'S' : '') + e.key.toLowerCase()
    const id = {
      Af7: 'findUsages',
      Sf12: 'findUsages',
      Cu: 'goParent',
      Ch: 'hierarchy',
      CAb: 'hierarchy',
      f2: 'compiler',
      CAt: 'events',
      CAi: 'investigate',
      CAd: 'compiler',
      CAa: 'architecture',
      CAe: 'engine',
    }[k]
    if (!id || e.metaKey) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) run(id)
    return true
  }
  function reset() {
    close()
    auto.toggle(false)
    searchMode = 'files'
    searchTerm = scope = ''
  }
  return { run, resolve, key, reset, changed: auto.changed }
}
