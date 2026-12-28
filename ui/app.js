import { studio, preference } from './studio'
import { localize } from './language'
import './studio.css'
import './style.css'
import { updateVocabulary } from './rider'
import { icon, projectStyle, setIcon } from './icons'
import { graph } from './graph'
import { fileIcon, createEditor, syntax, vocabulary } from './editor'
import { setupDisplay, revealLine, restoreDisplay } from './appearance'
import './themes.css'
import './navigation.css'
import { explorer } from './explore'
import './explore.css'
import './workspace.css'
import { setupAccounts } from './accounts'
import { syntaxTree } from '@codemirror/language'

const $ = (id) => document.getElementById(id)
const el = (tag, cls = '', content = '') => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = content
  return e
}
for (const item of document.querySelectorAll('[data-i]')) item.append(icon(item.dataset.i))
let seq = 0,
  timer
const pending = new Map()
function call(cmd, args = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    if (cmd === 'read' && args.solution === model?.path && tabs.get(args.file)?.dirty) {
      const t = tabs.get(args.file)
      pending.delete(id)
      return resolve({ ...t.data, text: t.view.state.doc.toString() })
    }
    window.ipc.postMessage(JSON.stringify({ id, cmd, args }))
  })
}
window.receive = ({ id, result, error }) => {
  const task = pending.get(id)
  if (!task) return
  pending.delete(id)
  if (error) task.reject(new Error(error))
  else task.resolve(result)
}
function notify(text) {
  clearTimeout(timer)
  $('toast').textContent = text
  $('toast').hidden = false
  timer = setTimeout(() => ($('toast').hidden = true), 4800)
}
$('toast').onclick = () => ($('toast').hidden = true)
window.onunhandledrejection = (e) => notify(e.reason?.message || String(e.reason))
window.onerror = (message) => notify(message)
async function copy(text) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const t = el('textarea')
    t.value = text
    document.body.append(t)
    t.select()
    const ok = document.execCommand('copy')
    t.remove()
    if (!ok) return notify('클립보드를 사용할 수 없습니다.')
  }
  notify('클립보드에 복사했습니다.')
}
function confirm(title, info, yes, discard = false) {
  const dlg = $('confirm')
  if (dlg.open) return Promise.resolve('no')
  $('dlgTitle').textContent = title
  $('dlgInfo').textContent = info
  $('accept').textContent = yes
  $('discard').hidden = !discard
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue)
    $('accept').onclick = () => dlg.close('yes')
    $('discard').onclick = () => dlg.close('discard')
    $('stay').onclick = () => dlg.close('no')
    dlg.returnValue = 'no'
    dlg.showModal()
    $('stay').focus()
  })
}

let model,
  index = 0,
  file = '',
  view,
  documentData,
  dirty = false,
  saving = false,
  switching = false
let opened = new Set(),
  folders = new Set(),
  displayLimit = 160
let historyList = []
try {
  historyList = JSON.parse(localStorage.getItem('recent') || '[]')
} catch {}
setupDisplay(call, () => view)
const tabs = new Map()
const flow = graph({
  call,
  notify,
  openLine,
  resolvePoint: (...args) => explore.resolve(...args),
  openProject: async (i, path) => {
    await navigate(i, path)
    if (index !== i || (path && file !== path)) return false
    if (document.body.classList.contains('bigGraph')) full('bigGraph')
    if (view) revealLine(view, 1)
    return true
  },
  onSymbols: (idx, path, roles) => {
    if (view && path === file) {
      updateVocabulary(view, idx, path, roles)
      vocabulary(view, idx, path)
    }
  },
  readSelection: () => {
    if (!view) return null
    const { doc, selection } = view.state
    const { from, to } = selection.main
    return from < to ? { text: doc.sliceString(from, to), line: doc.lineAt(from).number } : null
  },
  readEditor: () => view?.state.doc.toString() || '',
})
let published = null,
  lastMessage = '',
  refreshing = false
const buffers = () =>
  Object.fromEntries([...tabs].filter(([, t]) => t.dirty).map(([f, t]) => [f, t.view.state.doc.toString()]))
