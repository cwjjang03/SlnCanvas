import { updates } from './updates'
import { $, make, action } from './insight'
import { projects, impact, graphImage, selected, compare, gitView } from './analysis'
import { preference, keyOf, isCloud, scopeOf } from './privacy'
export { preference } from './privacy'

function noteKey(ctx) {
  const c = ctx.type,
    m = selected(ctx)
  return [
    ctx.model.projects[ctx.project].path,
    c?.file || 'project',
    c?.name || '',
    m?.kind || null,
    m?.name || null,
    m?.args ?? null,
  ]
}
function notes(ctx) {
  const rows = []
  for (const name of Object.keys(localStorage).filter((k) => k.startsWith('wikiNote:'))) {
    try {
      const [path, ...id] = JSON.parse(name.slice(9))
      if (path === ctx.model.path) rows.push({ id, text: localStorage.getItem(name) })
    } catch {}
  }
  return rows
}
const noteId = (ctx, id) => 'wikiNote:' + JSON.stringify([ctx.model.path, ...id])
export function markdown(rows) {
  return (
    '# SlnCanvas\n\n' +
    rows
      .map(
        ({ id, text }) =>
          '<!-- sln-note ' +
          encodeURIComponent(JSON.stringify(id)) +
          ' -->\n## ' +
          (id[2] || id[1]) +
          (id[4] ? '.' + id[4] : '') +
          '\n\n' +
          text,
      )
      .join('\n\n') +
    '\n'
  )
}
export function parseNotes(raw) {
  const rows = raw.startsWith('# SlnCanvas')
    ? raw
        .replace(/\r/g, '')
        .split(/^<!-- sln-note /m)
        .slice(1)
        .map((part) => {
          const [header, , , ...rest] = part.split('\n')
          return { id: JSON.parse(decodeURIComponent(header.split(' ')[0])), text: rest.join('\n').trimEnd() }
        })
    : JSON.parse(raw)
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (r) =>
        !Array.isArray(r?.id) ||
        r.id.length !== 6 ||
        !r.id.every((x) => x == null || typeof x === 'string') ||
        typeof r.text !== 'string',
    )
  )
    throw Error('Invalid SlnCanvas notes')
  return rows
}
export function studio({ flow, call, notify, buffers, tabs, confirm, docArgs, unshare, applyUpdate }) {
  const updatePage = updates({ call, apply: applyUpdate, open: () => show('updates') })
  const dlg = $('studio'),
    menu = $('toolMenu')
  const items = {
    projects: '프로젝트 참조',
    impact: '영향 범위',
    changes: 'Git 변경',
    diff: '편집 비교',
    pins: '북마크',
    notes: '위키 관리',
    export: '그래프 저장',
    ide: '외부 편집기',
    report: '분석 결과',
    settings: '설정',
    updates: '업데이트',
  }
  const save = async (ext, source) => {
    const path = await call('saveAsset', { ext, source })
    if (path) $('toolTitle').textContent = path
  }
  function open(c, m, site) {
    dlg.close()
    return site ? flow.reveal(site) : flow.visit(c, m)
  }
  const launch = (i) => {
    dlg.close()
    flow.openProject(i)
  }
  const titles = (host, s) => host.append(make('h4', '', s))
  function strip(host, ...controls) {
    const row = make('div', 'toolActions')
    row.append(...controls)
    host.append(row)
    return row
  }
  const button = (label, fn) =>
    action('mini', label, async () => {
      try {
        await fn()
      } catch (e) {
        $('toolTitle').textContent = e.message
      }
    })
  function pane(key) {
    if (!dlg.open) dlg.showModal()
    for (const b of menu.children) b.classList.toggle('chosen', b.dataset.page === key)
    $('toolTitle').textContent = items[key] || '호출 위치 및 후보'
    const host = make('div')
    host.id = 'toolBody'
    $('toolBody').replaceWith(host)
    return host
  }
  async function show(key) {
    const ctx = flow.context()
    if (key === 'updates') return updatePage(pane(key))
    if (!ctx.model && key !== 'settings') return notify('솔루션을 먼저 여세요.')
    const host = pane(key)
    const p = ctx.model?.projects[ctx.project]
    async function precise() {
      const title = $('toolTitle')
      title.textContent = 'Roslyn / clangd …'
      try {
        const count = await flow.semantic(buffers())
        await show(key)
        title.textContent = items[key] + ' · ' + count + ' ' + (/\.cs$/i.test(ctx.file) ? 'Roslyn' : 'clangd')
      } catch (e) {
        title.textContent = e.message
      }
    }
    if (key === 'projects') return projects(ctx, host, launch, save)
    if (key === 'impact') return impact(ctx, host, open, save, precise)
    if (key === 'changes') return gitView(ctx, host, call, open, save)
    if (key === 'diff') {
      const list = make('select', 'wide'),
        panel = make('div')
      for (const [file, t] of tabs)
        list.add(new Option((t.dirty ? '● ' : '') + file, file, false, file === ctx.file))
      const base = make('select', 'wide')
      base.add(new Option('마지막 저장', 'saved'))
      base.add(new Option('현재 디스크', 'disk'))
      async function render() {
        const name = list.value,
          t = tabs.get(name)
        panel.replaceChildren()
        if (!t) return
        try {
          const original =
            base.value === 'saved'
              ? t.data
              : await call('poll', { ...docArgs(), project: t.i, file: name, hash: '' })
          compare(panel, original.text, t.view?.state.doc.toString() ?? t.data.text)
        } catch (e) {
          panel.textContent = e.message
        }
      }
      strip(
        host,
        list,
        base,
        button('사본 저장', () =>
          save('txt', tabs.get(list.value).view?.state.doc.toString() ?? tabs.get(list.value).data.text),
        ),
      )
      host.append(panel)
      list.onchange = base.onchange = render
      await render()
    }
    if (key === 'pins') {
      const name = 'pins:' + ctx.model.path
      const pins = JSON.parse(localStorage.getItem(name) || '[]')
      const update = () => {
        localStorage.setItem(name, JSON.stringify(pins))
        show(key)
      }
      strip(
        host,
        button('현재 그래프 추가', () => {
          if (!ctx.file) return
          pins.unshift({
            label: [ctx.type?.name, selected(ctx)?.name].filter(Boolean).join('.') || ctx.file,
            state: flow.bookmark(),
          })
          update()
        }),
      )
      for (const [i, pin] of pins.entries())
        strip(
          host,
          action('toolRow', pin.label + ' · ' + pin.state.file + ' L' + pin.state.line, () => {
            dlg.close()
            flow.restore(pin.state)
          }),
          button('삭제', () => {
            pins.splice(i, 1)
            update()
          }),
        )
    }
    if (key === 'notes') {
      const rows = notes(ctx)
      strip(
        host,
        button('Markdown', () => save('md', markdown(rows))),
        button('JSON', () => save('json', JSON.stringify(rows, null, 2))),
        button('가져오기', async () => {
          const raw = await call('importNotes')
          if (!raw) return
          const data = parseNotes(raw)
          if (
            (await confirm(
              '위키 가져오기',
              data.length + ' · ' + ctx.model.name + '\n같은 키의 기존 메모를 바꿉니다.',
              '가져오기',
            )) !== 'yes'
          )
            return
          for (const r of data) localStorage.setItem(noteId(ctx, r.id), r.text)
          show(key)
        }),
      )
      const current = noteKey(ctx)
      host.append(make('p', 'lead', '연결 대상 · ' + current.filter(Boolean).join('  /  ')))
      for (const entry of rows) {
        const { id, text } = entry
        const link = button('현재 위치에 연결', async () => {
          const to = noteId(ctx, current),
            from = noteId(ctx, id)
          if (to === from || (await confirm('현재 위치에 연결', text.slice(0, 180), '이동')) !== 'yes') return
          const prev = localStorage.getItem(to)
          localStorage.setItem(to, prev ? prev + '\n\n' + text : text)
          localStorage.removeItem(from)
          show(key)
        })
        const owner = ctx.idx.all.find((c) => c.file === id[1] && c.name === id[2])
        const member = owner?.rows.find((m) => m.name === id[4] && m.args === id[5])
        const row = action('toolRow', id.filter(Boolean).join(' · '), () => open(owner, member))
        row.disabled = !owner || (!!id[4] && !member)
        strip(host, row, link)
        host.append(make('pre', 'noteCopy', text))
      }
    }
    if (key === 'export') {
      const el = ctx.maps.enabled
        ? document.querySelector('.wiresWorld') || $('maps')
        : $('diagram').querySelector('svg')
      titles(host, [ctx.model.name, ctx.type?.name, selected(ctx)?.name].filter(Boolean).join(' / '))
      strip(host, ...['png', 'svg'].map((ext) => button(ext.toUpperCase(), () => graphImage(el, ext, save))))
      host.append(make('p', 'lead', '현재 그래프를 저장합니다. 파일명, 코드와 주석이 포함될 수 있습니다.'))
    }
    if (key === 'ide') {
      titles(host, ctx.file + ' · L' + ctx.cursor)
      host.append(
        make('p', 'lead', '디스크에 저장된 파일을 엽니다. 처음에는 실행 파일을 선택할 수 있습니다.'),
      )
      for (const ide of ['Rider', 'Visual Studio', 'VS Code']) {
        const id = 'ide:' + ide
        strip(
          host,
          action('toolRow', ide, async () => {
            try {
              const path = await call('ide', {
                ...docArgs(),
                ide,
                exe: localStorage.getItem(id),
                line: ctx.cursor,
              })
              if (path) {
                localStorage.setItem(id, path)
                dlg.close()
              }
            } catch (e) {
              $('toolTitle').textContent = e.message
            }
          }),
          button('초기화', () => localStorage.removeItem(id)),
        )
      }
    }
    if (key === 'report') {
      const r = ctx.report
      if (!r) {
        host.textContent = '분석 중…'
        return
      }
      titles(host, ctx.model.name + ' · ' + r.parsed + ' files')
      host.append(
        make(
          'p',
          'muted',
          'Index · ' + (r.reused || 0) + ' cached / ' + (r.parsed - (r.reused || 0)) + ' parsed',
        ),
      )
      strip(host, button('정밀 분석', precise), make('span', 'muted', 'Roslyn / clangd · ' + ctx.file))
      for (const [k, label] of [
        ['failures', '실패'],
        ['warnings', '부분 분석 및 읽기 전용'],
        ['skipped', '제외'],
      ]) {
        titles(host, label + '  ' + r[k].length)
        const pre = make('pre', 'noteCopy', r[k].join('\n'))
        if (r[k].length) host.append(pre)
      }
    }
    if (key === 'settings') {
      titles(host, 'Language / 언어')
      strip(
        host,
        ...['한국어', 'English'].map((label, i) =>
          button(label, () => {
            localStorage.setItem('language', i ? 'en' : 'ko')
            window.dispatchEvent(new Event('language'))
            show(key)
          }),
        ),
      )
      strip(
        host,
        button(
          document.documentElement.lang === 'en' ? 'AI accounts and permissions' : 'AI 계정 및 권한',
          () => {
            dlg.close()
            $('accountOpen').click()
          },
        ),
      )
      if (!p) return
      titles(host, 'AI · ' + p.name)
      const config = preference(ctx)
      const model = make('input')
      model.placeholder = 'Ollama model'
      model.value = (config.provider === 'ollama' && config.model) || 'qwen2.5-coder:7b'
      const select = make('select', 'wide')
      for (const [k, v] of [
        ['off', 'AI 끄기'],
        ...(!p.engine
          ? [
              ['chatgpt', 'ChatGPT'],
              ['apiKey', 'OpenAI API'],
            ]
          : []),
        ['codex', 'Codex CLI'],
        ['ollama', 'Ollama · 127.0.0.1'],
      ])
        select.add(new Option(v, k, false, k === config.provider))
      model.hidden = select.value !== 'ollama'
      strip(host, select, model)
      async function change() {
        if (isCloud(select.value)) {
          dlg.close()
          $('accountOpen').click()
          return
        }
        if (isCloud(preference(ctx).provider) && !p.engine) {
          try {
            await call('account', { op: 'unbind', ...scopeOf(ctx) })
          } catch (e) {
            select.value = config.provider
            notify(e.message)
            return
          }
        }
        model.hidden = select.value !== 'ollama'
        localStorage.setItem(
          keyOf(ctx),
          JSON.stringify({ provider: select.value, model: model.value.trim() }),
        )
        $('closeAsk').click()
        if (select.value !== 'codex') await unshare()
      }
      select.onchange = model.onchange = change
      const status = make('p', 'lead', '')
      strip(
        host,
        button('Codex 로그인 확인', async () => {
          status.textContent = '…'
          const info = await call('aiStatus')
          status.textContent = !info.installed
            ? 'Codex CLI 설치 필요'
            : info.login
              ? 'Codex · 로그인됨'
              : 'Codex CLI · codex login'
        }),
        status,
      )
      host.append(make('p', 'lead', '전송 전 매번 확인합니다. Ollama는 로컬 전용 모델을 사용하세요.'))
      titles(host, 'SlnCanvas ' + (await call('version')))
      host.append(make('p', 'lead', 'Windows x64 · WebView2'))
    }
  }
  for (const [k, title] of Object.entries(items)) {
    const b = action('', title, () => show(k))
    b.dataset.page = k
    menu.append(b)
  }
  $('tools').onclick = () => show(flow.context().model ? 'projects' : 'settings')
  $('diagnostics').onclick = () => show('report')
  $('dismiss').onclick = () => dlg.close()
  window.addEventListener('inspectCalls', ({ detail }) => {
    const host = pane('calls')
    for (const { site, target, options } of detail) {
      host.append(
        action(
          'toolRow',
          (site.receiver ? site.receiver + '.' : '') + site.name + ' · ' + site.file + ' L' + site.line,
          () => open(null, null, site),
        ),
      )
      for (const { c, m } of target ? [target] : options)
        host.append(
          action(
            'toolRow subRow',
            '↳ ' + c.name + '.' + m.name + m.args + ' · ' + c.file + ' L' + m.line,
            () => {
              dlg.close()
              return flow.visit(c, m, site)
            },
          ),
        )
    }
  })
}
