import { make } from './insight'
import { candidates } from './ask'
import { review, preference, requestAI, providerName } from './privacy'
import { methodName } from './signals'

const tasks = {
  impact: ['변경 영향', '이 대상을 바꾸면 영향을 받는 호출자와 상태를 우선순위별로 정리해 줘.'],
  trace: ['실행 순서', '시작 지점부터 호출과 이벤트를 따라가며 실행 흐름을 설명해 줘.'],
  why: ['실행 조건', '실행을 막을 수 있는 조건, 조기 반환과 확인할 지점을 구분해 줘.'],
  delete: ['삭제 위험', '이 항목을 삭제했을 때 깨질 수 있는 참조와 추가로 확인할 위험을 알려 줘.'],
  project: ['프로젝트 구조', '주요 시스템의 역할과 의존 방향을 요약하고 진입점을 찾아 줘.'],
}
function evidence(ctx, focus, mode, query) {
  const { idx, model } = ctx
  const rows = [],
    seen = new Set()
  function add(kind, text, loc, owner, target, depth = 0) {
    if (!loc || rows.length >= 90) return
    const key = [kind, text, loc.file, loc.line, loc.column].join('|')
    if (seen.has(key)) return
    seen.add(key)
    rows.push({ kind, text, loc, owner, target, depth })
  }
  const title = (t) => (t?.m ? methodName(t) : t?.c?.name || '')
  if (mode === 'project') {
    const classes = idx.all.filter((c) => c.project === ctx.project)
    const dirs = new Map()
    for (const c of classes) {
      const parts = c.file.split('/')
      const group = parts.slice(0, Math.min(3, parts.length - 1)).join('/') || model.projects[c.project].name
      if (!dirs.has(group)) dirs.set(group, [])
      dirs.get(group).push(c)
    }
    for (const [group, list] of [...dirs].sort((a, b) => b[1].length - a[1].length)) {
      list.sort((a, b) => b.rows.length - a.rows.length)
      const first = list[0]
      add(
        '시스템',
        group +
          ' · ' +
          list.length +
          ' types · ' +
          list
            .slice(0, 6)
            .map((c) => c.name)
            .join(', '),
        first,
        first,
        { c: first },
      )
      const entry = first.methods.find((m) =>
        /^(BeginPlay|Initialize|Main|Start|OnWorldBeginPlay|StartupModule)$/.test(m.name),
      )
      if (entry) add('진입점', first.name + '::' + entry.name, entry, first, { c: first, m: entry })
    }
    for (const [a, b] of model.edges)
      if (a === ctx.project) {
        const c = classes[0]
        if (c) add('참조', model.projects[a].name + ' → ' + model.projects[b].name, c, c)
      }
    for (const c of classes)
      for (const m of c.methods)
        for (const e of idx.outgoing.get(m) || []) {
          if (e.target && e.target.c !== c)
            add('호출', title(e) + ' → ' + title(e.target), e.site, c, e.target)
        }
    return rows
  }
  if (query && !focus?.c) {
    const list = candidates({ all: idx.all.filter((c) => c.project === ctx.project) }, query).filter(
      (v) => v.score > 1,
    )
    if (list.length) focus = list[0]
  }
  if (!focus?.c) return rows
  const todo = [{ ...focus, depth: 0 }],
    visited = new Set()
  while (todo.length && rows.length < 90) {
    const t = todo.shift(),
      { c, m, depth } = t
    if (visited.has(m || c) || depth > 3) continue
    visited.add(m || c)
    const b = m?.impl || m || c
    if (!depth) add('분석 대상', title(t) + (m?.args || '') + ' ' + (m?.reflection || m?.doc || ''), b, c, t)
    if (!m) {
      for (const child of idx.all)
        if (child.bases.includes(c.name))
          add('파생', child.name + ' → ' + c.name, child, child, { c: child }, depth)
      for (const ref of c.rows) todo.push({ c, m: ref, depth: depth + 1 })
      continue
    }
    const next = (v) => {
      if (v?.m && todo.length < 500) todo.push({ ...v, depth: depth + 1 })
    }
    if (mode === 'why' || mode === 'trace' || !depth) {
      for (const step of b.steps || []) {
        if (['분기', '반환', '반복', '대입'].includes(step.kind))
          add(step.kind, title(t) + ' · ' + step.label, { ...step, file: b.file }, c, t, depth)
      }
    }
    for (const e of idx.signals.byMember.get(m) || []) {
      const other = e.from.m === m ? e.target : e.from
      add(
        e.kind + (e.uncertain ? ' ?' : ''),
        title(e.from) + ' → ' + (e.topic || '') + ' ' + title(e.target) + ' ' + (e.detail || ''),
        e.site,
        e.from.c,
        other,
        depth,
      )
      if (mode === 'trace' ? e.from.m === m : e.target?.m === m) next(other)
    }
    const up = [...(idx.incoming.get(m) || []), ...(idx.addresses.get(m) || []), ...(idx.uses.get(m) || [])]
    for (const e of up) {
      add(e.site.op || '호출자', title(e) + ' → ' + title(t), e.site, e.c, e, depth)
      if (mode !== 'trace') next(e)
    }
    if (!depth || mode === 'trace' || mode === 'why') {
      for (const e of idx.outgoing.get(m) || []) {
        const args = e.site.arguments || []
        const params = e.target?.m.args?.slice(1, -1).split(',') || []
        const mapping = args.map((a, i) => a + (params[i] ? ' → ' + params[i].trim() : '')).join(', ')
        add(
          e.target ? '호출' : '미확정',
          title(t) + ' → ' + (title(e.target) || e.site.name) + '(' + mapping + ')',
          e.site,
          c,
          e.target,
          depth,
        )
        if (mode === 'trace' || mode === 'why') next(e.target)
      }
      for (const e of idx.reads.get(m) || [])
        add(
          e.site.op,
          title(t) + ' → ' + e.owner.name + '::' + e.field.name,
          e.site,
          c,
          { c: e.owner, m: e.field },
          depth,
        )
    }
  }
  return rows
}
export function investigation({
  ctx,
  body,
  focus,
  chip,
  tools,
  hint,
  result,
  section,
  list,
  visit,
  call,
  live,
  analysis,
}) {
  const toolbar = tools()
  const input = make('textarea', 'caseQuestion')
  input.id = 'caseQuestion'
  input.maxLength = 690
  const answer = make('div', 'caseAnswer'),
    sources = make('div', 'caseEvidence')
  let mode = 'impact',
    rows = [],
    version = 0
  const lock = make('input')
  lock.type = 'checkbox'
  lock.checked = !!focus?.c
  lock.disabled = !focus?.c
  const fixed = make('label', 'checkAuto')
  fixed.append(lock, document.createTextNode('선택한 코드에 고정'))
  lock.onchange = () => draw(input.value.trim())
  const send = chip('Codex 분석', ask)
  send.id = 'caseSend'
  const cancel = chip('취소', async () => {
    version++
    send.disabled = false
    cancel.hidden = true
    answer.textContent = '전송 취소'
    await call('cancelAsk')
  })
  cancel.hidden = true
  function draw(q) {
    version++
    answer.replaceChildren()
    sources.replaceChildren()
    rows = evidence(ctx, lock.checked ? focus : null, mode, q)
    fixed.hidden = mode === 'project'
    for (const b of toolbar.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
    section(sources, '근거 코드', rows.length + (rows.length === 90 ? '+' : ''))
    if (!rows.length) sources.append(hint('코드를 선택하거나 프로젝트 구조를 눌러 주세요.'))
    list(
      sources,
      rows.map((e, i) => () => {
        const row = make('div', 'evidenceStep')
        const loc = result(e.loc, e.text, e.kind, '#' + (i + 1) + '   ' + e.loc.file)
        loc.dataset.evidence = i + 1
        row.style.paddingLeft = e.depth * 10 + 'px'
        row.append(loc)
        if (e.target?.c) {
          const go = chip('↳', () => visit(e.target))
          go.title = '실행 흐름'
          const more = chip('◎', () => analysis(e.target))
          more.title = '이 항목 추적'
          row.append(go, more)
        }
        return row
      }),
    )
  }
  for (const [id, [name]] of Object.entries(tasks)) {
    const b = chip(name, () => {
      mode = id
      input.value = ''
      input.placeholder = tasks[id][1]
      draw()
    })
    b.dataset.mode = id
    toolbar.append(b)
  }
  input.placeholder = tasks[mode][1]
  const provider = preference(ctx).provider
  send.textContent =
    document.documentElement.lang === 'en'
      ? 'Analyze with ' + providerName(provider)
      : providerName(provider) + ' 분석'
  body.append(
    toolbar,
    fixed,
    input,
    tools(
      chip('로컬 추적', () => draw(input.value.trim())),
      send,
      cancel,
    ),
    hint('정적 분석 · 최대 3단계. 근거를 눌러 원본으로 이동합니다. AI 전송 전 내용을 확인하세요.'),
    answer,
    sources,
  )
  function valid() {
    return body.isConnected && live().idx === ctx.idx && live().model === ctx.model
  }
  async function ask() {
    if (!valid()) throw Error('코드가 변경되었습니다. 다시 분석해 주세요.')
    const q = input.value.trim()
    draw(q)
    const job = version
    const allowed = rows.filter(
      (e) => e.owner.project === ctx.project && (!e.target?.c || e.target.c.project === ctx.project),
    )
    if (!allowed.length) throw Error('현재 프로젝트에서 분석할 근거가 없습니다.')
    const matrix = allowed.map((e, i) => [i, e.kind, e.text.slice(0, 280), e.loc.file, e.loc.line])
    const payload = await review(
      ctx,
      { mode: 'investigate', question: tasks[mode][1] + (q ? '\n' + q : ''), candidates: matrix },
      tasks[mode][0],
      call,
    )
    if (!payload) {
      answer.textContent = '전송 취소'
      return
    }
    if (!valid() || job !== version) return
    send.disabled = true
    cancel.hidden = false
    answer.textContent = '분석 중…'
    try {
      const reply = await requestAI(call, payload, (text) => {
        if (valid() && job === version) answer.textContent = text
      })
      if (!valid() || job !== version) {
        if (job === version) answer.textContent = '코드가 변경되었습니다. 다시 분석해 주세요.'
        return
      }
      answer.replaceChildren(make('p', '', reply.answer))
      for (const id of reply.ids) {
        const e = allowed[id]
        if (e) answer.append(result(e.loc, e.text, '#' + (rows.indexOf(e) + 1)))
      }
    } catch (e) {
      if (job === version) answer.textContent = e.message
    } finally {
      send.disabled = false
      cancel.hidden = true
    }
  }
  draw()
}
