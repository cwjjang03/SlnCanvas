import { MapMode, RangeSetBuilder, RangeValue, StateEffect, StateField } from '@codemirror/state'
import { Decoration, ViewPlugin } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

// Keep hints anchored to their identifiers between edits and the next AST.
class Hint extends RangeValue {
  constructor(kind) {
    super()
    this.kind = kind
    this.startSide = this.endSide = 1
    this.mapMode = MapMode.TrackAfter
  }
}
const kinds = new Map()
const refresh = StateEffect.define()
export const vocabulary = StateField.define({
  create: () => ({}),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(refresh)) return e.value
    return tr.docChanged && value.hints ? { ...value, hints: value.hints.map(tr.changes) } : value
  },
})
export function updateVocabulary(view, idx, file, hints) {
  const types = new Map(),
    members = new Map()
  for (const t of idx.all)
    if (t.kind !== 'module')
      types.set(
        t.name,
        /interface|enum/.test(t.kind) && file.toLowerCase().endsWith('.cs') ? 'interface' : 'type',
      )
  for (const t of idx.byFile.get(file) || []) {
    for (const f of t.fields) members.set(f.name, f.kind === 'property' ? 'property' : 'field')
    for (const m of t.methods) members.set(m.name, 'function')
  }
  const ranges = new RangeSetBuilder()
  for (const [offset, kind] of hints || []) {
    if (!kinds.has(kind)) kinds.set(kind, new Hint(kind))
    ranges.add(offset, offset, kinds.get(kind))
  }
  view.dispatch({ effects: refresh.of({ types, members, hints: ranges.finish() }) })
}

// Other CodeMirror languages still use the same palette.
export const themedSyntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.name, t.variableName, t.propertyName, t.attributeName], color: 'var(--field)' },
    { tag: [t.className, t.typeName, t.tagName], color: 'var(--type)' },
    { tag: t.namespace, color: 'var(--namespace)' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--function)' },
    { tag: [t.keyword, t.bool, t.null, t.atom, t.standard(t.typeName)], color: 'var(--keyword)' },
    { tag: t.number, color: 'var(--number)' },
    { tag: [t.string, t.regexp, t.character], color: 'var(--string)' },
    { tag: t.operator, color: 'var(--operator)' },
    { tag: [t.punctuation, t.bracket], color: 'var(--punctuation)' },
    { tag: t.comment, color: 'var(--comment)' },
    { tag: t.meta, color: 'var(--macro)' },
    { tag: t.escape, color: 'var(--escape)' },
  ]),
)

const shared =
  'bool break case catch char class const continue default do double else enum explicit extern false float for goto if int long namespace new operator private protected public return short sizeof static struct switch this throw true try using virtual void volatile while'
const words = (s) => new Set((shared + ' ' + s).split(' '))
const cppWords = words(
  'alignas alignof and and_eq asm auto bitand bitor char8_t char16_t char32_t compl concept const_cast consteval constexpr constinit co_await co_return co_yield decltype delete dynamic_cast export final friend inline mutable noexcept not not_eq nullptr or or_eq override register reinterpret_cast requires signed static_assert static_cast template thread_local typeid typename union unsigned wchar_t xor xor_eq __declspec __forceinline',
)
const csWords = words(
  'abstract add alias and as ascending async await base by byte checked decimal delegate descending dynamic equals event file finally fixed foreach from get global group implicit in init interface internal into is join let lock managed nameof nint not notnull nuint null object on or orderby out override params partial readonly record ref remove required sbyte scoped sealed select set stackalloc string typeof uint ulong unchecked unmanaged unsafe ushort var when where with yield',
)
const reflection = /^(?:UCLASS|USTRUCT|UENUM|UINTERFACE|UPROPERTY|UFUNCTION|UPARAM|UMETA|UDELEGATE)$/
const ueType = /^(?:[UAFITES][A-Z]\w+|u?int(?:8|16|32|64)(?:_t)?|size_t|[A-Z]\w*_t)$/
const lex =
  /\s+|\/\/.*|\/\*|#\s*[a-zA-Z_]\w*|(?:u8|[LuU])?R"([^\s()\\]{0,16})\(|(?:\$@|\$+|@\$?|u8|[LuU])?(?:"{3,}|"|')|(?:0[xX][a-fA-F0-9'_]+(?:\.[\da-fA-F'_]*)?(?:[pP][+-]?\d+)?|0[bB][01'_]+|(?:\d[\d'_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)[uUlLfFdDmM]*|@?[\p{ID_Start}_][\p{ID_Continue}]*|::|->|./uy
