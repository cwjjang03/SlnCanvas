import { $ } from './insight'
export const keyOf = (ctx, i = ctx.project) =>
  'ai:' + JSON.stringify([ctx.model.path, ctx.model.projects[i]?.path])
export function preference(ctx, i = ctx.project) {
  try {
    return JSON.parse(localStorage.getItem(keyOf(ctx, i))) || { provider: 'codex' }
  } catch {
    return { provider: 'off' }
  }
}
export const isCloud = (provider) => provider === 'chatgpt' || provider === 'apiKey'
export const providerName = (provider) =>
  ({ chatgpt: 'ChatGPT', apiKey: 'OpenAI API', codex: 'Codex CLI', ollama: 'Ollama', off: 'AI' })[provider]
export const scopeOf = (ctx) => ({ solution: ctx.model.path, project: ctx.project })
export async function requestAI(call, payload, progress) {
  if (!isCloud(payload.provider)) return call('ask', payload)
  const ticket = await call('cloudStart', payload)
  let last = ''
  for (;;) {
    const part = await call('cloudPoll', { ticket })
    if (part.error) throw Error(part.error)
    if (part.result) return part.result
    if (part.text && part.text !== last) {
      last = part.text
      progress(last)
    }
    await new Promise((resolve) => setTimeout(resolve, 85))
  }
}

export async function review(ctx, args, label, call) {
  const { provider, model, account } = preference(ctx)
  if (provider === 'off') throw Error('AI 꺼짐 · 도구에서 이 프로젝트의 AI 설정을 변경하세요.')
  const dlg = $('request')
  const english = document.documentElement.lang === 'en'
  let destination = provider === 'ollama' ? '127.0.0.1 · ' + model : 'Codex CLI'
  const auth = {}
  if (isCloud(provider)) {
    Object.assign(auth, scopeOf(ctx), { account })
    const state = await call('account', { op: 'status', ...scopeOf(ctx) })
    const active = state.accounts.find((a) => a.id === account && a.id === state.active)
    if (
      !active?.enabled ||
      active.type !== provider ||
      state.grant?.account !== account ||
      state.grant.model !== model
    )
      throw Error(
        english
          ? 'Choose an account and apply it to this project in AI accounts.'
          : 'AI 계정에서 사용할 계정을 선택하고 이 프로젝트에 적용하세요.',
      )
    if (!state.grant[args.mode])
      throw Error(
        english
          ? 'This feature is disabled in AI accounts.'
          : 'AI 계정에서 이 프로젝트에 허용한 기능을 확인하세요.',
      )
    destination = providerName(provider) + ' · ' + model
    label =
      active.name +
      ' · ' +
      account.slice(-6) +
      ' · ' +
      (provider === 'apiKey'
        ? english
          ? 'API billing'
          : 'API 별도 과금'
        : english
          ? 'ChatGPT usage'
          : 'ChatGPT 사용량 차감') +
      '\n' +
      label
  }
  $('sendTitle').textContent = (english ? 'Review request' : '전송 내용 확인') + ' · ' + destination
  $('sendInfo').textContent =
    label +
    '\n' +
    (english
      ? 'May contain comments or unsaved text. Check all content below.'
      : '주석과 저장 전 편집 내용이 포함될 수 있습니다. 아래 내용을 확인하세요.')
  $('payload').textContent = JSON.stringify(
    { question: args.question, data: args.candidates || args.snippet },
    null,
    2,
  )
  if (args.snippet) $('payload').textContent = args.question + '\n\n' + args.snippet
  dlg.returnValue = 'no'
  $('noSend').onclick = () => dlg.close('no')
  $('sendNow').onclick = () => dlg.close('yes')
  return new Promise((resolve) => {
    dlg.onclose = () => {
      $('payload').textContent = ''
      resolve(dlg.returnValue === 'yes' ? { ...args, provider, model, english, ...auth } : null)
    }
    dlg.showModal()
    $('noSend').focus()
  })
}
