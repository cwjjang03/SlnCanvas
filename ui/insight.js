import { icon } from './icons'

export const $ = (id) => document.getElementById(id)
export function make(tag, cls = '', text) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text != null) el.textContent = text
  return el
}
export function action(cls, label, handler, title = '') {
  const b = make('button', cls, label)
  b.type = 'button'
  b.onclick = handler
  if (title) b.title = title
  return b
}
export function btn(name, label, fn, cls = '') {
  const b = action(cls, label, fn)
  b.prepend(icon(name, 14))
  return b
}
export function pick(id, items, label, current, change) {
  const s = make('select', 'mapSelect')
  s.id = id
  s.setAttribute('aria-label', label)
  s.title = label
  items.forEach((v, i) => s.add(new Option(v.label, String(i), false, v === current)))
  s.onchange = () => change(items[+s.value])
  return s
}
export function tagTarget(el, t) {
  el.dataset.file = t.file
  el.dataset.line = t.line
  if (t.column != null) el.dataset.column = t.column
  el.title = (t.label ? t.label + ' · ' : '') + t.file + ' · ' + t.line + '행'
  return el
}
const dictionary = new Map(
  Object.entries({
    time: '시간',
    clock: '시계',
    text: '텍스트',
    day: '하루',
    work: '근무',
    end: '종료',
    start: '시작',
    game: '게임',
    world: '월드',
    player: '플레이어',
    character: '캐릭터',
    minutes: '분',
    seconds: '초',
    count: '개수',
    health: '체력',
    item: '아이템',
    data: '데이터',
    box: '상자',
    name: '이름',
    state: '상태',
    position: '위치',
    speed: '속도',
    active: '활성 상태',
    visible: '표시 여부',
    current: '현재',
    score: '점수',
    total: '합계',
    value: '값',
    inventory: '인벤토리',
    input: '입력',
    target: '대상',
    owner: '소유자',
    actor: '액터',
    manager: '관리자',
    handle: '핸들',
    order: '주문',
    over: '종료',
    fired: '발생 여부',
    check: '검사',
    begin: '시작',
    play: '플레이',
    timer: '타이머',
    user: '사용자',
    event: '이벤트',
    widget: '위젯',
    enabled: '활성화',
    ended: '종료',
    class: '클래스',
    component: '컴포넌트',
    location: '위치',
    level: '레벨',
    mode: '모드',
    status: '상태',
    object: '객체',
    result: '결과',
    area: '영역',
    max: '최대',
    min: '최소',
  }),
)
const verbs = {
  get: '조회',
  set: '설정',
  is: '여부 확인',
  can: '가능 여부 검사',
  has: '보유 여부 확인',
  check: '검사',
  find: '검색',
  try: '시도',
  create: '생성',
  add: '추가',
  remove: '제거',
  update: '갱신',
  apply: '적용',
  toggle: '전환',
  load: '불러오기',
  save: '저장',
  show: '표시',
  hide: '숨김',
  init: '초기화',
  initialize: '초기화',
  reset: '초기화',
  register: '등록',
  unregister: '등록 해제',
  start: '시작',
  stop: '중지',
  open: '열기',
  close: '닫기',
  on: '이벤트 처리',
  handle: '처리',
  refresh: '새로 고침',
  build: '구성',
  send: '전송',
  broadcast: '이벤트 전파',
  run: '실행',
  validate: '검증',
  calculate: '계산',
  clear: '비우기',
  read: '읽기',
  write: '쓰기',
}
export function role(m) {
  const body = m.impl || m
  const comment = m.doc || body.doc
  const words = m.name
    .replace(/Async$/, '')
    .replace(/^b(?=[A-Z])/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[_\s]+/)
    .filter(Boolean)
  if (document.documentElement.lang === 'en') {
    if (comment) return { text: comment, hint: 'Source comment' }
    const calls = body.calls?.slice(0, 2).join(', ')
    return {
      text: words.join(' ') + (calls ? ' · calls ' + calls : m.ty ? ' · ' + m.ty : ''),
      hint: 'Inferred from source',
      inferred: true,
    }
  }
  let operation = verbs[words[0]?.toLowerCase()]
  const method = m.kind === 'method'
  if (operation && words.length > 1 && (method || words[0] === 'On')) words.shift()
  else if (!method) operation = null
  const subject = words
    .map((w) => dictionary.get(w.toLowerCase()) || w)
    .join(' ')
    .replaceAll('근무 하루', '근무일')
    .replaceAll('하루 종료 발생 여부', '하루 종료 알림 여부')
    .replaceAll('근무일 종료', '근무 종료')
  let short = subject
  if (method) short += ' ' + (operation || '실행')
  else if (operation === '이벤트 처리') short += ' 이벤트'
  else if (m.ty === 'bool' && !/여부|상태/.test(short)) short += ' 여부'
  else if (!/[가-힣]/.test(subject)) short += m.ty ? ' · ' + m.ty + ' 형식의 값' : ''

  if (method) {
    if (body.calls.includes('SetTimer')) short = '타이머 등록'
    else if (body.calls.includes('Broadcast')) {
      const event = body.steps.find((s) => s.label.includes('.Broadcast('))?.label.split('.Broadcast(')[0]
      const label = event ? role({ kind: 'field', name: event.replace(/^On/, '') }).text : '이벤트'
      short = (body.steps.some((s) => s.kind === '분기') ? '조건 확인 후 ' : '') + label + ' 알림'
    } else if (!operation && body.body) {
      const calls = body.calls.slice(0, 2).join(', ')
      if (calls) short = calls + ' 호출'
      else if (body.steps.some((s) => s.kind === '반환')) short = (m.ty || '결과') + ' 반환'
    }
  }
  if (comment && !comment.includes('://') && !(method && body.calls.includes('Broadcast'))) {
    const note = comment.replace(/^[a-zA-Z0-9_-]+:\s*/, '').split(/\s+—\s+/)[0]
    if (note.length > 2) return { text: note, hint: '소스 주석 · ' + comment }
  }
  return { text: short.trim(), hint: '이름과 구현에서 추정한 설명', inferred: true }
}

