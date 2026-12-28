import { make, action } from './insight'
import { icon } from './icons'
import { trace, inputs } from './simulation'
const show = (x) => (x === undefined ? '?' : String(x))
export function scenarios({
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
  partial,
}) {
  const box = make('details', 'simulate')
  box.id = 'simulate'
  const head = make('summary')
  const badge = make('b', '', '조건 실험')
  const status = make('span', 'simStatus')
  status.setAttribute('aria-live', 'polite')
  head.title = '가정값을 넣고 경로와 변수 변화를 확인하세요.'
  head.append(icon('test', 15), badge, icon('down', 13), status)
  const settings = make('div', 'simSettings')
  const form = make('div', 'simInputs')
  const timeline = make('div', 'simSteps')
  const commands = make('div', 'simTools')
  const fields = new Map()
  const manual = new Map()
  const names = inputs(nodes)
  let run,
    at = -1
  const addInput = (key, value = '') => {
    if (!key || fields.has(key)) return
    const label = make('label')
    const input = make('input')
    input.value = value
    input.placeholder = '?'
    input.setAttribute('aria-label', key)
    input.title = 'true / false / 숫자'
    const v = make('code', '', key)
    label.append(v, input)
    fields.set(key, input)
    form.append(label)
    input.onchange = () => {
      manual.clear()
      pick.value = ''
      calculate()
    }
  }
  names.forEach((k) => addInput(k))
  const pick = make('select')
  pick.id = 'scenarioRoute'
  pick.add(new Option('경로 가정', ''))
  routes.forEach(({ choices }, i) => {
    const desc = choices.map(([id, j]) => nodes[id].label + ' = ' + nodes[id].links[j][1]).join(' → ')
    pick.add(new Option(desc, String(i)))
  })
  pick.hidden = !routes.length
  pick.onchange = () => {
    manual.clear()
    for (const field of fields.values()) field.value = ''
    for (const [id, j] of routes[pick.value]?.choices || []) manual.set(id, j)
    calculate()
  }
  pick.setAttribute('aria-label', '경로 가정')
  const stepBack = action('navChip', '이전', () => select(at - 1))
  const stepNext = action('navChip', '다음', () => select(at + 1))
  const end = action('navChip', '끝까지', () => select(run.steps.length - 1))
  const reset = action('navChip', '비우기', () => {
    pick.value = ''
    for (const field of fields.values()) field.value = ''
    manual.clear()
    calculate()
  })
  const preset = make('input')
  preset.placeholder = '가정 이름'
  preset.setAttribute('aria-label', preset.placeholder)
  preset.maxLength = 40
  preset.id = 'presetName'
  const saved = make('div', 'simSaved')
  const key =
    'scenario:' +
    JSON.stringify([solution, body.file, body.name, body.args, nodes.map((n) => [n.line, n.kind])])
  let cases = []
  try {
    const items = JSON.parse(sessionStorage.getItem(key))
    if (Array.isArray(items)) cases = items
  } catch {}
  function presets() {
    saved.replaceChildren()
    for (const item of cases) {
      const group = make('span')
      const choose = action('navChip', item.name, () => {
        manual.clear()
        pick.value = ''
        for (const [n, v] of item.choices) manual.set(n, v)
        for (const [k, v] of fields) v.value = item.values[k] || ''
        preset.value = item.name
        calculate()
      })
      const remove = action('navChip', '×', () => {
        cases = cases.filter((x) => x !== item)
        presets()
      })
      remove.title = '삭제'
      group.append(choose, remove)
      saved.append(group)
    }
    try {
      sessionStorage.setItem(key, JSON.stringify(cases))
    } catch {}
  }
  const save = action('navChip', '가정 저장', () => {
    const name = preset.value.trim()
    if (!name) {
      preset.focus()
      return
    }
    cases = [
      ...cases.filter((item) => item.name !== name),
      {
        name,
        choices: [...manual],
        values: Object.fromEntries([...fields].map(([k, input]) => [k, input.value])),
      },
    ].slice(-10)
    presets()
    preset.value = ''
  })
  save.title = '이번 세션에서 최대 10개'
  presets()
  const storage = make('div', 'simTools simStorage')
  storage.append(preset, save, saved)
  const startBtn = action('navChip simRun', '경로 계산', () => calculate())
  commands.append(pick, startBtn, stepBack, stepNext, end, reset)
  const variables = make('div', 'simValues')
  variables.append(form, storage)
  settings.append(variables, commands, timeline)
  box.append(head, settings)
  function select(i, move = true) {
    if (!run?.steps[i]) return
    at = i
    const s = run.steps[i]
    stepBack.disabled = i === 0
    stepNext.disabled = end.disabled = i === run.steps.length - 1
    status.textContent =
      (partial ? '일부 구문 생략 · ' : '') + '단계 ' + (i + 1) + ' / ' + run.steps.length + ' · ' + run.stop
    timeline.querySelector('.simNow')?.classList.remove('simNow')
    const row = timeline.children[i]
    row.classList.add('simNow')
    if (move) row.scrollIntoView({ block: 'nearest' })
    paint()
    if (move) center(s.id)
    if (move)
      go({
        file: body.file,
        line: s.n.line,
        column: s.n.column,
        name: s.n.label.match(/[\p{L}_][\p{L}\p{N}_]*/u)?.[0],
      })
  }
  function paint() {
    if (!box.open || !run) return
    const ids = new Set(run.steps.map((s) => s.id))
    const links = new Set(
      run.steps
        .filter((s) => s.n.links.length === 1 || s.slot != null)
        .map((s) => s.id + '/' + (s.slot ?? 0)),
    )
    for (const el of world.querySelectorAll('[data-block]')) {
      el.classList.toggle('offPath', !ids.has(+el.dataset.block))
      el.classList.toggle('simFocus', +el.dataset.block === run.steps[at]?.id)
    }
    for (const el of world.querySelectorAll('[data-origin]')) {
      const active = links.has(el.dataset.origin + '/' + el.dataset.slot)
      el.classList.toggle('offPath', !active)
      el.classList.toggle('pathLit', active)
    }
  }
  function calculate() {
    const initial = new Map()
    for (const [k, el] of fields) {
      const v = el.value.trim()
      const val =
        v === 'true'
          ? true
          : v === 'false'
            ? false
            : v !== '' && Number.isFinite(Number(v))
              ? Number(v)
              : undefined
      el.setAttribute('aria-invalid', String(!!v && val === undefined))
      if (val !== undefined) initial.set(k, val)
    }
    run = trace(nodes, start, initial, manual)
    timeline.replaceChildren()
    run.steps.forEach(({ id, n, change, slot, value, count, assumed }, i) => {
      const row = make('div', 'simStep')
      const jump = action('simJump', '', () => select(i))
      jump.append(make('small', '', 'L' + n.line), make('code', '', n.label))
      row.append(jump)
      if (change)
        row.append(
          make('code', 'simDelta', change.key + '  ' + show(change.before) + ' → ' + show(change.after)),
        )
      else if (n.links.length > 1) {
        const select = make('select', 'simChoice')
        select.setAttribute('aria-label', n.label)
        select.add(new Option('결과 가정', ''))
        n.links.forEach(([, l], j) =>
          select.add(new Option(l + (j === slot && !assumed ? ' ✓' : ''), String(j))),
        )
        select.value = slot == null ? '' : String(slot)
        select.onchange = () => {
          const k = id + '@' + count
          manual.delete(id)
          if (select.value === '') manual.delete(k)
          else manual.set(k, +select.value)
          calculate()
        }
        row.append(select)
      } else if (value !== undefined) row.append(make('code', 'simDelta', '→ ' + show(value)))
      timeline.append(row)
    })
    select(run.steps.length - 1, false)
    timeline.scrollTop = timeline.scrollHeight
  }
  box.ontoggle = () => {
    const top = world.closest('.blueprintHost')?.querySelector('#pathSelect')
    if (top) top.disabled = box.open
    if (box.open) {
      manual.clear()
      for (const [id, v] of choices) manual.set(id, v)
      calculate()
      light()
    } else {
      world.querySelectorAll('.simFocus').forEach((n) => n.classList.remove('simFocus'))
      light()
    }
  }
  return {
    box,
    paint,
    changed() {
      if (box.open) {
        manual.clear()
        for (const [id, v] of choices) manual.set(id, v)
        calculate()
      }
    },
  }
}
