import { make } from './insight'
import { setDiagnostics } from '@codemirror/lint'

const markers = new WeakMap()
export function annotate(view, rows) {
  if (!view) return
  const doc = view.state.doc
  const diagnostics = rows.map((r) => {
    const line = doc.line(Math.min(doc.lines, Math.max(1, r.line)))
    const from = Math.max(line.from, Math.min(line.to, line.from + r.column))
    const word = view.state.wordAt(from)
    return { from, to: word?.to || Math.min(from + 1, line.to), severity: r.severity, message: r.message }
  })
  markers.set(view, !!rows.length)
  view.dispatch(setDiagnostics(view.state, diagnostics))
}
export function automatic({ flow, buffers, editor, notify }) {
  let enabled = false,
    timer,
    serial = 0,
    running = false
  function changed() {
    clearTimeout(timer)
    const id = ++serial
    const view = editor()
    if (view && markers.get(view))
      queueMicrotask(() => {
        if (view === editor()) annotate(view, [])
      })
    if (!enabled || !view) return
    const scan = async () => {
      if (id !== serial || view !== editor() || !enabled) return
      if (running) {
        timer = setTimeout(scan, 1000)
        return
      }
      const f = flow.context().file
      if (!f || f.startsWith('UE:/') || !/\.(cs|cpp|cc|c|h|hpp|cxx)$/i.test(f)) return
      running = true
      try {
        if (!(await flow.ready())) return
        const data = await flow.semantic(buffers(), true)
        if (id === serial && editor() === view) annotate(view, data.diagnostics)
      } catch (e) {
        if (id === serial && editor() === view) notify(e.message)
      } finally {
        running = false
      }
    }
    timer = setTimeout(scan, 1800)
  }
  return {
    changed,
    editor,
    get enabled() {
      return enabled
    },
    toggle(on) {
      enabled = on
      changed()
    },
  }
}
export function compilerPanel({
  ctx,
  flow,
  body,
  tools,
  chip,
  hint,
  result,
  section,
  live,
  buffers,
  point,
  applyEdits,
  auto,
}) {
  if (!ctx.file || ctx.file.startsWith('UE:/') || !/\.(cs|cpp|cc|c|h|hpp|cxx)$/i.test(ctx.file)) {
    body.append(hint('프로젝트의 C# 또는 C++ 파일을 선택하세요.'))
    return
  }
  const view = auto.editor()
  const service = ctx.file.endsWith('.cs') ? 'Roslyn' : 'clangd'
  const panel = make('div'),
    preview = make('div')
  const label = make('label', 'checkAuto')
  const check = make('input')
  check.type = 'checkbox'
  check.checked = auto.enabled
  check.onchange = () => auto.toggle(check.checked)
  label.append(check, document.createTextNode('편집 후 자동 검사'))
  const submit = chip('지금 검사', async () => {
    submit.disabled = true
    panel.replaceChildren(hint('분석 중…'))
    try {
      const data = await flow.semantic(buffers(), true)
      if (!body.isConnected || live().file !== ctx.file || auto.editor() !== view) return
      annotate(view, data.diagnostics)
      panel.replaceChildren(
        make(
          'p',
          'navStatus',
          data.origin +
            '  ·  ' +
            data.matches.length +
            ' / ' +
            data.total +
            ' calls · ' +
            data.flagCount +
            ' flags',
        ),
      )
      section(panel, '진단', data.diagnostics.length)
      if (!data.receivedDiagnostics) panel.append(hint('컴파일러에서 진단을 받지 못했습니다.'))
      if (data.origin === 'Fallback')
        panel.append(hint('컴파일 설정을 찾지 못해 기본 옵션으로 검사했습니다.'))
      for (const d of data.diagnostics) {
        const row = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, d.line)))
        const column = new TextEncoder().encode(row.text.slice(0, d.column)).length
        panel.append(result({ ...d, column }, d.message, d.severity, row.text))
      }
    } catch (e) {
      panel.replaceChildren(hint(e.message))
    } finally {
      submit.disabled = false
    }
  })
  submit.id = 'inspectNow'
  body.append(tools(submit, label), hint(service + ' · .NET 9 SDK · ' + ctx.file), panel)
  if (!point || point.literal) {
    body.append(hint('이름을 선택한 뒤 F2를 눌러 변경 위치를 확인하세요.'))
    return
  }
  section(body, '이름 변경')
  const name = make('input', 'investSearch')
  name.id = 'renameTo'
  name.value = point.name
  name.oninput = () => preview.replaceChildren()
  const run = chip('변경 미리보기', async () => {
    const value = name.value.trim()
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) || value === point.name)
      throw Error('새 식별자를 입력하세요.')
    if (auto.editor() !== view || live().file !== point.file)
      throw Error('코드가 변경되었습니다. 다시 분석해 주세요.')
    run.disabled = true
    preview.replaceChildren(hint('분석 중…'))
    const doc = view.state.doc
    try {
      const snapshot = buffers()
      const data = await flow.semantic(snapshot, true, {
        name: point.name,
        line: point.line,
        utf16: point.prefix.length,
        newName: value,
      })
      if (!body.isConnected || name.value.trim() !== value || doc !== view.state.doc) return
      preview.replaceChildren()
      const changes = data.edits
      section(preview, point.name + ' → ' + value, changes.length)
      if (!changes.length) {
        preview.append(hint('변경 가능한 위치를 확인하지 못했습니다.'))
        return
      }
      const apply = chip('편집 탭에 적용', async () => {
        if (name.value.trim() !== value || view.state.doc !== doc || live().file !== ctx.file)
          throw Error('코드가 변경되었습니다. 다시 분석해 주세요.')
        apply.disabled = true
        try {
          await applyEdits(changes, point.name, value, data.hashes, snapshot)
          preview.replaceChildren(hint('편집 탭에 반영했습니다. 저장 전 검토하세요.'))
        } finally {
          apply.disabled = false
        }
      })
      apply.id = 'applyRename'
      preview.append(apply)
      for (const edit of changes)
        preview.append(
          result({ ...edit, name: point.name, column: undefined }, edit.preview, 'L' + edit.line, edit.file),
        )
    } catch (e) {
      preview.replaceChildren(hint(e.message))
    } finally {
      run.disabled = false
    }
  })
  run.id = 'previewRename'
  body.append(
    hint('컴파일러가 찾은 위치만 바꿉니다. 리플렉션, 문자열, 블루프린트 등은 별도로 확인하세요.'),
    name,
    tools(run),
    preview,
  )
}
