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
Object.assign(dictionary, {
  사용처: 'Usages',
  '사용처 찾기': 'Find usages',
  부모: 'Parent',
  '부모 선언': 'Parent declaration',
  계층: 'Hierarchy',
  '상속 계층': 'Hierarchy',
  구조도: 'Structure',
  '모듈 구조도': 'Module map',
  'UE 소스': 'UE source',
  '코드 탐색': 'Code navigation',
  '사용처 찾기 (Alt+F7 / Shift+F12)': 'Find usages (Alt+F7 / Shift+F12)',
  '부모 선언으로 이동 (Ctrl+U)': 'Go to parent (Ctrl+U)',
  '상속 계층과 재정의 (Ctrl+H)': 'Hierarchy and overrides (Ctrl+H)',
  '모듈 의존성 (Ctrl+Alt+A)': 'Module dependencies (Ctrl+Alt+A)',
  'UE · 읽기 전용': 'UE · Read only',
  '읽기 전용': 'Read only',
  '엔진 소스는 로컬 읽기 전용입니다.': 'Engine sources are read only.',
  '폴더 변경': 'Change folder',
  '엔진 폴더 선택': 'Choose engine folder',
  '.uproject의 엔진을 찾지 못했습니다. 설치 폴더나 Engine/Source를 선택하세요.':
    'No engine detected for this project. Choose the installation folder or Engine/Source.',
  '파생 타입': 'Derived types',
  파일: 'Files',
  본문: 'Text',
  타입: 'Types',
  검색: 'Search',
  '파일명 또는 검색어': 'File name or query',
  '경로 필터 (선택)': 'Filter by path (optional)',
  '본문은 대소문자를 구분합니다. 첫 타입 검색은 시간이 걸릴 수 있습니다.':
    'Text search is case sensitive. The first type search can take a while.',
  '파일 검색 중…': 'Searching files…',
  '엔진 소스 분석 중… 편집을 계속할 수 있습니다.': 'Indexing engine source… You can continue editing.',
  '엔진 구현 검색 중…': 'Finding engine implementation…',
  '엔진 선언 검색 중…': 'Finding engine declaration…',
  '이름에 커서를 놓으세요.': 'Place the caret on an identifier.',
  '솔루션 본문': 'Search solution text',
  '엔진 본문': 'Search engine text',
  '솔루션과 열어 본 엔진 파일에서 분석한 결과입니다. 콜백과 주석은 본문 검색으로 확인하세요.':
    'Analysis covers the solution and loaded engine files. Use text search for more callbacks and comments.',
  '지역 참조': 'Local references',
  '멤버 사용처': 'Member usages',
  '함수 주소 참조': 'Member pointers',
  '함수 포인터': 'Pointer',
  '이 함수를 호출하는 곳': 'Callers',
  '동일 이름의 미확정 호출': 'Unresolved calls with this name',
  '이 함수가 호출하는 곳': 'Callees',
  '멤버 접근': 'Member access',
  '타입이나 함수에 커서를 놓으세요.': 'Place the caret on a type or method.',
  '부모 선언이 없습니다.': 'No parent declaration.',
  '부모 선언 검색 중…': 'Finding parent…',
  '부모 타입': 'Base types',
  '해석하지 못한 부모': 'Unresolved base',
  '같은 이름': 'Same name',
  현재: 'Current',
  파생: 'Derived',
  '파생 타입 · 분석 범위': 'Indexed descendants',
  '엔진에서 직접 파생 타입 찾기': 'Find immediate subclasses in the engine',
  '모듈 의존성 분석 중…': 'Reading module dependencies…',
  '표시할 모듈이 없습니다.': 'No modules to show.',
  '모듈 이름으로 이동': 'Find module',
  '프로젝트 이름으로 이동': 'Find project',
  '의존 대상': 'Dependencies',
  '사용 주체': 'Used by',
  '화살표는 의존 방향입니다. Build.cs에 적힌 모듈을 표시하며 조건문은 평가하지 않습니다.':
    'Arrows point to dependencies. Module names come from Build.cs without evaluating conditions.',
  '화살표는 프로젝트 참조와 정적 호출 방향입니다.': 'Arrows follow project references and static calls.',
  규칙: 'Rules',
  '이 모듈의 소스 찾기': 'Browse module source',
  '분석된 타입': 'Indexed types',
  미확정: 'Unresolved',
  '검색 결과가 없습니다.': 'No matches.',
  '검색 결과': 'Results',
  '더 보기': 'Show more',
  '두 글자 이상 입력하세요.': 'Enter at least two characters.',
  '검색어가 너무 깁니다.': 'Query too long.',
  '엔진 소스는 읽기 전용입니다.': 'Engine sources are read only.',
  'Engine/Source/Runtime 폴더를 찾을 수 없습니다.': 'Engine/Source/Runtime was not found.',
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
