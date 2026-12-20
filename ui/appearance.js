import { Compartment, StateField, StateEffect } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { vocabulary, themedSyntax, rider } from './rider'

const $ = (id) => document.getElementById(id)
const defaults = { family: 'Consolas', size: 14, palette: 'auto', theme: 'graphite', distinct: false }
const prefKey = 'editorAppearance'
let settings = { ...defaults }
try {
  const saved = JSON.parse(localStorage.getItem(prefKey))
  Object.assign(settings, saved)
  if (!saved?.theme && settings.palette === 'assist') settings.palette = 'auto'
} catch {}
const palette = new Compartment()
let original
function theme() {
  if (settings.palette === 'original') return original
  const language = $('editor').dataset.language
  return ['C++', 'C#'].includes(language)
    ? rider(language, settings.distinct, settings.palette === 'assist')
    : themedSyntax
}
const highlight = StateEffect.define()
const jumpField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(highlight)) return e.value
    return tr.docChanged || tr.selection ? Decoration.none : value
  },
  provide: (field) => EditorView.decorations.from(field),
})
// Highlight the actual CodeMirror selection without changing copy, drag or undo behavior.
const tokenSelection = EditorView.decorations.compute(['doc', 'selection'], (state) => {
  const range = state.selection.main
  if (range.empty || range.to - range.from > 256 || state.selection.ranges.length !== 1)
    return Decoration.none
  const row = state.doc.lineAt(range.from)
  if (range.to > row.to) return Decoration.none
  return Decoration.set([
    Decoration.line({ class: 'cm-tokenLine' }).range(row.from),
    Decoration.mark({ class: 'cm-selectedToken' }).range(range.from, range.to),
  ])
})

