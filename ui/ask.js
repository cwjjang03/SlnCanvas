import { preference, review, requestAI, isCloud, providerName } from './privacy'
import { $, make, action, role } from './insight'

// Limit what leaves the machine. Search sends ranked symbol summaries, never
// paths or file bodies. Explanation sends only the displayed range.
const splitWords = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || []
const synonyms = {
  종료: 'end finish close stop over',
  시간: 'time clock hour minute',
  근무: 'work day',
  하루: 'day',
  시계: 'clock time',
  확인: 'check is can',
  이벤트: 'event broadcast',
  알림: 'notify broadcast',
  시작: 'start begin',
  플레이어: 'player character',
  이동: 'move travel walk',
  저장: 'save store',
  로드: 'load',
  구매: 'buy purchase',
  아이템: 'item',
  체력: 'hp health',
  상호작용: 'interact interaction',
  획득: 'pickup collect',
  문열기: 'door open',
  문을: 'door',
  여는: 'open',
  주문: 'order',
  처리: 'handle process',
  재고: 'inventory stock',
  금액: 'amount price total',
  계산: 'compute calculate total',
  검사: 'check validate',
  생성: 'create spawn',
  갱신: 'update refresh',
}
export function candidates(idx, q) {
  const words = new Set(
    splitWords(q).map((w) =>
      w.replace(/(?:으로|에서|하고|하는|되는|해줘|하는지|이랑|까지|을|를|가|는|이|에)$/, ''),
    ),
  )
  for (const [word, aliases] of Object.entries(synonyms))
    if (q.includes(word)) for (const w of aliases.split(' ')) words.add(w)
  for (const stop of ['', '코드', '함수', '관련', '찾아줘', '찾기', '알려줘', '어디', '그래프', '부분'])
    words.delete(stop)
  const rows = []
  for (const c of idx.all) {
    for (const m of [null, ...c.rows]) {
      const b = m?.impl || m
      const hint = m ? role(m).text.slice(0, 95) : c.kind
      const calls = b?.calls.slice(0, 6).join(' ') || ''
      const own = splitWords(m?.name || c.name),
        scope = splitWords(c.name),
        actions = splitWords(calls)
      const full = (m?.name || c.name).toLowerCase()
      let score = 0
      for (const w of words) {
        if (full === w) score += 24
        if (own.includes(w)) score += 9
        else if (full.includes(w)) score += 5
        else if (hint.toLowerCase().includes(w)) score += 6
        else if (actions.includes(w)) score += 4
        else if (scope.includes(w)) score += 2
        else if (w.length > 2 && /[가-힣]/.test(w)) {
          const note = (m?.doc || b?.doc || '') + ' ' + hint
          for (let j = 1; j < w.length; j++) if (note.includes(w.slice(j - 1, j + 1))) score += 1.5
        }
      }
      rows.push({ c, m, hint, calls, score: score + (b?.body ? 1 : 0) })
    }
  }
  return rows.sort((a, b) => b.score - a.score).slice(0, 90)
}

