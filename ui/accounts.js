import { $, make, action } from './insight'
import { keyOf, preference, scopeOf, isCloud, providerName } from './privacy'
import './accounts.css'

const t = (ko, en) => (document.documentElement.lang === 'en' ? en : ko)
function button(id, title, fn, style = 'outline') {
  const b = action(style, title, fn)
  b.id = id
  return b
}
function row(...items) {
  const r = make('div', 'row')
  r.append(...items)
  return r
}
const note = (ko, en) => make('p', '', t(ko, en))
const name = (a) => a.name + ' · ' + a.id.slice(-6)

export function setupAccounts({ flow, call, unshare, notify }) {
  const dlg = $('accountsBox'),
    host = $('accountsContent'),
    status = $('accountState'),
    open = $('accountOpen')
  let ctx,
    scope,
    project,
    version = 0,
    signing = false
  function badge(s) {
    const a = s.accounts.find((a) => a.id === s.active)
    open.classList.toggle('connected', !!a?.enabled)
    open.title = t('AI 계정 및 권한', 'AI accounts and permissions') + (a ? ' · ' + providerName(a.type) : '')
    open.setAttribute('aria-label', open.title)
  }
  async function run(op, args = {}) {
    const current = ++version
    const login = op === 'login'
    signing = login
    status.textContent = login
      ? t('브라우저에서 로그인을 완료하세요.', 'Complete sign-in in your browser.')
      : '…'
    host.inert = true
    if (login) {
      host.replaceChildren(button('cancelLogin', t('로그인 취소', 'Cancel sign-in'), () => run('cancel')))
      host.inert = false
    }
    try {
      const s = await call('account', { op, ...scope, ...args })
      if (current !== version) return
      signing = false
      badge(s)
      if (op === 'bind' || op === 'unbind') {
        const account = s.accounts.find((a) => a.id === s.active)
        const config =
          op === 'bind'
            ? { provider: account.type, account: s.active, model: s.grant.model }
            : { provider: 'off' }
        localStorage.setItem(keyOf(ctx), JSON.stringify(config))
        $('closeAsk').click()
        await unshare()
        if (current !== version) return
        dlg.close()
        notify(project.name + ' · ' + (config.model || t('AI 꺼짐', 'AI disabled')))
        return
      }
      status.textContent =
        s.revoked === false
          ? t(
              '로컬에서 로그아웃했습니다. ChatGPT 설정에서도 접근을 해제하세요.',
              'Signed out locally. Revoke access in ChatGPT settings too.',
            )
          : ''
      render(s)
    } catch (e) {
      if (current !== version) return
      if (login) {
        await run('status')
        if (current + 1 !== version) return
      }
      status.textContent = e.message
    } finally {
      if (current === version) {
        signing = false
        host.inert = false
      }
    }
  }
  function render(s) {
    const a = s.accounts.find((a) => a.id === s.active)
    const account = a?.id
    const login = () => run('login')
    const add = button(
      'accountAdd',
      t('ChatGPT로 계속하기', 'Continue with ChatGPT'),
      login,
      a ? 'outline' : 'primary',
    )
    const accounts = make('section')
    host.replaceChildren(accounts)
    if (s.accounts.length) {
      const list = make('select', 'grow')
      list.id = 'profileSelect'
      list.setAttribute('aria-label', t('저장된 계정', 'Saved profiles'))
      if (!a) list.add(new Option(t('계정 선택', 'Select an account'), ''))
      for (const item of s.accounts)
        list.add(
          new Option(
            name(item) + (item.connected ? '' : t(' · 로그아웃', ' · Signed out')),
            item.id,
            false,
            item === a,
          ),
        )
      list.onchange = () => {
        const target = s.accounts.find((item) => item.id === list.value)
        if (target) run(target.connected ? 'select' : 'login', { account: target.id })
      }
      const line = row(list)
      if (a)
        line.append(
          button(
            'accountLogout',
            a.type === 'apiKey' ? t('키 삭제', 'Remove key') : t('로그아웃', 'Sign out'),
            () => run('logout', { account }),
          ),
        )
      accounts.append(line)
    }
    if (!a)
      accounts.append(
        note(
          '기본 브라우저에서 로그인하고 ChatGPT 요금제 사용을 승인하세요. Codex CLI 설치 없이 사용할 수 있습니다.',
          'Sign in through your browser and allow use of your ChatGPT plan. No CLI installation required.',
        ),
      )
    if (a?.type === 'chatgpt' && !a.enabled) {
      accounts.append(
        note(
          '계정은 연결됐지만 모델 사용 권한이 없습니다. 요금제와 앱 접근 권한을 확인하세요.',
          'Signed in without model access. Check plan eligibility and app permissions.',
        ),
        button('accountRetry', t('다시 인증', 'Sign in again'), () => run('login', { account })),
      )
    }
    if (a?.enabled && a.type === 'chatgpt' && !a.welcome) {
      const info = row(
        note(
          '이 앱에서 승인한 요청은 내 ChatGPT 사용량에 포함됩니다. 사용량과 앱 접근 권한은 ChatGPT에서 관리하세요.',
          'Approved requests use your ChatGPT plan. Manage limits and app access in ChatGPT.',
        ),
        button('welcomeDone', t('확인', 'Got it'), () => info.remove()),
      )
      info.classList.add('welcome')
      accounts.append(info)
      call('account', { op: 'welcome', account }).catch((e) => {
        if (info.isConnected) status.textContent = e.message
      })
    }
    if (a) {
      const stats = make('div', 'accountStats')
      for (const [label, n] of [
        [t('완료 요청', 'Completed'), a.requests],
        [t('입력 토큰', 'Input tokens'), a.input],
        [t('출력 토큰', 'Output tokens'), a.output],
      ]) {
        const cell = make('div')
        cell.append(make('span', '', label), make('strong', '', n.toLocaleString()))
        stats.append(cell)
      }
      accounts.append(
        stats,
        row(
          note('이 PC에서 집계한 누적 사용량', 'Totals recorded on this PC'),
          button(
            'accountUsage',
            providerName(a.type) + t(' 사용량 ↗', ' usage ↗'),
            () => call('account', { op: 'usage', account }).catch((e) => (status.textContent = e.message)),
            'usageLink',
          ),
        ),
      )
    }
    accounts.append(row(add))
    if (project) {
      const area = make('section')
      const config = preference(ctx)
      const grant = s.grant
      const linked = s.accounts.find((i) => i.id === grant?.account)
      area.append(make('b', '', t('프로젝트 권한  ·  ', 'Project permissions  ·  ') + project.name))
      const current =
        linked && isCloud(config.provider)
          ? name(linked) + ' / ' + grant.model
          : isCloud(config.provider)
            ? t('다시 연결 필요', 'Reconnect required')
            : config.provider === 'off'
              ? t('꺼짐', 'Off')
              : providerName(config.provider)
      area.append(make('p', '', t('현재 설정  ·  ', 'Current  ·  ') + current))
      const buttons = row()
      if (a?.enabled) modelOptions(area, buttons, a, grant)
      if (grant || isCloud(config.provider))
        buttons.append(
          button('disconnectProject', t('이 프로젝트 AI 끄기', 'Disable project AI'), () => run('unbind')),
        )
      area.append(buttons)
      host.append(area)
    } else
      host.append(
        note(
          '솔루션 프로젝트를 열면 사용할 모델과 권한을 지정할 수 있습니다.',
          'Open a solution project to configure its model and permissions.',
        ),
      )
    const details = make('details')
    const key = make('input', 'grow')
    key.type = 'password'
    key.autocomplete = 'off'
    key.spellcheck = false
    key.placeholder = 'OpenAI API key'
    key.setAttribute('aria-label', key.placeholder)
    key.maxLength = 1024
    details.append(
      make('summary', '', t('고급 · OpenAI API 키', 'Advanced · OpenAI API key')),
      note(
        'API 요금이 별도로 청구됩니다. 키는 이 PC의 Windows 계정으로 암호화해 저장합니다.',
        'API usage is billed separately. The key is encrypted for this Windows user.',
      ),
      row(
        key,
        button('keySave', t('키 연결', 'Connect key'), () => {
          const secret = key.value
          key.value = ''
          run('key', { key: secret })
        }),
      ),
    )
    host.append(details)
    if (project)
      host.append(
        button(
          'otherProviders',
          t('Codex CLI · Ollama · AI 끄기', 'Codex CLI · Ollama · Disable AI'),
          () => {
            dlg.close()
            document.querySelector('[data-page=settings]').click()
          },
          'usageLink',
        ),
      )
  }

  function modelOptions(area, buttons, a, grant) {
    const saved = grant?.account === a.id ? grant : null
    const choose = make('select', 'grow')
    choose.id = 'accountModel'
    choose.setAttribute('aria-label', t('모델', 'Model'))
    const refresh = button('refreshModels', t('새로고침', 'Refresh'), load)
    const retry = button('reconnectProfile', t('다시 인증', 'Reconnect'), () =>
      run('login', { account: a.id }),
    )
    retry.hidden = true
    area.append(row(choose, refresh, retry))
    const flags = row()
    const checks = {}
    for (const [kind, label] of [
      ['find', t('그래프 찾기', 'Graph search')],
      ['explain', t('코드 설명', 'Explain code')],
      ['investigate', t('영향 분석', 'Impact analysis')],
    ]) {
      const option = make('label')
      const box = make('input')
      box.type = 'checkbox'
      box.id = 'allow-' + kind
      box.checked = saved ? saved[kind] : true
      box.onchange = validate
      checks[kind] = box
      option.append(box, label)
      flags.append(option)
    }
    area.append(
      flags,
      note(
        '매번 전송할 코드를 확인합니다. 이 프로젝트의 자료만 사용합니다.',
        'Review each request before sending. Only this project is included.',
      ),
    )
    const apply = button(
      'applyAccount',
      t('이 프로젝트에 적용', 'Apply to project'),
      () => {
        const grant = { account: a.id, model: choose.value }
        for (const [key, box] of Object.entries(checks)) grant[key] = box.checked
        run('bind', { grant })
      },
      'primary',
    )
    buttons.append(apply)
    function validate() {
      apply.disabled = !choose.value || !Object.values(checks).some((box) => box.checked)
    }
    choose.onchange = validate
    async function load() {
      const current = version
      choose.replaceChildren(new Option(t('모델 확인 중…', 'Loading models…'), ''))
      choose.disabled = refresh.disabled = apply.disabled = true
      retry.hidden = true
      choose.title = ''
      try {
        const items = await call('account', { op: 'models', account: a.id })
        if (current !== version) return
        choose.replaceChildren()
        if (saved && !items.some((item) => item.id === saved.model))
          choose.add(new Option(t('다른 모델을 선택하세요', 'Select an available model'), ''))
        for (const item of items) choose.add(new Option(item.name, item.id, false, item.id === saved?.model))
        choose.disabled = false
        validate()
      } catch (e) {
        choose.replaceChildren(new Option(e.message, ''))
        choose.title = e.message
        retry.hidden = a.type !== 'chatgpt'
      } finally {
        refresh.disabled = false
      }
    }
    load()
  }
  open.onclick = () => {
    ctx = flow.context()
    project = ctx.model?.projects[ctx.project]
    if (project?.engine) project = null
    scope = project ? scopeOf(ctx) : {}
    $('accountTitle').textContent = t('AI 계정 및 권한', 'AI accounts and permissions')
    host.replaceChildren()
    dlg.showModal()
    run('status')
  }
  $('accountsClose').onclick = () => dlg.close()
  dlg.onclose = () => {
    ++version
    if (signing) call('account', { op: 'cancel' }).catch(() => {})
    signing = false
    host.replaceChildren()
  }
  call('account', { op: 'status' })
    .then((s) => {
      if (!version) badge(s)
    })
    .catch(() => {})
}
