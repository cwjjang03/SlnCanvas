// Model scheduling, replication and delegates separately from synchronous calls.
// Dynamic receiver identity and network delivery cannot be proved by static analysis.
const binding =
  /^(?:Add(?:Unique)?(?:Dynamic|UObject|Lambda|WeakLambda|Raw|Static|SP)|Bind(?:Dynamic|UObject|Lambda|Raw|Static|SP)|Create(?:UObject|Static|Lambda|WeakLambda))$/
const emit = /^(?:Broadcast|Execute|ExecuteIfBound)$/
export function signals(idx) {
  const rows = [],
    handlers = new Map(),
    fires = []
  const methods = new Map()
  for (const c of idx.all)
    for (const m of c.methods) {
      if (!methods.has(m.name)) methods.set(m.name, [])
      methods.get(m.name).push({ c, m })
    }
  function link(from, kind, topic, site, target, extra = {}) {
    const row = { from, kind, topic, site, target, ...extra }
    rows.push(row)
    return row
  }
  for (const c of idx.all) {
    if (c.file.endsWith('.cs')) continue
    for (const m of c.rows) {
      const from = { c, m }
      const attrs = m.reflection || ''
      const rep = attrs.match(/\bReplicatedUsing\s*=\s*"?(\w+)/)?.[1]
      if (rep)
        link(
          from,
          'OnRep',
          m.name,
          m,
          methods.get(rep)?.find((t) => t.c === c),
        )
      const spec =
        attrs.match(
          /\b(Server|Client|NetMulticast|BlueprintNativeEvent|BlueprintImplementableEvent|BlueprintCallable|BlueprintPure)\b/g,
        ) || []
      const rpc = spec.find((s) => /^(Server|Client|NetMulticast)$/.test(s))
      const type = rpc || spec.find((s) => s.endsWith('Event')) || spec[0]
      if (type)
        link(
          from,
          type,
          m.name,
          m,
          methods.get(m.name + '_Implementation')?.find((t) => t.c === c),
          { detail: attrs },
        )
      if (m.kind !== 'method') continue
      const body = m.impl || m
      for (const s of body.invocations || []) {
        const args = s.arguments || [],
          site = { ...s, file: body.file }
        const base = s.receiver?.split(/->|\.|::/).at(-1) || ''
        const timer = /^SetTimer(?:ForNextTick)?$/.test(s.name)
        if (emit.test(s.name)) {
          fires.push(link(from, s.name, base, site))
          continue
        }
        if (/^(?:ClearTimer|PauseTimer|UnPauseTimer|RemoveDynamic|RemoveAll|Unbind)$/.test(s.name)) {
          link(from, s.name, /Timer$/.test(s.name) ? args[0] : base, site)
          continue
        }
        if (!timer && !binding.test(s.name)) continue
        const ref = args.join(' ').match(/&\s*(\w+)\s*::\s*(\w+)/)
        const cls = ref?.[1] === 'ThisClass' ? c.name : ref?.[1]
        const targets = ref ? (methods.get(ref[2]) || []).filter((t) => t.c.name === cls) : []
        const topic = timer ? (s.name === 'SetTimerForNextTick' ? 'Next tick' : args[0]) : base
        const entry = link(
          from,
          timer ? 'Timer' : s.name,
          topic,
          site,
          targets.length === 1 ? targets[0] : null,
          { detail: args.join(', '), uncertain: targets.length > 1 },
        )
        if (!timer && base) {
          if (!handlers.has(base)) handlers.set(base, [])
          handlers.get(base).push(entry)
        }
      }
    }
  }
  for (const fire of fires) {
    const matches = handlers.get(fire.topic) || []
    for (const bind of matches) {
      if (!bind.target) continue
      link(fire.from, 'Delegate', fire.topic, fire.site, bind.target, {
        via: bind.site,
        uncertain: true,
        detail: bind.from.c.name + '::' + bind.from.m.name,
      })
    }
  }
  const byMember = new Map()
  for (const edge of rows) {
    for (const m of new Set([edge.from.m, edge.target?.m])) {
      if (!m) continue
      if (!byMember.has(m)) byMember.set(m, [])
      byMember.get(m).push(edge)
    }
  }
  return { rows, byMember }
}
export function blueprintReferences(content, idx) {
  // Text copied from a selection of K2 nodes in the UE graph editor.
  const rows = []
  for (const block of content.split(/Begin Object\b/).slice(1)) {
    const m = block.match(
      /(?:FunctionReference|EventReference|DelegateReference|VariableReference)=\(([^\r\n]+)\)/,
    )
    const name = m?.[1].match(/MemberName="([^"]+)"/)?.[1]
    if (!name) continue
    const owner = m[1].match(/MemberParent=[^,\r\n]*\.([A-Za-z_0-9]+)['"]*/)?.[1]
    const types = idx.all.filter((c) => !owner || c.name === owner || c.name.replace(/^[UAFI]/, '') === owner)
    const options = types.flatMap((c) => c.rows.filter((x) => x.name === name).map((m) => ({ c, m })))
    rows.push({ name, owner, options, node: block.match(/Name="([^"]+)"/)?.[1] || 'K2' })
  }
  return rows
}
export const methodName = ({ c, m }) => c.name + '::' + m.name
export function eventInspector({
  ctx,
  body,
  point,
  tools,
  chip,
  hint,
  section,
  result,
  list,
  visit,
  analysis,
}) {
  const { idx } = ctx
  const data = idx.signals
  const current = point?.m || ctx.active
  const local = current
    ? data.byMember.get(current) || []
    : data.rows.filter((e) => e.from.c === ctx.type || e.target?.c === ctx.type)
  const search = make('input')
  search.placeholder = '함수, 이벤트, 타이머 핸들 검색'
  search.className = 'investSearch'
  const pane = make('div')
  let scope = local.length ? 'local' : 'all'
  const menu = tools()
  const modes = [
    ['local', '현재 위치'],
    ['all', '전체'],
    ['timer', '타이머'],
    ['events', '델리게이트'],
    ['net', '복제 / RPC'],
    ['bp', '블루프린트'],
  ]
  const filter = {
    timer: (e) => /Timer/.test(e.kind),
    net: (e) => /^(Server|Client|NetMulticast|OnRep)$/.test(e.kind),
    bp: (e) => e.kind.startsWith('Blueprint'),
  }
  filter.events = (e) => !filter.timer(e) && !filter.net(e) && !filter.bp(e)
  for (const [key, title] of modes) {
    const btn = chip(title, () => {
      scope = key
      search.value = ''
      draw()
    })
    btn.dataset.scope = key
    menu.append(btn)
  }
  body.append(menu, search, pane)
  search.oninput = draw
  function draw() {
    for (const item of menu.children) item.setAttribute('aria-pressed', String(item.dataset.scope === scope))
    pane.replaceChildren()
    const text = search.value.trim().toLowerCase()
    if (scope === 'bp') {
      const paste = make('textarea', 'blueprintPaste')
      paste.placeholder = '언리얼에서 노드를 복사한 뒤 여기에 붙여넣으세요.'
      const output = make('div')
      paste.oninput = () => {
        const refs = blueprintReferences(paste.value.slice(0, 2000000), idx)
        output.replaceChildren()
        section(output, '붙여넣은 노드의 C++ 참조', refs.length)
        for (const item of refs.slice(0, 150)) {
          output.append(hint(item.node + ' → ' + [item.owner, item.name].filter(Boolean).join('::')))
          for (const t of item.options.slice(0, 6))
            output.append(result(t.m, methodName(t), item.options.length > 1 ? '후보' : 'C++'))
        }
      }
      pane.append(paste, output)
    }
    const rows = (scope === 'local' ? local : data.rows).filter(
      (e) =>
        (!filter[scope] || filter[scope](e)) &&
        [e.kind, e.topic, methodName(e.from), e.target && methodName(e.target), e.detail]
          .join(' ')
          .toLowerCase()
          .includes(text),
    )
    section(pane, scope === 'local' && current ? current.name : '이벤트 연결', rows.length)
    pane.append(hint('등록 지점과 대상은 각각 열 수 있습니다. 같은 이름으로 연결한 구독자는 후보입니다.'))
    if (!rows.length) pane.append(hint('이 범위에서 연결을 찾지 못했습니다.'))
    list(
      pane,
      rows.map((e) => () => {
        const box = make('div', 'eventTrack')
        const top = tools(
          make('strong', '', e.kind),
          make('code', '', e.topic || e.site.name),
          chip('추적', () => analysis(e.from)),
        )
        box.append(top, result(e.site, methodName(e.from), e.uncertain ? '후보' : '위치', e.detail))
        if (e.via) box.append(result(e.via, e.detail, '등록'))
        if (e.target) {
          box.append(result(e.target.m.impl || e.target.m, methodName(e.target), '↳'))
          if (e.target.m.kind === 'method') box.append(chip('실행 흐름', () => visit(e.target)))
        } else if (emit.test(e.kind)) {
          const found = rows.some((x) => x.via && x.site === e.site)
          if (!found) box.append(hint('분석 범위에서 수신 함수 미확인'))
        }
        return box
      }),
    )
  }
  draw()
}
import { make } from './insight'