export function variables(c) {
  const fields = c.fields.map((field) => ({
    field,
    name: field.name,
    ty: field.ty,
    key: 'm:' + field.name,
    label: '멤버   ' + field.name,
    sites: [],
  }))
  const byName = new Map(fields.map((f) => [f.name, f]))
  const vars = [...fields]
  for (const f of c.methods) {
    const b = f.impl || f
    const locals = new Map()
    for (const [name, ty, line] of b.locals) {
      const key = name + ':' + line
      const entry = {
        owner: f,
        name,
        ty,
        key: 'l:' + f.name + ':' + f.line + ':' + key,
        label: '지역   ' + f.name + '()  /  ' + name,
        sites: [],
        line,
      }
      locals.set(key, entry)
      vars.push(entry)
    }
    for (const [name, line, column, op, local] of b.refs || []) {
      const target = local ? locals.get(name + ':' + local) : byName.get(name)
      if (!target) continue
      const step = b.steps.findLast(
        (s) => s.line <= line && s.end >= line && (line !== s.line || s.column <= column),
      )
      target.sites.push({
        name,
        file: b.file,
        line,
        column,
        op,
        method: f,
        body: b,
        label: step?.label || f.name + '()',
      })
    }
  }
  for (const v of vars) {
    if (v.field)
      v.sites.unshift({ ...v.field, op: '선언', label: v.field.declaration || v.ty + ' ' + v.name })
    else if (!v.sites.some((s) => s.op === '선언'))
      v.sites.unshift({
        file: (v.owner.impl || v.owner).file,
        name: v.name,
        line: v.line,
        op: '선언',
        label: v.ty + ' ' + v.name,
        method: v.owner,
      })
  }
  return vars
}

export function relationships(groups, units, idx) {
  const owners = new Map(),
    headers = new Map(),
    network = new Map(),
    seen = new Set()
  const addFile = (file, g) => {
    owners.set(file, g)
    const key = file.split('/').at(-1).toLowerCase()
    if (!headers.has(key)) headers.set(key, new Set())
    headers.get(key).add(file)
  }
  for (const g of groups) {
    network.set(g.name, { incoming: new Map(), outgoing: new Map() })
    for (const t of g.types) {
      addFile(t.file, g)
      for (const m of t.methods) if (m.impl) addFile(m.impl.file, g)
    }
  }
  function edge(file, line, target, kind, name) {
    const from = owners.get(file),
      to = owners.get(target)
    if (!from || !to || from === to) return
    const id = [file, line, target, kind].join('|')
    if (seen.has(id)) return
    seen.add(id)
    const item = { file, line, name, label: kind + ' · ' + name, target, from, to }
    for (const [bucket, g] of [
      [network.get(from.name).outgoing, to],
      [network.get(to.name).incoming, from],
    ]) {
      if (!bucket.has(g)) bucket.set(g, [])
      bucket.get(g).push(item)
    }
  }
  for (const [file, unit] of units) {
    for (const [include, line] of unit.includes || []) {
      const path = include.toLowerCase()
      const choices = [...(headers.get(path.split('/').at(-1)) || [])]
      const matches = choices.filter((f) => f.toLowerCase().endsWith('/' + path) || f.toLowerCase() === path)
      const target = matches.length === 1 ? matches[0] : choices.length === 1 ? choices[0] : null
      if (target) edge(file, line, target, '포함', include)
    }
  }
  const scan = (site, s) => {
    for (const name of s.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || []) {
      const type = idx.lookup(name)
      if (type) edge(site.file, site.line, type.file, '타입', name)
    }
  }
  for (const t of idx.all) {
    scan(t, t.bases.join(' '))
    for (const m of t.members) {
      scan(m, m.ty + ' ' + m.args)
      const b = m.impl || m
      for (const [, ty, line] of b.locals) scan({ file: b.file, line }, ty)
    }
  }
  return network
}