export function revealLine(view, line, name, byteColumn, selectToken = false) {
  const row = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
  // Tree-sitter columns are UTF-8 bytes. CodeMirror offsets are UTF-16 code units.
  const start =
    byteColumn === undefined
      ? 0
      : new TextDecoder().decode(new TextEncoder().encode(row.text).subarray(0, byteColumn)).length
  const col = name ? row.text.indexOf(name, start) : -1
  const pos =
    row.from +
    (col >= 0
      ? col
      : byteColumn !== undefined
        ? Math.min(start, row.length)
        : Math.max(0, row.text.search(/\S/)))
  const ranges = [Decoration.line({ class: 'cm-jumpLine' }).range(row.from)]
  if (col >= 0) ranges.push(Decoration.mark({ class: 'cm-jumpToken' }).range(pos, pos + name.length))
  view.dispatch({
    selection: selectToken && col >= 0 ? { anchor: pos + name.length, head: pos } : { anchor: pos },
    effects: [
      highlight.of(Decoration.set(ranges, true)),
      EditorView.scrollIntoView(pos, { y: 'center', x: 'nearest', xMargin: 50 }),
    ],
  })
  view.focus()
}
export function editorDisplay(colors, language) {
  original = colors
  $('editor').dataset.language = language
  return [vocabulary, palette.of(theme()), jumpField, tokenSelection]
}
export function restoreDisplay(view, language) {
  $('editor').dataset.language = language
  view.dispatch({ effects: palette.reconfigure(theme()) })
  view.requestMeasure()
}
export function setupDisplay(call, getView) {
  const panel = $('fontPanel'),
    button = $('fontOptions'),
    family = $('fontFamily'),
    size = $('fontSize'),
    colors = $('codePalette')
  const themes = [...$('themes').querySelectorAll('button')]
  const header = $('themeOptions'),
    distinct = $('semanticColors')
  let fonts = []
  function apply(recolor = false) {
    settings.size = Math.max(10, Math.min(32, Math.round(Number(settings.size) || defaults.size)))
    if (![...colors.options].some((o) => o.value === settings.palette)) settings.palette = 'auto'
    if (!themes.some((b) => b.dataset.theme === settings.theme)) settings.theme = defaults.theme
    const scheme = settings.theme === 'graphite' ? 'rider' : settings.theme
    const active = settings.palette === 'auto' ? scheme : settings.palette
    if (document.documentElement.dataset.theme !== settings.theme) {
      document.documentElement.dataset.theme = settings.theme
      window.ipc.postMessage(
        JSON.stringify({ id: 0, cmd: 'theme', args: { light: settings.theme === 'paper' } }),
      )
    }
    for (const b of themes) b.setAttribute('aria-pressed', String(settings.theme === b.dataset.theme))
    colors.options[0].text = '자동 · ' + colors.querySelector('[value="' + scheme + '"]').textContent
    distinct.checked = !!settings.distinct
    distinct.disabled = settings.palette === 'original'
    $('semanticToggle').hidden = distinct.disabled
    if (!fonts.includes(settings.family)) settings.family = defaults.family
    size.value = settings.size
    $('smaller').disabled = settings.size <= 10
    $('larger').disabled = settings.size >= 32
    family.value = settings.family
    colors.value = settings.palette
    const el = document.documentElement
    el.style.setProperty(
      '--editor-family',
      JSON.stringify(settings.family) + ', "D2Coding", "Malgun Gothic", monospace',
    )
    el.style.setProperty('--editor-size', settings.size + 'px')
    for (const target of [$('code'), $('fontSample')]) {
      target.dataset.palette = active
      target.dataset.distinct = String(settings.distinct && !distinct.disabled)
    }
    const view = getView()
    if (view) {
      if (recolor) view.dispatch({ effects: palette.reconfigure(theme()) })
      view.requestMeasure()
    }
    try {
      localStorage.setItem(prefKey, JSON.stringify(settings))
    } catch {}
  }
  function list(installed) {
    const preferred = [
      'Consolas',
      'Cascadia Mono',
      'Cascadia Code',
      'D2Coding',
      'D2Coding ligature',
      'JetBrains Mono',
      'Fira Code',
      'Ubuntu Mono',
      'Courier New',
    ]
    fonts = [
      ...new Set([...preferred.filter((s) => s === defaults.family || installed.includes(s)), ...installed]),
    ]
    family.replaceChildren(...fonts.map((name) => new Option(name, name)))
  }
  list([settings.family || defaults.family])
  apply()
  call('fonts')
    .then((names) => {
      list(names)
      apply()
    })
    .catch(() => {})
  let opener = button
  function toggle(open) {
    header.setAttribute('aria-expanded', String(open))
    panel.hidden = !open
    if (open) {
      panel.style.right =
        opener === button
          ? Math.min(innerWidth - 360, Math.max(12, innerWidth - button.getBoundingClientRect().right - 50)) +
            'px'
          : ''
      panel.style.top = opener === button ? '98px' : ''
      panel.style.maxHeight = opener === button ? 'calc(100% - 108px)' : ''
    }
    button.setAttribute('aria-expanded', String(open))
  }
  for (const trigger of [button, header])
    trigger.onclick = () => {
      opener = trigger
      toggle(panel.hidden)
    }
  for (const b of themes)
    b.onclick = () => {
      settings.theme = b.dataset.theme
      apply()
    }
  distinct.onchange = () => {
    settings.distinct = distinct.checked
    apply(true)
  }
  $('fontClose').onclick = () => toggle(false)
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !e.target.closest('#fontPanel,#fontOptions,#themeOptions')) toggle(false)
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      toggle(false)
      opener.focus()
    }
  })
  family.onchange = () => {
    settings.family = family.value
    apply()
  }
  colors.onchange = () => {
    settings.palette = colors.value
    apply(true)
  }
  size.onchange = () => {
    settings.size = Number(size.value)
    apply()
  }
  const resize = (delta) => {
    settings.size += delta
    apply()
  }
  $('smaller').onclick = () => resize(-1)
  $('larger').onclick = () => resize(1)
  $('fontReset').onclick = () => {
    settings = { ...defaults }
    apply(true)
  }
  $('editor').addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      resize(-Math.sign(e.deltaY))
    },
    { passive: false },
  )
}