export function codexPanel({ context, call, readEditor, readSelection, visit, jump, notify }) {
  const box = $('askBox'),
    input = $('question'),
    output = $('askOutput'),
    submit = $('runAsk'),
    hint = $('askHint')
  let mode = 'find',
    serial = 0,
    running = false
  function busy(on) {
    running = on
    $('cancelAsk').hidden = !on
    submit.disabled = on
    input.disabled = on
    $('askExplain').disabled = on
    $('findGraph').disabled = on
    $('explainCode').disabled = on
  }
  function stop() {
    serial++
    if (running) call('cancelAsk').catch(() => {})
    busy(false)
  }
  function reset() {
    stop()
    box.hidden = true
    input.value = ''
    output.replaceChildren()
    $('codexSearch').setAttribute('aria-expanded', 'false')
  }
  function choose(next) {
    mode = next
    box.hidden = false
    $('codexSearch').setAttribute('aria-expanded', 'true')
    const find = mode === 'find'
    $('findGraph').classList.toggle('active', find)
    $('askExplain').classList.toggle('active', !find)
    submit.textContent = find ? '검색' : '설명'
    input.placeholder = find
      ? '예: 근무 종료를 확인하고 이벤트를 보내는 함수'
      : '이 코드가 하는 일을 설명해줘'
    hint.textContent = '전송 전 질문과 분석 범위를 확인할 수 있습니다.'
    output.replaceChildren()
  }
  function prepare() {
    if (running) return
    choose('find')
    input.value = $('symbolSearch').value.slice(0, 800)
    $('symbolSearch').value = ''
    $('results').hidden = true
    input.focus()
  }
  $('codexSearch').onclick = () => (box.hidden ? prepare() : reset())
  $('findGraph').onclick = () => {
    choose('find')
    input.focus()
  }
  $('askExplain').onclick = () => {
    choose('explain')
    input.focus()
  }
  $('cancelAsk').onclick = () => {
    stop()
    output.textContent = '요청을 중지했습니다.'
  }
  $('closeAsk').onclick = reset
  $('explainCode').onclick = () => {
    if (document.body.classList.contains('bigCode')) $('expandCode').click()
    choose('explain')
    input.value = ''
    run()
  }
  $('askForm').onsubmit = (e) => {
    e.preventDefault()
    run()
  }
  box.onkeydown = (e) => {
    if (e.key === 'Escape') reset()
  }

  async function snippet(ctx) {
    const selected = readSelection()
    const { model, project, file, active, cursor } = ctx
    let text = selected?.text,
      line = selected?.line,
      path = file
    if (!selected) {
      const target = active?.impl || active
      path = target?.file || file
      if (!path) throw Error('먼저 코드를 열어 주세요.')
      const full =
        path === file
          ? readEditor()
          : (await call('read', { solution: model.path, project, file: path })).text
      line = target?.line || Math.max(1, cursor - 14)
      text = full
        .split('\n')
        .slice(line - 1, target?.end || cursor + 15)
        .join('\n')
    }
    if (!text.trim()) throw Error('설명할 코드가 없습니다.')
    const numbered = text.split('\n').map((s, i) => 'L' + (line + i) + ' ' + s)
    if (numbered.join('\n').length > 24000) throw Error('코드가 깁니다. 설명할 부분만 선택해 주세요.')
    return { text: numbered.join('\n'), path, line, end: line + numbered.length - 1 }
  }
  function explain(answer, range, idx) {
    const copy = make('div', 'askText')
    for (const part of answer.split(/(\bL\d+\b)/g)) {
      const n = Number(part.slice(1))
      if (/^L\d+$/.test(part) && n >= range.line && n <= range.end)
        copy.append(
          action('inlineLine', part, () =>
            context().idx === idx
              ? jump({ file: range.path, line: n })
              : notify('코드가 변경되었습니다. 다시 설명을 요청해 주세요.'),
          ),
        )
      else copy.append(part)
    }
    output.replaceChildren(copy)
  }
  function results(rows, ids, reason) {
    output.replaceChildren(make('p', 'askText', reason))
    const links = make('div', 'askLinks')
    for (const id of ids) {
      const { c, m, hint } = rows[id]
      const item = action(
        'askHit',
        (m?.name || c.name) + (m?.kind === 'method' ? '()' : ''),
        async () => {
          const newType = context().idx.all.find((t) => t.key === c.key)
          const newMember = m && newType?.rows.find((v) => m.name === v.name && m.args === v.args)
          if (!newType || (m && !newMember)) return notify('코드가 변경되었습니다. 다시 검색해 주세요.')
          await visit(newType, newMember)
        },
        c.name + ' · ' + c.file + ' · ' + hint,
      )
      item.dataset.hit = m?.name || c.name
      item.append(make('small', 'hitReason', c.name + ' · ' + c.file + ' · ' + hint))
      links.append(item)
    }
    output.append(links)
  }
  async function run() {
    if (running) return
    const ctx = context(),
      question = input.value.trim()
    if (!ctx.model) return
    if (
      mode === 'find' &&
      /^(?:이|현재|선택한|해당|지금|위|아래)?\s*(?:코드|함수|부분)?(?:를|을|에 대해)?\s*(?:설명|해석)|^explain\b/i.test(
        question,
      )
    )
      choose('explain')
    const find = mode === 'find'
    if (find && !question) {
      input.focus()
      return
    }
    const job = ++serial
    busy(true)
    output.textContent = '요청 준비 중…'
    let list = []
    try {
      if (find) {
        if (ctx.loading) throw Error('프로젝트 분석을 마치면 다시 검색해 주세요.')
        const allowed = ctx.idx.all.filter(
          (c) =>
            ($('scopeSearch').value === 'all' || c.project === ctx.project) &&
            (c.project === ctx.project ||
              (!isCloud(preference(ctx).provider) &&
                preference(ctx, c.project).provider === preference(ctx).provider)),
        )
        list = candidates({ all: allowed }, question)
        if (!list.length) throw Error('분석된 심볼이 없습니다. 프로젝트 분석 후 다시 시도하세요.')
        hint.textContent =
          '후보 ' +
          list.length +
          ' · ' +
          (isCloud(preference(ctx).provider)
            ? ctx.model.projects[ctx.project].name
            : $('scopeSearch').selectedOptions[0].text)
        const rows = list.map(({ c, m, hint, calls }, id) => [
          id,
          c.name,
          m?.kind || c.kind,
          m?.name || '',
          hint,
          calls.slice(0, 120),
          ctx.model.projects[c.project]?.name,
          c.file,
        ])
        const payload = await review(ctx, { mode, question, candidates: rows }, hint.textContent, call)
        if (!payload || job !== serial) {
          output.textContent = '전송 취소'
          return
        }
        if (ctx.idx !== context().idx) throw Error('Index changed. Retry.')
        const reply = await requestAI(call, payload, (text) => {
          if (job === serial && ctx.idx === context().idx) output.textContent = text
        })
        if (job !== serial) return
        if (context().idx !== ctx.idx || ctx.file !== context().file)
          throw Error('열린 파일이나 분석 결과가 바뀌었습니다. 다시 검색해 주세요.')
        const ids = reply.ids.filter((i) => Number.isInteger(i) && list[i])
        results(list, ids, reply.answer || '일치하는 항목이 없습니다.')
        if (ids.length) {
          const { c, m } = list[ids[0]]
          if (await visit(c, m))
            hint.textContent = providerName(payload.provider) + ' · ' + c.name + (m ? ' / ' + m.name : '')
        }
      } else {
        const range = await snippet(ctx)
        if (job !== serial) return
        hint.textContent =
          providerName(preference(ctx).provider) +
          ' · ' +
          range.path.split('/').at(-1) +
          ' · L' +
          range.line +
          '–' +
          range.end
        const payload = await review(
          ctx,
          {
            mode,
            question: question || '이 코드의 역할과 동작을 설명해 줘.',
            snippet: range.text,
          },
          range.path + ' · L' + range.line + '–' + range.end,
          call,
        )
        if (!payload || job !== serial) {
          output.textContent = '전송 취소'
          return
        }
        const reply = await requestAI(call, payload, (text) => {
          if (job === serial && ctx.idx === context().idx) output.textContent = text
        })
        if (job === serial) explain(reply.answer, range, ctx.idx)
      }
    } catch (err) {
      if (job !== serial) return
      const fallback = list
        .map((r, i) => (r.score > 1 ? i : -1))
        .filter((i) => i >= 0)
        .slice(0, 5)
      if (fallback.length && ctx.idx === context().idx) {
        hint.textContent = '로컬 검색 결과 · 직접 선택하세요'
        results(list, fallback, err.message)
      } else output.textContent = err.message
    } finally {
      if (job === serial) busy(false)
    }
  }
  return { reset, prepare }
}
