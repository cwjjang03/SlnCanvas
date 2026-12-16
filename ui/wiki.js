import { $, make, action, btn, role, variables } from './insight'
import { icon } from './icons'

// Keep only identity and navigation state in history. Re-resolve all links
// against the current project index so a saved note cannot supply a file path.
export function wiki({ context, jump, visit, folder, higher, remember, structureView, focusMember }) {
  const panel = $('wikiPage'),
    toggle = $('wikiToggle'),
    path = $('wikiPath')
  let previous = '',
    sheet = 'page',
    index
  function close() {
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
  }
  function current() {
    const ctx = context(),
      { type: c, maps: s, groups, active, mode, level, categoryName } = ctx
    const map = s.enabled ? s.view === 'mapView' : mode === 'overview'
    const group =
      groups.find((g) => map && g.name === (s.enabled ? s.focus : categoryName)) ||
      groups.find((g) => g.types.includes(c)) ||
      groups[0]
    let member = active
    if (s.enabled && s.view === 'flowView')
      member = c?.methods.find((m) => m.name === s.methodPin?.name && m.args === s.methodPin.args) || active
    if (s.enabled && s.view === 'dataView' && c) {
      const chosen = variables(c).find((v) => v.key === s.variableKey)
      member = chosen?.field || chosen?.owner || active
    }
    const deep = s.enabled ? ['flowView', 'dataView'].includes(s.view) : ['calls', 'detail'].includes(mode)
    return {
      ...ctx,
      group,
      map,
      deep,
      member: map ? null : member,
      root: !s.enabled && mode === 'overview' && level === 'solution',
    }
  }
  function open(kind = 'page') {
    sheet = kind
    toggle.setAttribute('aria-expanded', 'true')
    const nav = $('wikiNav')
    const top = nav.offsetTop + nav.offsetHeight + 5
    panel.style.top = top + 'px'
    panel.style.maxHeight = 'calc(100% - ' + (top + 8) + 'px)'
    panel.hidden = false
    draw()
  }
  function showGroup(g) {
    close()
    if (context().maps.enabled) folder(g.name)
    else {
      remember()
      structureView('group', g.name)
    }
  }
  function up() {
    const { maps: s, group, map, type: c, deep } = current()
    close()
    if (!s.enabled) {
      remember()
      higher()
      return
    }
    if (map || !group) return open('folders')
    if (deep && c) return visit(c)
    showGroup(group)
  }
  function down() {
    const { maps: s, type: c, member, deep, map, root } = current()
    close()
    if (map) return open(root ? 'folders' : 'types')
    if (c && member && !deep) {
      if (s.enabled) return visit(c, member)
      return jump(member.impl || member).then((ok) => {
        if (ok) focusMember(c, member)
      })
    }
    open('links')
  }
  $('wikiUp').onclick = up
  $('wikiDive').onclick = down
  toggle.onclick = () => (panel.hidden ? open() : close())
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
  })
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !e.target.closest('#wikiPage,#wikiNav')) close()
  })
  function refresh() {
    const { model, project, type: c, groups, maps: s, active, mode, level, categoryName, idx } = context()
    if (!model) return
    const stamp = [
      project,
      c?.key,
      active?.name,
      active?.line,
      mode,
      level,
      categoryName,
      s.view,
      s.enabled,
      s.focus,
      s.variableKey,
      s.methodPin?.name,
    ].join('|')
    if (previous === stamp && index === idx) return
    previous = stamp
    index = idx
    const { group, map, member, deep, root } = current()
    const crumbs = []
    function crumb(text, fn, title) {
      if (crumbs.length) crumbs.push(icon('right', 12))
      crumbs.push(action('crumbLink', text, fn, title || text))
    }
    crumb(model.projects[project].name, () => open('folders'), '프로젝트의 폴더 전체 보기')
    if (group && !root && (s.enabled || !map || level === 'group')) crumb(group.name, () => showGroup(group))
    if (c && !map) {
      crumb(c.name, () => visit(c), '클래스 선언과 구조 트리')
      if (member)
        crumb(
          member.name + (member.kind === 'method' ? '()' : ''),
          () => jump(member.impl || member),
          '코드로 이동',
        )
    }
    path.replaceChildren(...crumbs)
    $('wikiUp').disabled = root
    $('wikiUp').title = deep ? '클래스 구조로 (Alt+↑)' : map ? '폴더 목록으로 (Alt+↑)' : '상위 폴더로 (Alt+↑)'
    $('wikiDive').disabled = !groups.length
    $('wikiDive').title = map
      ? '포함된 타입 보기 (Alt+↓)'
      : member && !deep
        ? '구현 또는 사용처 열기 (Alt+↓)'
        : '하위 항목과 관련 코드 (Alt+↓)'
    toggle.disabled = !c && !group
    if (!panel.hidden && !panel.contains(document.activeElement)) draw()
  }
  function draw() {
    const { model, project, type: c, member: m, group, groups, idx, map } = current()
    const folders = sheet === 'folders' || !group
    const types = !folders && (sheet === 'types' || map || !c)
    const title = folders
      ? model.projects[project].name
      : types
        ? group.name
        : m
          ? m.name + (m.kind === 'method' ? '()' : '')
          : c.name
    const header = make('div', 'wikiHead')
    const shut = btn('x', '', close, 'icon')
    shut.title = '닫기'
    header.append(icon('book', 17), make('strong', 'name', title), make('span', 'grow'), shut)
    const article = make('div', 'wikiArticle')
    panel.replaceChildren(header, article)
    const section = (title, links) => {
      if (!links.length) return
      article.append(make('h4', '', title + ' · ' + links.length), ...links)
    }
    function link(name, detail, fn, source) {
      const row = make('div', 'wikiRow')
      const main = action('wikiLink', '', fn, name + ' · ' + detail)
      main.append(make('b', 'name', name), make('small', 'name', detail), icon('right', 14))
      row.append(main)
      if (source) {
        const at = action('wikiLine', 'L' + source.line, () => jump(source), source.file + ' · 코드로 이동')
        row.append(at)
      }
      return row
    }
    const page = sheet === 'page'
    if (!folders && !types) {
      const actions = make('div', 'wikiActions')
      actions.append(action('', '선언', () => jump(m || c)))
      if (m?.impl) actions.append(action('', '구현', () => jump(m.impl)))
      if (m) actions.append(action('', m.kind === 'method' ? '블루프린트' : '사용처', () => visit(c, m)))
      actions.append(action('', '클래스', () => visit(c)))
      article.append(actions)
      if (m) {
        const desc = role(m)
        article.append(make('p', '', (desc.inferred ? '≈ ' : '') + desc.text))
      }
    }
    if (page) {
      const id = JSON.stringify([
        model.path,
        model.projects[project].path,
        folders ? 'project' : types ? group.name : c.file,
        types || folders ? '' : c.name,
        m?.kind,
        m?.name,
        m?.args,
      ])
      const key = 'wikiNote:' + id,
        note = make('textarea', 'wikiNote')
      const status = make('small', 'noteStatus', '이 PC에 자동 저장')
      note.placeholder = '이 페이지에 설계 의도나 확인할 내용을 남기세요.'
      note.setAttribute('aria-label', '위키 메모')
      note.rows = 2
      try {
        note.value = localStorage.getItem(key) || ''
      } catch {}
      note.oninput = () => {
        try {
          if (note.value) localStorage.setItem(key, note.value)
          else localStorage.removeItem(key)
          status.textContent = '저장됨 · 이 PC'
        } catch {
          status.textContent = '메모 저장 실패'
        }
      }
      article.append(note, status)
    }
    const typeLink = (t) => link(t.name, t.methods.length + '개 함수', () => visit(t), t)
    const memberLink = (owner, v, where = v.impl || v) =>
      link(
        v.name + (v.kind === 'method' ? '()' : ''),
        owner.name,
        () => visit(owner, v, where.kind === 'site' ? where : null),
        where,
      )
    if (folders)
      return section(
        '프로젝트 폴더',
        groups.map((g) => link(g.name, g.count + '개 타입', () => showGroup(g))),
      )
    if (types) return section('타입과 파일', group.types.map(typeLink))
    if (!m) {
      section(
        '함수',
        c.methods.map((v) => memberLink(c, v)),
      )
      section(
        '멤버 변수',
        c.fields.map((v) => memberLink(c, v)),
      )
      section(
        '상위 타입',
        c.bases
          .map((b) => idx.lookup(b.split('::').at(-1)))
          .filter(Boolean)
          .map(typeLink),
      )
      section(
        '이 타입을 상속',
        idx.all.filter((t) => t.bases.some((b) => b.split('::').at(-1) === c.name)).map(typeLink),
      )
    } else if (m.kind === 'method') {
      const body = m.impl || m,
        targets = [],
        incoming = [],
        unknown = []
      for (const { target, site, options } of idx.outgoing.get(m) || []) {
        if (target) targets.push(memberLink(target.c, target.m, site))
        else {
          unknown.push(
            link(
              (site.receiver ? site.receiver + '.' : '') + site.name + '()',
              '호출 위치 · L' + site.line,
              () => jump(site),
            ),
          )
          for (const x of options)
            unknown.push(
              link('↳ ' + x.c.name + '.' + x.m.name + x.m.args, x.c.file, () => visit(x.c, x.m, site)),
            )
        }
      }
      for (const edge of idx.incoming.get(m) || []) incoming.push(memberLink(edge.c, edge.m, edge.site))
      section('호출하는 함수', targets)
      section(
        '이 함수와 연결된 변수',
        c.fields.filter((v) => body.refs?.some((r) => r[0] === v.name && !r[4])).map((v) => memberLink(c, v)),
      )
      section('이 함수를 호출하는 곳', incoming)
      section('정의가 불확실한 호출', unknown)
      article.append(
        make('small', 'hintFoot', '객체 타입과 인수 기준으로 분석합니다. 줄 번호로 호출 위치를 확인하세요.'),
      )
    } else {
      const sites = idx.uses.get(m) || []
      section(
        '이 변수를 사용하는 곳',
        sites.map((s) => memberLink(s.c, s.m, s.site)),
      )
    }
    if (!article.querySelector('.wikiRow')) article.append(make('p', '', '연결된 항목이 없습니다.'))
  }
  return { close, refresh }
}