// Keep the extension visible when a header and implementation share a long name.
function fileLabel(name, target = el('span', 'name')) {
  const dot = name.lastIndexOf('.')
  target.classList.add('fileLabel')
  target.replaceChildren()
  if (dot > 0 && name.length - dot <= 10)
    target.append(el('span', 'fileStem', name.slice(0, dot)), el('span', 'fileSuffix', name.slice(dot)))
  else target.textContent = name
  return target
}
function drawTabs() {
  const box = $('buffers')
  const current = $('tab')
  box.after(current)
  box.hidden = tabs.size < 2
  box.replaceChildren()
  if (box.hidden) return
  for (const [name, t] of tabs) {
    const row = el('div', name === file ? 'current' : '')
    const item = el('button')
    if (name === file) {
      if (t.conflict) item.append('⚠')
      item.append(current)
      item.setAttribute('aria-current', 'page')
    } else {
      const kind = el('span', 'fileIcon')
      fileIcon(kind, name)
      item.append(kind, fileLabel((t.conflict ? '⚠ ' : t.dirty ? '● ' : '') + name.split('/').at(-1)))
    }
    item.title = name
    item.onclick = () => navigate(t.i, name)
    const close = el('button', '', '×')
    close.title = '탭 닫기'
    close.setAttribute('aria-label', close.title + ' · ' + name.split('/').at(-1))
    close.onclick = async () => {
      if (switching || saving) return
      const wasDirty = t.dirty
      if (t.dirty && !(await leave([name]))) return
      if (t.dirty) t.dirty = false
      const other = [...tabs.keys()].find((f) => f !== name)
      if (file === name && other) await navigate(tabs.get(other).i, other)
      if (file === name) {
        t.dirty = wasDirty
        return
      }
      tabs.delete(name)
      t.view?.destroy()
      drawTabs()
      if (wasDirty) {
        try {
          const doc = await call('read', { solution: model.path, project: t.i, file: name })
          await flow.pairChanged(name, doc.text)
        } catch {
          model.stamp = ''
        }
      }
    }
    row.append(item, close)
    box.append(row)
  }
  box.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function dropTabs() {
  for (const t of tabs.values()) t.view?.destroy()
  tabs.clear()
  view = null
  dirty = false
  drawTabs()
}
let applying = false
async function applyUpdate(version) {
  if (switching || saving || applying) return
  switching = applying = true
  const lock = $('updating')
  lock.oncancel = (event) => event.preventDefault()
  lock.showModal()
  try {
    if (!(await leave())) return
    await call('applyUpdate', { version })
    window.ipc.postMessage(JSON.stringify({ id: 0, cmd: 'quit' }))
  } finally {
    lock.close()
    applying = switching = false
  }
}
studio({ flow, call, notify, buffers, tabs, confirm, docArgs, unshare, applyUpdate })
setupAccounts({ flow, call, unshare, notify })
const explore = explorer({
  flow,
  call,
  notify,
  buffers,
  codePoint,
  editor: () => view,
  applyEdits,
  reload: () => load(model.path, true),
  showGraph: () => {
    if (document.body.classList.contains('bigCode')) full('bigCode')
  },
})
localize()

async function applyEdits(edits, oldName, newName, hashes, snapshot) {
  if (switching || saving || edits.length > 6000) throw Error('변경 범위를 줄여 주세요.')
  switching = true
  $('code').inert = true
  const pending = new Map()
  try {
    for (const e of edits) {
      if (!pending.has(e.file)) {
        const i = model.projects.findIndex((p) => !p.engine && p.files.includes(e.file))
        if (i < 0) throw Error('프로젝트 소스만 수정할 수 있습니다.')
        const disk = await call('poll', { solution: model.path, project: i, file: e.file, hash: '' })
        const existing = tabs.get(e.file)
        const data = existing?.data || disk
        const current = existing?.view?.state.doc.toString() ?? disk.text
        if (
          !data ||
          disk.hash !== hashes[e.file] ||
          data.hash !== disk.hash ||
          data.eol === '혼합' ||
          existing?.conflict ||
          current !== (snapshot[e.file] ?? disk.text)
        )
          throw Error('코드가 변경되었습니다. 다시 분석해 주세요.')
        pending.set(e.file, { existing, i, data, lines: current.split('\n'), changes: [] })
      }
      const { lines, changes } = pending.get(e.file)
      const row = lines[e.line - 1]
      if (row == null || row.slice(e.start, e.end) !== oldName)
        throw Error('코드가 변경되었습니다. 다시 분석해 주세요.')
      changes.push(e)
    }
    for (const info of pending.values()) {
      info.changes.sort((a, b) => a.line - b.line || a.start - b.start)
      if (info.changes.some((e, i, a) => i && a[i - 1].line === e.line && a[i - 1].end > e.start))
        throw Error('겹치는 변경 위치')
    }
    for (const [path, { existing, i, data, changes }] of pending) {
      const t = existing || { data, i }
      if (!t.view)
        t.view = createEditor(path, data.text, updateText, false, document.createDocumentFragment())
      tabs.set(path, t)
      const doc = t.view.state.doc
      t.view.dispatch({
        changes: changes.map((e) => ({
          from: doc.line(e.line).from + e.start,
          to: doc.line(e.line).from + e.end,
          insert: newName,
        })),
      })
      t.dirty = t.view.state.doc.toString() !== t.data.text
    }
    drawTabs()
    restoreDisplay(view, syntax(file)[0])
    for (const path of pending.keys())
      if (path !== file) await flow.pairChanged(path, tabs.get(path).view.state.doc.toString())
    await flow.ready()
  } finally {
    switching = false
    $('code').inert = false
  }
}

async function openLine(path, line, name, column, selectToken) {
  if (!model) return false
  if (path.startsWith('UE:/') && !(await flow.ensureEngine(path))) return false
  const i = model.projects[index]?.files.includes(path)
    ? index
    : model.projects.findIndex((p) => p.files.includes(path))
  if (i < 0) return false
  if (file !== path) await navigate(i, path)
  if (file !== path || !view) return false
  if (document.body.classList.contains('bigGraph')) full('bigGraph')
  revealLine(view, line, name, column, selectToken)
  return true
}
async function unshare() {
  if (published) {
    published = null
    $('unshare').hidden = true
    await call('unshare')
  }
}
async function desktop() {
  if (file?.startsWith('UE:/')) return notify('엔진 소스는 로컬 읽기 전용입니다.')
  if (!view) return notify('코드 파일을 먼저 여세요.')
  if (!['codex', 'chatgpt', 'apiKey'].includes(preference(flow.context()).provider))
    return notify('이 프로젝트에서 Codex 공유가 꺼져 있습니다.')
  const { doc, selection } = view.state
  const line = doc.lineAt(selection.main.from).number,
    end = doc.lineAt(selection.main.to).number
  const data = {
    solution: model.path,
    project: model.projects[index].name,
    file,
    line,
    end,
    unsaved: dirty,
    ...flow.snapshot(),
  }
  const symbol = [data.className, data.symbol?.name].filter(Boolean).join('::')
  const location = model.path.slice(0, model.path.lastIndexOf('\\') + 1) + file.replaceAll('/', '\\')
  const context = [
    'SlnCanvas · ' + model.name,
    location + ':' + line + (end !== line ? '-' + end : ''),
    symbol,
    dirty ? '저장 전 편집 내용은 디스크에 반영되지 않음' : '',
    '필요하면 slncanvas의 get_selection으로 위치를 확인해 주세요.',
  ]
    .filter(Boolean)
    .join('\n')
  await copy(context)
  const session = await call('desktop', data)
  published = { session, data }
  $('unshare').hidden = false
  notify('파일 위치와 심볼을 복사했습니다. Codex Desktop 대화에 Ctrl+V로 붙여넣을 수 있습니다.')
}
$('desktop').onclick = desktop
$('unshare').onclick = async () => {
  await unshare()
  notify('공유한 위치를 지웠습니다.')
}
async function sync() {
  if (
    refreshing ||
    saving ||
    switching ||
    !model ||
    flow.context().loading ||
    document.querySelector('dialog[open]')
  )
    return
  refreshing = true
  try {
    const before = model
    if (published) {
      const { session, data } = published
      const msg = await call('inbox', { session, last: lastMessage })
      if (msg && published?.session === msg.session) {
        lastMessage = msg.stamp
        if (!dirty && data.project === model.projects[index].name && data.solution === model.path) {
          await flow.reveal(data.members[msg.index])
        } else notify('저장하지 않은 내용이 있거나 프로젝트가 바뀌어 자동 이동하지 않았습니다.')
      }
    }
    const next = await call('scan', { solution: model.path, stamp: model.stamp })
    if (!next || switching || saving || model !== before) return
    if (next.engine) next.projects.push(before.projects.at(-1))
    switching = true
    try {
      let activeChanged = false
      const oldProject = model.projects[index]?.path
      index = Math.max(
        0,
        next.projects.findIndex((p) => p.path === oldProject),
      )
      for (const [name, t] of tabs) {
        const i = next.projects.findIndex((p) => p.files.includes(name))
        t.i = i < 0 ? index : i
        let disk
        try {
          if (i < 0) throw Error('Removed')
          disk = await call('poll', { solution: next.path, project: i, file: name, hash: t.data.hash })
        } catch {
          if (t.dirty || file === name) {
            t.conflict = true
            continue
          }
          tabs.delete(name)
          t.view?.destroy()
          continue
        }
        if (!disk) {
          t.conflict = false
          continue
        }
        if (t.dirty) {
          t.conflict = true
          continue
        }
        if (file === name) {
          const pos = view.state.selection.main.head
          t.data = documentData = disk
          view.destroy()
          t.view = view = createEditor(file, disk.text, updateText, disk.eol === '혼합')
          view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) }, scrollIntoView: true })
          $('encoding').textContent = disk.encoding
          $('eol').textContent = disk.eol
          activeChanged = true
        } else {
          t.view?.destroy()
          t.view = null
          t.data = disk
          t.conflict = false
        }
      }
      model = next
      if (tabs.has(file)) index = tabs.get(file).i
      $('diskChange').hidden = !tabs.get(file)?.conflict
      $('projectCount').textContent = '프로젝트 ' + model.projects.filter((p) => !p.engine).length
      $('edgeCount').textContent = '참조 ' + model.edges.length
      tree()
      titleInfo()
      drawTabs()
      await flow.rescan(model, index, buffers)
      if (activeChanged) {
        updateText(false)
        notify('외부에서 저장한 변경을 반영했습니다.')
      }
      if (!file && model.projects[index].files.length) await activate(index, null)
    } finally {
      switching = false
    }
  } catch (e) {
    if (view) $('status').textContent = '외부 변경 확인 실패'
  } finally {
    refreshing = false
  }
}
window.addEventListener('focus', sync)
setInterval(sync, 2200)
$('reloadDisk').onclick = () => load(model.path, true)
function updateText(changed = true) {
  if (!view) return
  const { state } = view
  if (changed) dirty = state.doc.toString() !== documentData.text
  const t = tabs.get(file)
  if (t) {
    const mark = t.dirty !== dirty
    t.dirty = dirty
    t.data = documentData
    if (mark) drawTabs()
  }
  $('dirty').hidden = !dirty
  $('save').disabled = !dirty || saving
  $('status').textContent = saving
    ? '저장 중'
    : dirty
      ? '저장되지 않은 변경 사항'
      : file.startsWith('UE:/')
        ? 'UE · 읽기 전용'
        : documentData.eol === '혼합'
          ? '혼합 줄바꿈 · 읽기 전용'
          : '저장됨'
  const cur = state.selection.main
  const line = state.doc.lineAt(cur.head)
  $('pos').textContent = '줄 ' + line.number + ', 열 ' + (cur.head - line.from + 1)
  if (changed) {
    flow.changed()
    explore.changed()
  }
  const column =
    !cur.empty && cur.from >= line.from && cur.to <= line.to
      ? new TextEncoder().encode(state.sliceDoc(line.from, cur.from)).length
      : undefined
  flow.onCursor(line.number, undefined, column)
}
function docArgs() {
  return { solution: model.path, project: index, file }
}
async function save() {
  if (saving) return false
  if (!dirty || !view) return true
  if ($('code').inert) return false
  saving = true
  updateText(false)
  try {
    documentData = await call('save', {
      ...docArgs(),
      text: view.state.doc.toString(),
      hash: documentData.hash,
    })
    notify(
      file.split('/').at(-1) + ' 저장 완료' + (file.endsWith('proj') ? ' · Ctrl+R로 그래프 새로 고침' : ''),
    )
    return documentData.text === view.state.doc.toString()
  } catch (e) {
    notify(e.message)
    return false
  } finally {
    saving = false
    updateText()
  }
}
async function leave(names = [...tabs.keys()]) {
  if (saving) return false
  const pending = names.filter((name) => tabs.get(name)?.dirty)
  if (!pending.length) return true
  const choice = await confirm(
    '변경한 코드를 저장할까요?',
    pending.join('\n') + '\n저장하지 않으면 편집한 내용이 사라집니다.',
    '저장',
    true,
  )
  if (choice !== 'yes') return choice === 'discard'
  for (const name of pending) {
    if (name === file) {
      if (!(await save())) return false
      continue
    }
    const t = tabs.get(name)
    try {
      t.data = await call('save', {
        solution: model.path,
        project: t.i,
        file: name,
        text: t.view.state.doc.toString(),
        hash: t.data.hash,
      })
      t.dirty = false
    } catch (e) {
      notify(name + ' · ' + e.message)
      return false
    }
  }
  drawTabs()
  return true
}
window.closeApp = async () => {
  if (applying || !(await leave())) return
  window.ipc.postMessage(JSON.stringify({ id: 0, cmd: 'quit' }))
}

