# SlnCanvas

[English](README.md) · Windows x64 · WebView2 · C#과 C++

**[Windows x64 실행 파일 다운로드](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas.exe)** · [SHA-256](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas.exe.sha256) · [예제 포함 ZIP](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas-win-x64.zip) · [릴리스 안내](https://github.com/cwjjang03/SlnCanvas/releases/latest)

**SlnCanvas.exe**를 쓰기 가능한 폴더에 저장하고 실행하세요. Orbit 예제, 정밀 분석 도우미와 MCP 기능이 내장되어 있습니다. [WebView2 런타임](https://developer.microsoft.com/microsoft-edge/webview2/)이 필요합니다. Windows 코드 서명이 없는 파일이므로 실행 전 SHA-256을 확인하세요. 추가 예제와 별도 MCP 파일은 ZIP에 포함되어 있습니다. ZIP을 풀고 PowerShell에서 `./Install.ps1`을 실행하면 시작 메뉴에 등록됩니다.

## 1분 체험

1. 첫 실행 시 열리는 Orbit 예제에서 Ctrl+K로 `PlaceAsync`를 찾아 **흐름**을 누릅니다. 다른 솔루션을 연 상태라면 왼쪽 위 솔루션 메뉴에서 예제를 선택하세요.
2. 오른쪽 노드의 코드를 누르면 왼쪽 편집기가 해당 위치로 이동합니다. `_store.SaveAsync(order)`의 **하위**를 누르면 다른 프로젝트의 구현이 열립니다. **후보**가 나오면 호출 위치와 가능한 정의를 확인하세요.
3. Alt+←와 Alt+→로 이동 기록을 오갑니다. Alt+↑와 Alt+↓로 상위 페이지와 하위 그래프를 탐색합니다. **도구 → 영향 범위**에서 `SaveAsync`를 바꿀 때 영향을 받는 상위 호출자를 확인하세요.
4. C++ 헤더와 구현을 확인하려면 `samples/Cpp/Counter.slnx`를 엽니다. 이 예제는 분석용입니다.

![C++ 흐름 예제](docs/Counter.png)

## 작업 방법

- Ctrl+O로 .sln 또는 .slnx를 열고 Ctrl+P로 파일, Ctrl+K로 타입·함수·변수를 검색합니다. 여러 파일을 오가며 수정할 수 있습니다. Ctrl+S는 현재 파일을 저장합니다. Ctrl+R은 솔루션을 다시 엽니다. 저장하지 않은 내용은 메모리에만 유지됩니다.
- 탐색기와 그래프가 외부 파일 변경을 자동 감지합니다. 저장 충돌이 생기면 **편집 비교**에서 디스크 내용과 비교하거나 사본을 저장하세요. 아래 상태 표시줄의 분석 결과에서 누락과 실패 이유를 확인할 수 있습니다.
- Ctrl+J로 도구를 엽니다. **프로젝트 참조** 화살표는 의존하는 프로젝트를 가리킵니다. **영향 범위** 화살표는 함수나 변수에서 실제 사용처와 상위 호출자 방향입니다. 줄 번호를 클릭하면 해당 코드를 볼 수 있습니다.
- **Git 변경**은 두 커밋 또는 브랜치를 비교합니다. 오른쪽을 비우면 저장된 작업 폴더와 비교합니다. 현재 사용처는 열린 솔루션 기준입니다. 최대 150개 파일 또는 약 16 MiB를 처리합니다.
- **북마크**에 그래프를 저장하고 **위키 관리**에서 메모를 Markdown 또는 JSON으로 옮길 수 있습니다. 폴더 변경이나 함수명 변경 후 대상 심볼로 이동해 메모를 다시 연결하세요. Markdown의 항목 식별 주석은 유지해야 합니다. 그래프는 PNG·SVG로 저장할 수 있습니다. SVG는 브라우저에서 여는 것을 권장합니다.
- **외부 편집기**는 디스크에 저장된 파일을 Rider·Visual Studio·VS Code에서 엽니다. **테마**에서 글꼴, 크기, 테마와 구문 색상을 바꿉니다.

## 데이터와 분석 범위

기본 분석은 로컬에서 진행합니다. 프로젝트별 AI 사용 여부는 **도구 → 설정**에 있습니다. 검색 시 최대 90개 후보의 이름, 상대 경로, 호출과 설명이 포함됩니다. 코드 설명에는 선택 영역, 현재 구현 또는 주변 줄과 미저장 코드가 포함될 수 있습니다. 전송 전에 내용을 확인하세요. Codex CLI 계정 사용량이 발생할 수 있습니다. Ollama는 127.0.0.1의 11434 포트를 사용합니다. 로컬 모델과 서버의 외부 연결 설정을 확인하세요.

Ctrl+L은 별도 Codex Desktop을 열고 경로와 줄 번호, 심볼 정보를 복사합니다. 대화창에 직접 붙여넣으세요. 선택적 MCP 연결 명령은 [영문 안내](README.md)에 있습니다. 공유한 위치는 해제하거나 두 시간 뒤 만료됩니다.

솔루션 밖의 링크는 제외합니다. 4 MiB를 초과하는 파일은 열 수 없고 혼합 줄바꿈은 읽기 전용입니다. 정적 분석은 실행 순서를 보장하지 않으며 매크로, 동적 호출, 오버로드, MSBuild 조건과 생성된 코드를 놓칠 수 있습니다. .slnf는 지원하지 않습니다. C#과 C++ 외 언어는 편집 중심입니다.

**정밀 분석**은 현재 파일의 호출을 확인합니다. .NET 9 SDK가 필요합니다. Roslyn은 소스를 하나로 모아 분석합니다. C++은 PATH의 clangd.exe로 임시 소스 복사본을 분석하며 실제 빌드 옵션을 읽지 않습니다. 코드가 바뀌면 정밀 분석을 다시 실행하세요.

## 업데이트

- v0.6.0 사용자는 위 실행 파일을 한 번 내려받아 주세요. 이후에는 **도구 → 업데이트 → 지금 확인**으로 새 버전을 확인할 수 있습니다.
- 앱을 시작할 때와 실행 중 5분마다 GitHub의 최신 릴리스 정보를 확인합니다. 프로젝트 경로와 코드는 보내지 않습니다. 자동 확인은 같은 화면에서 끄거나 실행 전 `SLNCANVAS_NO_UPDATE_CHECK=1`을 지정해 차단할 수 있습니다.
- **업데이트 후 재시작**을 누르면 파일 크기, [GitHub의 SHA-256](https://docs.github.com/en/rest/releases/assets), Windows 제품 버전을 확인합니다. 저장하지 않은 변경 사항이 있으면 저장 여부를 물어봅니다. 취소하면 편집을 계속할 수 있습니다.
- 실행 파일은 원래 위치에서 바뀌며 열어 둔 솔루션을 다시 엽니다. 이전 버전으로 돌아가려면 종료한 뒤 `SlnCanvas.exe.previous`를 `SlnCanvas.exe`로 복사하세요. 별도 MCP 파일과 ZIP 예제는 유지됩니다. MCP도 업데이트된 앱 버전을 사용하려면 `SlnCanvas.exe --mcp`로 연결하세요.
- 공식 저장소의 `main`에 푸시하면 Windows 빌드와 테스트를 거쳐 현재 최신 커밋에 대해 `v주버전.부버전.패치.빌드번호`로 자동 게시합니다. 별도 태그는 필요 없습니다. [소스 빌드 방법](README.md#build-and-verify)도 확인하세요.

SlnCanvas는 [MIT 라이선스](LICENSE)로 배포합니다. [외부 라이브러리 고지](THIRD_PARTY_NOTICES.txt)를 함께 확인하세요.
