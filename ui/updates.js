import { $, make, action } from './insight'

export function updates({ call, apply, open }) {
  const badge = $('updateBadge')
  const enabled = () => localStorage.getItem('releaseChecks') !== 'off'
  const en = () => localStorage.getItem('language') === 'en'
  const t = (ko, english) => (en() ? english : ko)
  const panel = make('section')
  panel.id = 'updates'
  const interval = 5 * 60 * 1000
  let current = '',
    next = null,
    busy = '',
    error = '',
    checked = 0,
    ready = false,
    auto = false

  function render() {
    badge.hidden = !next
    badge.textContent = t('↑ 업데이트', '↑ Update')
    badge.title = next ? 'SlnCanvas ' + next.version : ''
    if (!panel.isConnected) return
    const from = 'SlnCanvas ' + current
    const heading = make('h4', '', next ? from + '   →   ' + next.version : from)
    const status = make(
      'div',
      'releaseStatus',
      busy ||
        error ||
        (ready
          ? t('검증 완료 · 재시작하면 적용됩니다.', 'Verified and ready to restart.')
          : next
            ? t('새 버전을 사용할 수 있습니다.', 'An update is available.')
            : checked
              ? t('최신 버전입니다.', 'You are up to date.')
              : t('GitHub에서 최신 버전을 확인하세요.', 'Check GitHub for a new release.')),
    )
    status.setAttribute('role', 'status')
    const actions = make('div', 'toolActions')
    if (next) {
      const install = action(
        'mini',
        ready ? t('적용 후 재시작', 'Restart to apply') : t('업데이트 후 재시작', 'Update and restart'),
        installUpdate,
      )
      install.id = 'installUpdate'
      install.disabled = !!busy
      actions.append(install)
    }
    const refresh = action('mini', t('지금 확인', 'Check now'), check)
    refresh.id = 'checkUpdate'
    refresh.disabled = !!busy
    actions.append(refresh)
    panel.replaceChildren(heading, status, actions)
    if (next) {
      panel.append(
        make(
          'p',
          'lead',
          t(
            'Windows 서명이 없는 배포본입니다. GitHub의 SHA-256과 일치하는 파일만 적용하며, 저장하지 않은 코드는 재시작 전에 확인합니다.',
            'Unsigned Windows build. The file must match GitHub’s SHA-256. You will be prompted about unsaved edits before restart.',
          ),
        ),
      )
      panel.append(make('code', '', (next.size / 1048576).toFixed(1) + ' MiB · SHA-256 ' + next.sha256))
    }
    if (checked)
      panel.append(
        make('p', 'lead', t('마지막 확인 ', 'Last checked ') + new Date(checked).toLocaleTimeString()),
      )
    const label = make('label')
    const toggle = make('input')
    toggle.id = 'autoCheck'
    toggle.type = 'checkbox'
    toggle.checked = enabled()
    toggle.onchange = () => {
      localStorage.setItem('releaseChecks', toggle.checked ? 'on' : 'off')
      if (toggle.checked && auto && !next) check()
    }
    label.append(
      toggle,
      t('시작할 때와 실행 중 5분마다 자동 확인', 'Automatically check at startup and every 5 minutes'),
    )
    const details = make('details')
    details.append(make('summary', '', t('오픈소스 라이선스', 'Open source licenses')))
    details.ontoggle = async () => {
      if (details.open && !details.querySelector('pre'))
        details.append(make('pre', '', await call('licenses')))
    }
    panel.append(
      label,
      make(
        'p',
        'lead',
        t(
          '공식 GitHub 릴리스 정보만 조회합니다. 프로젝트 경로와 소스 코드는 전송하지 않습니다.',
          'Checks official GitHub releases without sending your project path or code.',
        ),
      ),
      details,
    )
  }

  async function check() {
    if (busy) return
    busy = t('GitHub 확인 중…', 'Checking GitHub…')
    error = ''
    render()
    try {
      next = await call('checkUpdate')
      ready = false
      checked = Date.now()
    } catch (e) {
      error = t('업데이트를 확인할 수 없습니다. ', 'Unable to check for updates. ') + e.message
    } finally {
      busy = ''
      render()
    }
  }

  async function installUpdate() {
    if (!next || busy) return
    error = ''
    try {
      if (!ready) {
        busy = t('다운로드 및 SHA-256 검증 중…', 'Downloading and verifying SHA-256…')
        render()
        await call('downloadUpdate', { version: next.version })
        ready = true
      }
      if (!panel.isConnected || !$('studio').open) return
      busy = t('재시작 준비 중…', 'Preparing to restart…')
      render()
      await apply(next.version)
    } catch (e) {
      ready = false
      error = t('업데이트 실패 · 현재 버전을 유지합니다. ', 'Could not install the update. ') + e.message
    } finally {
      busy = ''
      render()
    }
  }
  badge.onclick = open
  window.addEventListener('language', render)
  call('updateInfo').then((info) => {
    current = info.version
    auto = info.auto
    render()
    if (!auto) return
    const poll = () => {
      if (enabled() && !busy && !ready && Date.now() - checked >= interval - 15000) check()
    }
    setTimeout(() => {
      poll()
      setInterval(poll, interval)
    }, 1500)
  })
  return (host) => {
    host.append(panel)
    render()
  }
}
