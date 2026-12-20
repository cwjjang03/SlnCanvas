// Translate interface strings only. Keep file names, snippets and editable text intact.
const dictionary = Object.fromEntries(
  '솔루션 선택|Select solution\n최근 솔루션|Recent solutions\n도구|Tools\n테마|Theme\n솔루션 열기|Open\n저장|Save\n솔루션 탐색기|Explorer\n프로젝트, 파일 검색|Find files or projects\n코드 설명|Explain\n선언|Declaration\n구현|Definition\n코드 맵|Code map\n프로젝트 맵|Projects\n구조 트리|Tree\n블루프린트|Flow\n변수 추적|Data\n대분류|Overview\n클래스|Class\n함수 흐름|Calls\n상세|Details\n솔루션|Solution\n프로젝트|Project\n클래스, 함수, 변수 검색|Find symbol\n그래프 찾기|Find graph\n설명|Explain\n위키|Wiki\n상위|Up\n하위|Dive\n후보|Candidates\n검색|Search\n중지|Stop\n준비 중|Ready\n분석 중…|Indexing…\n저장됨|Saved\n저장되지 않은 변경 사항|Unsaved changes\n혼합 줄바꿈 · 읽기 전용|Mixed EOL · Read only\n저장 중|Saving\n변경한 코드를 저장할까요?|Save changes?\n저장하지 않으면 편집한 내용이 사라집니다.|Unsaved edits will be lost.\n저장 안 함|Discard\n버리기|Discard\n취소|Cancel\n다시 열기|Reopen\n복사|Copy\n닫기|Close\n글꼴|Font\n크기|Size\n그래파이트|Graphite\n모카|Mocha\n포레스트|Forest\n페이퍼|Paper\n테마 및 코드 설정|Theme and editor\n초기화|Reset\n코드 색상|Code colors\n함수|Methods\n변수|Variables\n멤버 변수|Fields\n지역 변수|Locals\n전체|All\n사용처|Uses\n호출|Call\n시작|Start\n종료|End\n반환|Return\n분기|Branch\n흐름|Flow\n읽기|Read\n쓰기|Write\n조건|Condition\n실행|Execute\n구조|Structure\n표시|Show\n접기|Collapse\n펼치기|Expand\n경로 초기화|Reset path\n참조|References\n직접 호출|Direct calls\n프로젝트 참조|Project graph\n영향 범위|Impact\nGit 변경|Git changes\n편집 비교|Compare edits\n북마크|Bookmarks\n위키 관리|Wiki notes\n그래프 저장|Export graph\n외부 편집기|Open in IDE\n분석 결과|Diagnostics\n설정|Settings\n프로젝트 → 참조하는 프로젝트|Project → referenced project\n맞춤|Fit\n정밀 분석|Resolve calls\n함수나 변수를 먼저 선택하세요.|Select a method or field first.\n비교|Compare\n작업 폴더|Working tree\n마지막 저장|Last saved\n현재 디스크|Disk\n사본 저장|Save copy\n현재 그래프 추가|Bookmark current graph\n삭제|Remove\n가져오기|Import\n현재 위치에 연결|Attach here\n실패|Failed\n부분 분석 및 읽기 전용|Partial or read only\n제외|Skipped\nAI 끄기|Disable AI\nCodex 로그인 확인|Check Codex login\nCodex CLI 설치 필요|Install Codex CLI\nCodex · 로그인됨|Codex · Signed in\n전송|Send\n전송 취소|Canceled\n요청 준비 중…|Preparing request…\n전송 전 매번 확인합니다. Ollama는 로컬 전용 모델을 사용하세요.|Each request needs confirmation. Choose a local model for Ollama.\n전송 전 질문과 분석 범위를 확인할 수 있습니다.|Review the question and source before sending.\n현재 그래프를 저장합니다. 파일명, 코드와 주석이 포함될 수 있습니다.|The current graph may include paths, code and comments.\n디스크에 저장된 파일을 엽니다. 처음에는 실행 파일을 선택할 수 있습니다.|Opens the saved file at the current line. Choose the IDE executable on first use.\n비교할 커밋 또는 브랜치를 입력하세요. 오른쪽을 비우면 디스크 내용과 비교합니다.|Enter refs. Leave the second blank to compare against disk.\n변경한 심볼 → 현재 솔루션의 사용처|Changed symbols → current references\n호출 위치 및 후보|Call site and candidates\n위키 메모|Wiki notes\n이 PC에 자동 저장|Saved locally\n저장됨 · 이 PC|Saved locally\n이 페이지에 설계 의도나 확인할 내용을 남기세요.|Write a note for this page.\n호출하는 함수|Calls\n이 함수를 호출하는 곳|Called by\n정의가 불확실한 호출|Unresolved calls\n이 함수와 연결된 변수|Referenced fields\n이 변수를 사용하는 곳|Uses\n연결된 항목이 없습니다.|No links found.\nOrbit 예제 솔루션 열기|Open Orbit sample\n결과 더 보기|Show more\n검색 결과가 없습니다.|No results\n코드 복사|Copy code\n탭 닫기|Close tab\n전체 솔루션|Whole solution\n분석 결과 및 제외 사유|Index diagnostics\n모두 접기|Collapse all\n검색 지우기|Clear search\n이전 페이지|Previous page\n다음 페이지|Next page\n화면에 맞추기|Fit to view\n검색 범위|Search scope\n화면 맞춤|Fit\n파일 선택|Select a file\n솔루션 읽는 중…|Opening solution…\n솔루션 열기 실패|Failed to open solution\n코드 글꼴 및 색상|Font and colors\n분할 보기|Split view\n저장 전|Unsaved\n로컬 검색 결과 · 직접 선택하세요|Local results · choose a symbol'
    .split('\n')
    .map((v) => v.split('|')),
)
Object.assign(dictionary, {
  '현재 함수 구현으로 이동 · 코드에서 F12로 함수 정의 열기':
    'Open implementation · F12 to go to the function at the cursor',
  '함수 이름에 커서를 놓으세요.': 'Place the cursor on a function name.',
  '솔루션을 분석 중입니다. 잠시 후 F12를 다시 누르세요.': 'Indexing the solution. Try F12 again shortly.',
  '솔루션에서 함수 정의를 찾지 못했습니다.': 'No function definition found in this solution.',
  '구현을 찾지 못해 선언으로 이동했습니다.': 'Opened the declaration because no implementation was found.',
  업데이트: 'Updates',
  '업데이트 적용 중…': 'Applying update…',
  '구문 색상': 'Syntax colors',
  '앱 테마에 맞춤': 'Match theme',
  '지역 변수와 매개변수를 이름별로 구분': 'Distinguish locals and parameters by name',
  '조건에 따라 예 또는 아니요': 'Follow the condition',
  '결과 반환 후 종료': 'Return a value and exit',
  '즉시 함수 종료': 'Exit function',
  '변수 값 변경': 'Change value',
  '지역 변수 생성': 'Declare local',
  '조건을 확인하고 반복': 'Repeat while true',
  '값에 맞는 경로 선택': 'Select a branch',
  '클릭하여 사용처 추적': 'Track uses',
  '함수 호출': 'Method call',
  반복: 'Loop',
  대입: 'Assign',
  선택: 'Select',
  예외: 'Exception',
  데이터: 'Data',
  예: 'Yes',
  아니요: 'No',
  루트: 'Root',
  추적: 'Trace',
  '정적 분석': 'Static',
  '실행 경로만': 'Control flow',
  '전체 경로': 'All paths',
  '분기 라벨로 경로 선택 · 노드 클릭으로 코드 이동': 'Select a branch or click code to jump',
  '행을 누르면 선언으로 이동합니다.  ≈ 표시는 이름과 구현에서 추정한 설명입니다.':
    'Click to open the declaration. ≈ indicates an inferred description.',
  '객체 타입과 인수 기준으로 분석합니다. 줄 번호로 호출 위치를 확인하세요.':
    'Based on receiver type and arguments. Click a line number for the call site.',
  '이름이 일치하는 항목이 없습니다.': 'No matches',
  '프로젝트 분석 중…': 'Indexing…',
  '마지막 문장까지 도달': 'End of method',
  '디스크에서 파일이 바뀌었습니다. 편집 내용은 유지됩니다.':
    'File changed on disk. Your edits are preserved.',
})
function translate(value) {
  const key = value.trim()
  if (Object.hasOwn(dictionary, key)) return value.replace(key, dictionary[key])
  return value
    .replace(/^줄 (\d+), 열 (\d+)$/, 'Ln $1, Col $2')
    .replace(/^(\d+)개 타입$/, '$1 types')
    .replace(/^변경 대상 → 직접 사용처 → 상위 호출자/, 'Target → direct users → callers')
    .replace(/^연결 대상 · /, 'Attach to · ')
    .replace(/^프로젝트 (\d+)/, 'Projects $1')
    .replace(/^참조 (\d+)/, 'Refs $1')
    .replace(/저장하지 않으면 편집한 내용이 사라집니다\.$/, 'Unsaved edits will be lost.')
}
export function localize() {
  const cache = new WeakMap()
  let english = false
  function convert(node) {
    if (node.nodeType === 3) {
      if (
        node.parentElement?.closest(
          'code,pre,textarea,.cm-editor,.file,.project,.folder,.noteCopy,#sln,#file,#crumb,#wikiPath,#results,.askText,.trailNode,[data-symbol],#payload,#buffers',
        )
      )
        return
      const old = cache.get(node)
      if (!english) {
        if (old && old.en === node.data) node.data = old.ko
        return
      }
      const en = translate(node.data)
      if (en !== node.data) {
        cache.set(node, { ko: node.data, en })
        node.data = en
      }
    } else if (node.nodeType === 1 && !node.matches('script,style,textarea,pre,code,.cm-editor')) {
      for (const attr of ['title', 'placeholder', 'aria-label']) {
        const value = node.getAttribute(attr)
        if (!value) continue
        const original = cache.get(node) || {}
        if (!english) {
          if (original[attr] && translate(original[attr]) === value) node.setAttribute(attr, original[attr])
          continue
        }
        if (translate(value) !== value) {
          original[attr] = value
          cache.set(node, original)
          node.setAttribute(attr, translate(value))
        }
      }
      for (const child of node.childNodes) convert(child)
    }
  }
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.target.closest?.('.cm-editor')) continue
      if (r.type === 'childList') {
        for (const n of r.addedNodes) convert(n)
      } else convert(r.target)
    }
  })
  const apply = () => {
    observer.disconnect()
    english = localStorage.getItem('language') === 'en'
    document.documentElement.lang = english ? 'en' : 'ko'
    convert(document.body)
    if (english)
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ['title', 'placeholder', 'aria-label'],
      })
  }
  window.addEventListener('language', apply)
  apply()
}
