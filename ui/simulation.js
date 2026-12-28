// Evaluate a deliberately small, side-effect-free expression grammar.
// A missing value is unknown. Never run source text or invoke a project function.
const lex =
  /\s*(\d+(?:\.\d*)?(?:[fFuUlL]+)?|[\p{L}_][\p{L}\p{N}_]*(?:(?:\.|->|::)[\p{L}_][\p{L}\p{N}_]*)*(?:\(\))?|==|!=|<=|>=|&&|\|\||[()+*/%<>!-])/uy
const rank = new Map([
  ['||', 1],
  ['&&', 2],
  ['==', 3],
  ['!=', 3],
  ['<', 4],
  ['>', 4],
  ['<=', 4],
  ['>=', 4],
  ['+', 5],
  ['-', 5],
  ['*', 6],
  ['/', 6],
  ['%', 6],
])
const clean = (s) =>
  s
    .trim()
    .replace(/\bthis(?:\.|->)/g, '')
    .replace(/;$/, '')
    .trim()
const numeric = (n) => typeof n === 'number' && Number.isFinite(n)
const operators = new Map([
  ['==', (a, b) => a === b],
  ['!=', (a, b) => a !== b],
  ['<', (a, b) => a < b],
  ['>', (a, b) => a > b],
  ['<=', (a, b) => a <= b],
  ['>=', (a, b) => a >= b],
  ['+', (a, b) => a + b],
  ['-', (a, b) => a - b],
  ['*', (a, b) => a * b],
  ['/', (a, b) => a / b],
  ['%', (a, b) => a % b],
  ['&&', (a, b) => !!a && !!b],
  ['||', (a, b) => !!a || !!b],
])
function binary(op, a, b) {
  if (op === '&&' && a !== undefined && !a) return false
  if (op === '||' && a !== undefined && a) return true
  if (a === undefined || b === undefined) return
  const v = operators.get(op)?.(a, b)
  if (typeof v === 'boolean' || numeric(v)) return v
}
export function evaluate(expr, env, needed = new Set()) {
  const s = clean(expr)
  if (!s || s.length >= 200) return
  const tokens = []
  for (let i = 0; i < s.length;) {
    lex.lastIndex = i
    const m = lex.exec(s)
    if (!m) return
    i = lex.lastIndex
    tokens.push(m[1])
  }
  let i = 0
  function parse(priority) {
    const t = tokens[i++]
    let v
    if (t === '(') {
      v = parse(0)
      if (tokens[i++] !== ')') throw Error()
    } else if (['!', '-', '+'].includes(t)) {
      const arg = parse(7)
      if (arg !== undefined) v = t === '!' ? !arg : t === '-' ? -arg : +arg
    } else if (t === 'true') v = true
    else if (t === 'false' || t === 'nullptr' || t === 'null') v = false
    else if (/^\d/.test(t || '')) v = Number(t.replace(/[fFuUlL]+$/, ''))
    else if (t && /^[\p{L}_]/u.test(t)) {
      if (!env.has(t)) needed.add(t)
      v = env.get(t)
    } else throw Error()
    while (rank.get(tokens[i]) >= priority) {
      const op = tokens[i++]
      v = binary(op, v, parse(rank.get(op) + 1))
    }
    return v
  }
  try {
    const val = parse(0)
    if (i === tokens.length) return val
  } catch {}
}
const ident = String.raw`[\p{L}_][\p{L}\p{N}_]*(?:(?:\.|->)[\p{L}_][\p{L}\p{N}_]*)*`
const assign = new RegExp('^(?:[\\w:<>?*&]+\\s+)*(' + ident + ')\\s*([+*/%-]?=)(?!=)(.+)$', 'u')
const mutate = new RegExp('^(?:(\\+\\+|--)(' + ident + ')|(' + ident + ')(\\+\\+|--))$', 'u')
function write(node, env, needed) {
  if (!['대입', '선언', '초기화', '실행'].includes(node.kind)) return
  const code = clean(node.label)
  const set = code.match(assign),
    inc = code.match(mutate)
  if (!set && !inc) return
  const key = set?.[1] || inc[2] || inc[3],
    op = set?.[2] || inc[1] || inc[4]
  const before = env.get(key)
  if (op !== '=' && !env.has(key)) needed.add(key)
  const rhs = set ? evaluate(set[3], env, needed) : 1
  const after = op === '=' ? rhs : binary(op[0], before, rhs)
  env.set(key, after)
  return { key, before, after }
}
const branch = (n) => n.links.length > 1
const inputKey = (node) => clean(node.label)
export function inputs(nodes) {
  const needed = new Set(),
    env = new Map()
  for (const node of nodes) {
    if (branch(node)) {
      const found = new Set()
      evaluate(node.label, env, found)
      for (const k of found) needed.add(k)
    }
    write(node, new Map(), needed)
  }
  return [...needed]
}
export function trace(nodes, start, initial, manual = new Map(), limit = 160) {
  const env = new Map(initial),
    steps = [],
    counts = new Map()
  let id = start,
    stop = '완료'
  while (nodes[id] && steps.length < limit) {
    const n = nodes[id],
      key = inputKey(n)
    const count = (counts.get(id) || 0) + 1
    counts.set(id, count)
    const step = { id, n, count, change: write(n, env, new Set()) }
    steps.push(step)
    if (!n.links.length) {
      if (n.kind === '반환') step.value = evaluate(key.replace(/^(co_)?return\s*/, ''), env)
      return { steps, stop: n.kind === '반환' ? '반환' : n.kind === '예외' ? '예외' : stop }
    }
    let next = 0
    if (branch(n)) {
      step.value = evaluate(key, env)
      let answer = manual.get(id + '@' + count) ?? manual.get(id)
      if (answer !== undefined) step.assumed = true
      if (answer === undefined && step.value !== undefined) {
        if (n.kind === '선택') {
          const matches = n.links.map(([, l]) => l.replace(/^case\s+/, '').replace(/:$/, ''))
          const i = matches.findIndex((v) => evaluate(v, env) === step.value)
          answer = i >= 0 ? i : matches.findIndex((v) => v === 'default' || v === '그 외')
        } else answer = step.value ? 0 : 1
      }
      if (!n.links[answer]) return { steps, stop: '조건 선택 필요' }
      next = answer
      step.slot = next
    }
    id = n.links[next][0]
  }
  return { steps, stop: '단계 제한' }
}
