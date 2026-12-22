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
export function createEditor(file, text, changed, readOnly = false) {
  readOnly ||= file.startsWith('UE:/')
  return new EditorView({
    parent: document.getElementById('editor'),
    doc: text,
    extensions: [
      basicSetup,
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
        if (u.docChanged || u.selectionSet) changed(u.docChanged)
      }),
    ],
  })
}
