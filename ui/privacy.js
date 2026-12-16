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
export async function review(ctx, args, label) {
  const { provider, model } = preference(ctx)
  if (provider === 'off') throw Error('AI 꺼짐 · 도구에서 이 프로젝트의 AI 설정을 변경하세요.')
  const dlg = $('request')
  const english = document.documentElement.lang === 'en'
  $('sendTitle').textContent =
    (english ? 'Review request' : '전송 내용 확인') +
    ' · ' +
    (provider === 'ollama' ? '127.0.0.1 · ' + model : 'Codex')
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
      resolve(dlg.returnValue === 'yes' ? { ...args, provider, model, english } : null)
    }
    dlg.showModal()
    $('noSend').focus()
  })
}