const idStart = /^[@_\p{ID_Start}]/u
function nameRole(name, tail, previous, ctx, cs, hint, info) {
  if ((cs ? csWords : cppWords).has(name)) return 'keyword'
  if (!cs && ctx.reflect > 0) return 'specifier'
  const invocation = /^\s*(?:<[^;{}()]*>)?\s*\(/.test(tail)
  if (
    !cs &&
    (reflection.test(name) ||
      /^(?:DECLARE_|DEFINE_|IMPLEMENT_|GENERATED_|UE_|[A-Z0-9_]+_API$|TEXT$|check(?:f|Slow)?$|ensure(?:Always)?(?:Msgf)?$)/.test(
        name,
      ) ||
      (invocation && /^[A-Z_][A-Z0-9_]{2,}$/.test(name)))
  )
    return 'macro'
  if (hint === 'parameter' || hint === 'local' || hint === 'macro' || hint === 'enumerator') return hint
  if (hint === 'field' || hint === 'property')
    return info.members?.get(name) === 'property' ? 'property' : hint
  if (hint === 'function' || hint === 'interface' || hint === 'namespace') return hint
  if (previous === 'namespace' || (previous === 'using' && cs) || previous === 'import') return 'namespace'
  if (info.types?.has(name)) return info.types.get(name)
  if (hint === 'type') return 'type'
  if (!cs && /^[A-Z_][A-Z0-9_]{2,}$/.test(name)) return 'macro'
  if (invocation) return 'function'
  if (previous === '.' || previous === '->') return cs ? 'property' : 'field'
  if (info.members?.has(name)) return info.members.get(name)
  if (ueType.test(name) || /^(?:class|interface|enum|struct|new|typename|record)$/.test(previous))
    return 'type'
  if (hint === 'qualifier' || /^\s*::/.test(tail)) return 'namespace'
  if (cs && /^\p{Lu}/u.test(name) && /^\s*(?:\.|<|\??\s+\w)/.test(tail)) return 'type'
  return 'variable'
}

const markCache = new Map()
function token(kind, name, distinct, legacy) {
  const split = distinct && (kind === 'local' || kind === 'parameter')
  let slot = 0
  if (split) for (let i = 0; i < name.length; i++) slot = (slot * 31 + name.charCodeAt(i)) % 8
  const ink = split ? 'symbol' + slot : kind
  const key = kind + '/' + ink + '/' + legacy
  if (!markCache.has(key)) {
    markCache.set(
      key,
      Decoration.mark({
        class: 'rd-token' + (legacy ? ' va-' + kind : ''),
        attributes: { 'data-rd': kind, style: '--ink:var(--' + ink + ')' },
      }),
    )
  }
  return markCache.get(key)
}

// Line checkpoints carry multiline comments, C++ raw delimiters, nested C#
// interpolations and UE reflection lists across the viewport boundary.
function scan(row, ctx, cs, info, emit) {
  const s = row.text
  let previous = '',
    i = 0
  function paint(end, kind) {
    if (emit && end > i) emit(row.from + i, row.from + end, kind, s.slice(i, end))
    i = end
  }
  function comment(end) {
    const start = i
    if (emit && ctx.doc) {
      for (const m of s.slice(i, end).matchAll(/<\/?[a-zA-Z][^>]*>|[@\\](?:param|return|brief|see)\b/g)) {
        paint(start + m.index, 'comment')
        paint(i + m[0].length, 'docTag')
      }
    }
    paint(end, 'comment')
  }
  while (i < s.length) {
    if (ctx.block) {
      const stop = s.indexOf('*/', i)
      comment(stop < 0 ? s.length : stop + 2)
      if (stop >= 0) {
        ctx.block = false
        ctx.doc = false
      }
      continue
    }
    const quote = ctx.quotes.at(-1)
    if (quote && !quote.depth) {
      let j = i
      while (j < s.length) {
        if (quote.verbatim && s.startsWith('""', j)) {
          j += 2
          continue
        }
        if (s.startsWith(quote.end, j)) {
          paint(j + quote.end.length, 'string')
          ctx.quotes.pop()
          break
        }
        if (!quote.raw && !quote.verbatim && s[j] === '\\') {
          paint(j, 'string')
          const escape = /^\\(?:[xuU][a-fA-F0-9]+|[0-7]{1,3}|.?)/u.exec(s.slice(i))[0]
          paint(i + escape.length, 'escape')
          break
        }
        if (quote.interpolate && s[j] === '{') {
          if (s[j + 1] === '{') {
            j += 2
            continue
          }
          paint(j, 'string')
          paint(i + 1, 'punctuation')
          quote.depth = 1
          previous = ''
          break
        }
        j++
      }
      if (j === s.length) paint(j, 'string')
      continue
    }
    lex.lastIndex = i
    const m = lex.exec(s)
    const name = m[0],
      end = i + name.length
    if (/^\s/.test(name)) {
      i = end
      continue
    }
    if (name === '/*') {
      ctx.block = true
      ctx.doc = s[i + 2] === '*'
      continue
    }
    if (name.startsWith('//')) {
      ctx.doc = name.startsWith('///') || name.startsWith('//!')
      comment(s.length)
      ctx.doc = false
      break
    }
    if (name.startsWith('#')) {
      paint(end, 'directive')
      const path = /^\s*<[^>]+>/.exec(s.slice(i))
      if (path && /include/.test(name)) paint(i + path[0].length, 'string')
    } else if (m[1] !== undefined || (/["']$/.test(name) && !/^\d/.test(name))) {
      const raw = m[1] !== undefined || name.endsWith('"""')
      ctx.quotes.push({
        end: m[1] !== undefined ? ')' + m[1] + '"' : name.match(/["']+$/)[0],
        raw,
        verbatim: cs && name.includes('@'),
        interpolate: cs && name.includes('$'),
        depth: 0,
      })
      paint(end, 'string')
    } else if (idStart.test(name)) {
      if (emit)
        paint(end, nameRole(name, s.slice(end), previous, ctx, cs, info.roles?.get(row.from + i), info))
      else i = end
      if (!cs && reflection.test(name)) ctx.reflect = -1
    } else if (/^(?:\d|\.\d)/.test(name)) paint(end, 'number')
    else {
      if (ctx.reflect) {
        if (name === '(') ctx.reflect = ctx.reflect < 0 ? 1 : ctx.reflect + 1
        else if (name === ')') ctx.reflect = Math.max(0, ctx.reflect - 1)
        else if (name === ';') ctx.reflect = 0
      }
      if (quote?.depth) {
        if (name === '{') quote.depth++
        if (name === '}') quote.depth--
      }
      paint(end, /^[{}()[\].,;:]$/.test(name) ? 'punctuation' : 'operator')
    }
    previous = name
  }
  const last = ctx.quotes.at(-1)
  if (last && !last.depth && !last.raw && !last.verbatim && !s.endsWith('\\')) ctx.quotes.pop()
}

export function rider(language, distinct, legacy) {
  const cs = language === 'C#'
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.checkpoints = []
        this.build(view)
      }
      update(u) {
        if (u.docChanged) {
          let first = u.startState.doc.lines
          u.changes.iterChangedRanges((from) => {
            first = Math.min(first, u.startState.doc.lineAt(from).number)
          })
          this.checkpoints.length = Math.min(first - 1, this.checkpoints.length)
        }
        if (u.docChanged || u.viewportChanged || u.state.field(vocabulary) !== u.startState.field(vocabulary))
          this.build(u.view)
      }
      build(view) {
        const state = view.state,
          info = { ...state.field(vocabulary), roles: new Map() },
          doc = state.doc,
          ranges = []
        const first = doc.lineAt(view.viewport.from).number,
          last = doc.lineAt(view.viewport.to).number
        info.hints?.between(doc.line(first).from, doc.line(last).to, (at, _, v) => {
          info.roles.set(at, v.kind)
        })
        const begin = Math.min(first, this.checkpoints.length + 1)
        const ctx = begin > 1 ? structuredClone(this.checkpoints[begin - 2]) : { quotes: [], reflect: 0 }
        const add = (a, b, kind, name) => ranges.push(token(kind, name, distinct, legacy).range(a, b))
        for (let n = begin; n <= last; n++) {
          scan(doc.line(n), ctx, cs, info, n >= first ? add : null)
          if (n > this.checkpoints.length)
            this.checkpoints.push({ ...ctx, quotes: ctx.quotes.map((q) => ({ ...q })) })
        }
        this.decorations = Decoration.set(ranges)
      }
    },
    { decorations: (p) => p.decorations },
  )
}
