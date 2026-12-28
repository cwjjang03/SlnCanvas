import { editorDisplay } from './appearance'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { csharp } from '@replit/codemirror-lang-csharp'
import { cpp } from '@codemirror/lang-cpp'
import { javascript } from '@codemirror/lang-javascript'
import { xml } from '@codemirror/lang-xml'
import { oneDarkTheme } from '@codemirror/theme-one-dark'
const colors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.keyword, color: '#c6a2ff' },
    { tag: [t.name, t.variableName, t.propertyName], color: '#c0d5f2' },
    { tag: [t.namespace, t.className, t.typeName, t.tagName], color: '#76dec4' },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)],
      color: '#86b9ff',
    },
    { tag: [t.bool, t.number, t.null, t.atom], color: '#f4bc84' },
    { tag: [t.string, t.special(t.string), t.regexp], color: '#b4d694' },
    { tag: [t.operator, t.punctuation, t.bracket], color: '#a9b6ce' },
    { tag: t.comment, color: '#8191a7', fontStyle: 'italic' },
    { tag: t.meta, color: '#d9ae82' },
  ]),
)
export function syntax(name) {
  const ext = name.split('.').at(-1).toLowerCase()
  if (ext === 'cs') return ['C#', '', csharp]
  if (/^(c|cxx|cc|cpp|h|hpp|inl|ixx|hxx|hlsl|shader|usf|ush)$/.test(ext)) return ['C++', 'cpp', cpp]
  if (/proj$|^(xaml|xml|resx|props|targets|html)$/.test(ext)) return ['XML', 'xml', xml]
  if (/^(?:json|jsonc|uproject|uplugin)$/.test(ext)) return ['JSON', 'ts', javascript]
  if (/^(js|jsx|ts|tsx)$/.test(ext))
    return [
      ext.toUpperCase(),
      'ts',
      () => javascript({ typescript: ext.startsWith('ts'), jsx: ext.endsWith('x') }),
    ]
  return [ext.toUpperCase(), 'ts', () => []]
}
export function fileIcon(el, name) {
  const [lang, style] = syntax(name)
  el.className = 'fileIcon ' + style
  el.textContent = lang === 'XML' ? '</>' : lang.length > 3 ? '{}' : lang
}
const vocab = new WeakMap()
export function vocabulary(view, idx, path) {
  const labels = new Map()
  const add = (label, type, detail) => {
    if (label && !labels.has(label) && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(label))
      labels.set(label, { label, type, detail })
  }
  for (const c of [...(idx.byFile.get(path) || []), ...idx.all]) {
    add(c.name, 'class', c.kind)
    for (const m of c.rows) {
      add(m.name, m.kind === 'method' ? 'method' : 'property', c.name + (m.args || ''))
      if (c.file === path || m.impl?.file === path)
        for (const [n, t] of (m.impl || m).locals || []) add(n, 'variable', t)
    }
  }
  if (/\.(cpp|h|hpp)$/i.test(path))
    for (const keyword of [
      'UFUNCTION',
      'UPROPERTY',
      'UCLASS',
      'GENERATED_BODY',
      'BlueprintCallable',
      'BlueprintReadOnly',
      'ReplicatedUsing',
      'GetWorld',
      'GetTimerManager',
      'AddDynamic',
      'Broadcast',
    ])
      add(keyword, 'keyword', 'UE')
  vocab.set(view, [...labels.values()])
}
function suggest(ctx) {
  const word = ctx.matchBefore(/[\p{L}_][\p{L}\p{N}_]*$/u)
  if (!ctx.explicit && (!word || word.text.length < 3)) return null
  const term = (word?.text || '').toLowerCase()
  const items = vocab.get(ctx.view)
  if (!items) return null
  const options = items.filter((i) => i.label.toLowerCase().startsWith(term)).slice(0, 100)
  return options.length ? { from: word?.from ?? ctx.pos, options } : null
}
export function createEditor(
  file,
  text,
  changed,
  readOnly = false,
  parent = document.getElementById('editor'),
) {
  readOnly ||= file.startsWith('UE:/')
  return new EditorView({
    parent,
    doc: text,
    extensions: [
      basicSetup,
      EditorState.languageData.of(() => (readOnly ? [] : [{ autocomplete: suggest }])),
      oneDarkTheme,
      editorDisplay(colors, syntax(file)[0]),
      indentUnit.of('    '),
      keymap.of([indentWithTab]),
      syntax(file)[2](),
      EditorState.readOnly.of(readOnly),
      EditorView.editable.of(!readOnly),
      EditorView.contentAttributes.of({
        'aria-label': '소스 코드',
        spellcheck: 'false',
        ...(readOnly ? { tabindex: '0' } : {}),
      }),
      EditorView.updateListener.of((u) => {
        if ((u.docChanged || u.selectionSet) && u.view.dom.isConnected) changed(u.docChanged)
      }),
    ],
  })
}