function arrow(open) {
  const a = el('span', 'arrow')
  a.append(icon(open ? 'down' : 'right', 14))
  return a
}
function tree(scroll = false) {
  if (!model) return
  const host = $('tree'),
    frag = document.createDocumentFragment()
  const query = $('filter').value.trim().toLowerCase()
  $('clear').hidden = !query
  $('searchBox').querySelector('kbd').hidden = !!query
  const fileRow = (i, f, parent, level = 0) => {
    const row = el('button', 'file' + (i === index && file === f ? ' active' : ''))
    row.style.paddingLeft = 10 + level * 14 + 'px'
    const badge = el('span')
    fileIcon(badge, f)
    row.append(badge, fileLabel(f.split('/').at(-1)))
    row.title = f
    row.onclick = () => navigate(i, f)
    parent.append(row)
  }
  for (const [i, p] of model.projects.entries()) {
    const matches = !query || p.name.toLowerCase().includes(query)
    const files = matches ? p.files : p.files.filter((f) => f.toLowerCase().includes(query))
    if (!matches && !files.length) continue
    const expanded = opened.has(i) || !!query
    const row = el('button', 'project' + (i === index ? ' active' : ''))
    const [kind, color] = projectStyle(p),
      a = arrow(expanded)
    row.append(
      a,
      icon(kind, 16, color),
      el('span', 'name', p.name),
      el('span', 'count', String(p.files.filter((f) => !f.endsWith('proj')).length)),
    )
    row.title = p.path + (p.warning ? '\n' + p.warning : '')
    row.setAttribute('aria-expanded', expanded)
    row.onclick = (e) => {
      if (p.engine && (!p.files.length || !a.contains(e.target))) return explore.run('engine')
      if (i === index || a.contains(e.target)) {
        if (expanded) opened.delete(i)
        else opened.add(i)
        tree()
      } else navigate(i)
    }
    frag.append(row)
    if (!expanded) continue
    const list = el('div', 'files')
    if (p.warning) list.append(el('div', 'issue', p.warning))
    if (query) {
      for (const f of files.slice(0, displayLimit)) fileRow(i, f, list)
      if (files.length > displayLimit) {
        const more = el('button', 'more', '결과 더 보기')
        more.onclick = () => {
          displayLimit += 160
          tree()
        }
        list.append(more)
      }
    } else {
      const base = p.path.slice(0, p.path.lastIndexOf('/') + 1)
      function branch(group, dir, level) {
        const dirs = new Map(),
          leaves = []
        for (const f of group) {
          let path = f.startsWith(base) ? f.slice(base.length) : f
          path = path.slice(dir.length)
          if (!path.includes('/')) leaves.push(f)
          else {
            const key = path.split('/')[0] + '/'
            if (!dirs.has(key)) dirs.set(key, [])
            dirs.get(key).push(f)
          }
        }
        for (const [name, children] of dirs) {
          const key = i + '|' + dir + name
          const btn = el('button', 'folder')
          btn.style.paddingLeft = 3 + level * 14 + 'px'
          const open = folders.has(key)
          btn.append(arrow(open), icon(open ? 'open' : 'folder', 15), el('span', 'name', name.slice(0, -1)))
          btn.title = dir + name
          btn.onclick = () => {
            if (open) folders.delete(key)
            else folders.add(key)
            tree()
          }
          list.append(btn)
          if (open) branch(children, dir + name, level + 1)
        }
        for (const f of leaves) fileRow(i, f, list, level)
      }
      branch(files, '', 0)
    }
    frag.append(list)
  }
  if (!frag.childNodes.length) frag.append(el('div', 'empty', '검색 결과가 없습니다.'))
  host.replaceChildren(frag)
  if (scroll)
    (host.querySelector('.file.active') || host.querySelector('.project.active'))?.scrollIntoView({
      block: 'nearest',
    })
}
function titleInfo() {
  const project = model.projects[index],
    name = file.split('/').at(-1)
  $('projectName').textContent = project.name
  fileLabel(name || '파일 선택', $('file'))
  $('tab').title = file
  $('langIcon').hidden = !file
  if (file) fileIcon($('langIcon'), file)
  const crumb = $('crumb')
  crumb.replaceChildren(el('span', '', project.name))
  crumb.title = file
  const dir = project.path.slice(0, project.path.lastIndexOf('/') + 1)
  const parts = file.startsWith(dir) ? file.slice(dir.length).split('/') : file.split('/')
  if (parts.length > 4) parts.splice(0, parts.length - 3, '…')
  if (file) for (const v of parts.slice(0, -1)) crumb.append(icon('right', 12), el('span', '', v))
  if (file) crumb.append(icon('right', 12))
}
async function activate(i, f, initial = false) {
  const discarded = dirty && view ? { text: view.state.doc.toString() } : null
  const project = model.projects[i]
  const moduleEntry = 'Source/' + project.name + '/' + project.name + '.cpp'
  let target = '',
    data,
    cached,
    error
  const candidates =
    f && !initial
      ? [f]
      : new Set([f, project.files.includes(moduleEntry) ? moduleEntry : null, ...project.files])
  for (const name of candidates) {
    if (!name) continue
    try {
      cached = tabs.get(name)
      data = cached?.data || (await call('read', { solution: model.path, project: i, file: name }))
      target = name
      break
    } catch (e) {
      error = e
    }
  }
  if (!data && error && f && !initial) throw error
  $('diskChange').hidden = !cached?.conflict
  index = i
  file = data ? target : ''
  const base = project.path.slice(0, project.path.lastIndexOf('/') + 1)
  const rel = file.startsWith(base) ? file.slice(base.length) : file
  let dir = ''
  for (const part of rel.split('/').slice(0, -1)) {
    dir += part + '/'
    folders.add(i + '|' + dir)
  }
  opened.add(i)
  view = null
  $('editor').replaceChildren()
  dirty = false
  $('dirty').hidden = true
  $('save').disabled = true
  documentData = data
  if (data) {
    if (cached) {
      if (!cached.view) cached.view = createEditor(file, data.text, updateText, data.eol === '혼합')
      view = cached.view
      $('editor').append(view.dom)
      restoreDisplay(view, syntax(file)[0])
      dirty = cached.dirty
      cached.i = i
    } else {
      view = createEditor(file, data.text, updateText, data.eol === '혼합')
      tabs.set(file, { view, data, i, dirty: false })
    }
    $('encoding').textContent = data.encoding
    $('eol').textContent = data.eol
    $('language').textContent = syntax(file)[0]
    updateText(false)
  } else {
    $('editor').append(el('span', 'empty', project.warning || '편집할 수 있는 소스가 없습니다.'))
    for (const id of ['pos', 'encoding', 'eol', 'language']) $(id).textContent = ''
    $('status').textContent = '파일 없음'
  }
  tree(true)
  drawTabs()
  if (initial) flow.refresh()
  try {
    await flow.load(model, i, file, view?.state.doc.toString() || '', discarded)
    if (view) updateText(false)
  } finally {
    // Report the new location only when the editor and symbol index agree.
    titleInfo()
  }
  if (file && !project.engine)
    localStorage.setItem('active:' + model.path, JSON.stringify({ project: project.path, file }))
}
async function navigate(i, f) {
  if (switching || saving || !model) return
  if (i === index && (!f || file === f)) {
    opened.add(i)
    tree(true)
    return
  }
  switching = true
  try {
    $('code').inert = true
    if (!f && $('filter').value) {
      $('filter').value = ''
    }
    await activate(i, f)
    if (f && document.body.classList.contains('bigGraph')) full('bigGraph')
  } catch (e) {
    notify(e.message)
  } finally {
    $('code').inert = false
    switching = false
  }
}
async function load(path, refresh = false) {
  if (switching) return
  switching = true
  try {
    if (!(await leave())) return
    const prev = model?.projects[index]?.path
    $('code').inert = true
    $('status').textContent = '솔루션 읽는 중…'
    $('refresh').disabled = true
    model = await call('open', { path })
    explore.reset()
    dropTabs()
    await unshare()
    historyList = [model.path, ...historyList.filter((p) => p !== model.path)].slice(0, 7)
    localStorage.setItem('recent', JSON.stringify(historyList))
    $('sln').textContent = model.name
    $('recent').title = model.path
    $('projectCount').textContent = '프로젝트 ' + model.projects.length
    $('edgeCount').textContent = '참조 ' + model.edges.length
    $('filter').value = ''
    if (model.engine)
      model.projects.push({
        name: 'Unreal Engine · ' + model.engine.label,
        path: 'UE:/',
        lang: 'C++',
        engine: true,
        files: [],
        skipped: [],
      })
    const recent = JSON.parse(localStorage.getItem('active:' + model.path) || 'null')
    let i = refresh
      ? model.projects.findIndex((p) => p.path === prev && !p.engine)
      : model.example
        ? model.projects.findIndex((p) => p.name === 'Orbit.Core')
        : -1
    if (!refresh && recent)
      i = model.projects.findIndex((p) => p.path === recent.project && p.files.includes(recent.file))
    if (i < 0) {
      const stem = model.name.replace(/\.slnx?$/i, '').toLowerCase()
      i = model.projects.findIndex((p) => p.name.toLowerCase() === stem && p.files.length > 1)
    }
    if (i < 0)
      i = Math.max(
        0,
        model.projects.findIndex((p) => p.files.length > 1),
      )
    opened = new Set([i])
    folders = new Set()
    const project = model.projects[i]
    const wanted = refresh ? file : recent?.file
    const mainHeader = project.files.find(
      (f) => f.startsWith('Source/' + project.name + '/Core/') && f.endsWith('Subsystem.h'),
    )
    const selected = project.files.includes(wanted) ? wanted : mainHeader
    await activate(i, selected, true)
  } catch (e) {
    $('status').textContent = model ? (dirty ? '저장되지 않은 변경 사항' : '저장됨') : '솔루션 열기 실패'
    notify(e.message)
  } finally {
    $('code').inert = false
    switching = false
    $('refresh').disabled = false
  }
}
$('recent').onclick = () => {
  const host = $('recentList')
  host.replaceChildren()
  for (const p of historyList) {
    const btn = el('button')
    btn.append(
      icon('solution', 16, 'var(--secondary)'),
      el('b', '', p.split(/[\\/]/).at(-1)),
      el('span', '', p.slice(0, p.lastIndexOf('\\'))),
    )
    btn.title = p
    btn.onclick = () => {
      host.hidden = true
      load(p)
    }
    host.append(btn)
  }
  const sample = el('button', '', 'Orbit 예제 솔루션 열기')
  sample.onclick = () => {
    host.hidden = true
    load(null)
  }
  host.append(sample)
  host.hidden = !host.hidden
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#recent,#recentList')) $('recentList').hidden = true
})
$('open').onclick = async () => {
  const path = await call('pick')
  if (path) load(path)
}
window.onSolutionDrop = (path) => load(path)
$('refresh').onclick = () => {
  if (model) load(model.path, true)
}
$('save').onclick = save
$('copySource').onclick = () => copy($('mmd').textContent)
$('copyCode').onclick = () => copy(view?.state.doc.toString())
$('export').onclick = async () => {
  if (model && (await call('export', { name: model.name, source: $('mmd').textContent })))
    notify('Mermaid 파일을 저장했습니다.')
}
$('filter').oninput = () => {
  displayLimit = 160
  tree()
}
$('clear').onclick = () => {
  $('filter').value = ''
  tree(true)
}
$('collapse').onclick = () => {
  opened.clear()
  folders.clear()
  $('clear').click()
}
function readingMode(on) {
  const body = document.body
  if (on) {
    if (body.classList.contains('bigGraph')) full('bigGraph')
    if (body.classList.contains('bigCode')) full('bigCode')
    if (!$('wikiPage').hidden) $('wikiToggle').click()
  }
  body.classList.toggle('reading', on)
  $('reading').setAttribute('aria-pressed', String(on))
  $('reading').lastChild.textContent = on ? '집중 해제' : '집중 보기'
  $('reading').title = on ? '집중 해제 (F11)' : '집중 보기 (F11)'
  $('buffers').querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
$('reading').onclick = () => readingMode(!document.body.classList.contains('reading'))
function toggleTree() {
  if (document.body.classList.contains('reading')) {
    readingMode(false)
    if (!document.body.classList.contains('noTree')) {
      tree(true)
      return
    }
  }
  const closed = document.body.classList.toggle('noTree')
  $('showTree').hidden = !closed
}
$('showTree').onclick = $('closeTree').onclick = toggleTree
function full(panel) {
  const b = document.body.classList
  const enlarged = !b.contains(panel)
  b.remove('bigGraph', 'bigCode')
  if (enlarged) b.add(panel)
  for (const [id, cls] of [
    ['expandGraph', 'bigGraph'],
    ['expandCode', 'bigCode'],
  ]) {
    const on = b.contains(cls)
    setIcon($(id), on ? 'shrink' : 'expand')
    $(id).title = on ? '분할 보기' : cls === 'bigCode' ? '편집기 크게 보기' : '그래프 크게 보기'
  }
}
$('expandGraph').onclick = () => full('bigGraph')
$('expandCode').onclick = () => full('bigCode')
$('codexSearch').addEventListener(
  'click',
  () => {
    if (document.body.classList.contains('bigCode')) full('bigCode')
  },
  true,
)
$('buffers').addEventListener(
  'wheel',
  (e) => {
    const box = e.currentTarget
    if (!e.deltaX && box.scrollWidth > box.clientWidth && !e.ctrlKey) {
      e.preventDefault()
      box.scrollLeft += e.deltaY
    }
  },
  { passive: false },
)
const split = $('split')
split.onpointerdown = (e) => {
  split.setPointerCapture(e.pointerId)
  document.body.classList.add('resizing')
}
split.onpointermove = (e) => {
  if (!split.hasPointerCapture(e.pointerId)) return
  const start = $('code').getBoundingClientRect().left
  const left = Math.max(310, Math.min(e.clientX - start, innerWidth - start - 315))
  document.body.style.setProperty(splitWidth(), (left * 100) / innerWidth + '%')
}
split.onlostpointercapture = () => document.body.classList.remove('resizing')
function splitWidth() {
  return document.body.classList.contains('reading') ? '--readingWidth' : '--codeW'
}
split.ondblclick = () => document.body.style.removeProperty(splitWidth())

function codePoint(offset) {
  if (!view) return
  const { state } = view
  const sel = state.selection.main
  const word = offset != null ? state.wordAt(offset) : sel.empty ? state.wordAt(sel.head) : sel
  if (!word || word.to - word.from > 256) return
  const name = state.sliceDoc(word.from, word.to)
  if (!/^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u.test(name)) return
  const row = state.doc.lineAt(word.from)
  const prefix = state.sliceDoc(row.from, word.from)
  const column = new TextEncoder().encode(prefix).length
  const literal = /comment|string/i.test(syntaxTree(state).resolveInner(word.from, 1).name)
  return { file, name, line: row.number, column, prefix, literal }
}
function goToFunction(offset) {
  if (!view || switching || saving) return
  const point = codePoint(offset)
  if (!point) return notify('함수 이름에 커서를 놓으세요.')
  flow.goToFunction(point).catch((e) => notify(e.message))
}
$('editor').addEventListener(
  'mousedown',
  (e) => {
    if (!e.ctrlKey || e.button !== 0 || !view || !e.target.closest('.cm-content')) return
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
    if (pos == null) return
    e.preventDefault()
    e.stopPropagation()
    goToFunction(pos)
  },
  true,
)
window.addEventListener(
  'keydown',
  (e) => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'F11' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) $('reading').click()
      return
    }
    if (!switching && !saving && explore.key(e)) return
    if (
      e.key === 'F12' &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      view &&
      !e.target.closest?.('input, select, textarea, [contenteditable="true"]:not(.cm-content)')
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) goToFunction()
      return
    }
    if (e.key === 'Escape') {
      $('recentList').hidden = true
      if (document.activeElement === $('filter')) $('clear').click()
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      if (document.body.classList.contains('bigCode')) full('bigCode')
      $('codexSearch').click()
      return
    }
    if (e.target.closest?.('#wikiPage,#askBox') && e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      return
    }
    if (!e.ctrlKey || e.altKey || e.shiftKey) return
    const action = {
      s: save,
      o: () => $('open').click(),
      r: () => $('refresh').click(),
      b: toggleTree,
      p: () => {
        if (document.body.matches('.noTree,.reading')) toggleTree()
        $('filter').focus()
        $('filter').select()
      },
      l: desktop,
      k: () => flow.focus(),
      j: () => $('tools').click(),
    }[e.key.toLowerCase()]
    if (action) {
      e.preventDefault()
      e.stopPropagation()
      action()
    }
  },
  true,
)
async function start() {
  const path = (await call('startup')) || historyList[0] || null
  await load(path)
  if (!model && path) {
    const p = el('p', 'empty', $('toast').textContent + ' · .sln / .slnx')
    $('editor').replaceChildren(p)
  }
}
start()
