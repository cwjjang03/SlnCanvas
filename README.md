# SlnCanvas

[한국어](README.ko.md) · Windows x64 · WebView2 · C# and C++

Explore a Visual Studio solution as linked diagrams, edit the source beside the graph and follow a change back to its callers. Navigation works offline. AI features are optional.

**[Download SlnCanvas.exe for Windows x64](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas.exe)** · [SHA-256](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas.exe.sha256) · [ZIP with samples](https://github.com/cwjjang03/SlnCanvas/releases/latest/download/SlnCanvas-win-x64.zip) · [Release notes](https://github.com/cwjjang03/SlnCanvas/releases/latest)

![Impact graph for the public Orbit sample](docs/Orbit.png)

## Run SlnCanvas

Save `SlnCanvas.exe` to a writable folder and run it directly. The app includes the Orbit example, the optional analyzer helper and MCP mode. Install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if missing. The Windows executable is unsigned. Verify its SHA-256 before running it. You can also extract the full ZIP for additional samples and the separate MCP executable. Run `./Install.ps1` from the extracted folder for a per-user Start menu shortcut.

Open a classic `.sln` or XML `.slnx` using Ctrl+O, drag and drop or a command-line argument. On first launch without a solution, the app opens its editable Orbit example. Use the solution menu to reopen it. **Tools → Settings → English** switches the interface. Generated explanations and some diagnostics may still appear in Korean.

### One-minute tour

1. Press Ctrl+K, find `PlaceAsync` in Orbit.Core and choose Flow beside the method.
2. Click a statement for its source position. Choose Dive at `_store.SaveAsync(order)` to reach Orbit.Data. Alt+Left returns to the previous view. Use the search scope to filter to one project.
3. Open Tools with Ctrl+J. Impact on `SaveAsync` shows `PlaceAsync` and its upstream callers. Select a field to inspect readers and writers. Each edge points from the changed symbol to a user. In Project graph the arrows point to dependencies.
4. Open `samples/Cpp/Counter.slnx` for a small header and implementation pair. This is an analysis fixture, not a buildable MSBuild project.

## Working with code

- **F11** toggles a focused split view with code and graph side by side. Press it again to restore your tools and explorer. **Ctrl+K** opens symbol search and **Ctrl+P** opens file search.
- In **Flow**, choose a branch shortcut to highlight its path or click it again to reset. The full route selector remains available for more complex paths.

- Double-click a name in the editor or a Flow block to highlight the selection and its line. Other matches in the editor use a softer highlight.
- Press **F12** on a C# or C++ call such as `SaveAsync` in `_store.SaveAsync(order)` to open its definition. Choose from the candidates if the call is ambiguous. A C++ header declaration also leads to its paired implementation. **Alt+Left** returns to the exact call site.

- Ctrl+P filters files. Edit multiple tabs, compare a draft with its last saved copy or the disk version, and press Ctrl+S to save the active file. Save conflicts preserve your edits. Export a text copy to recover a deleted file. Drafts live in memory. Closing the solution asks about unsaved files.
- External file changes trigger rescans. Ctrl+R explicitly reopens the solution. The status bar opens Diagnostics with failures and skipped items. Mixed line endings are read-only. Editor files are limited to 4 MiB.
- Git changes accepts two commit names, tags or branches. Leave the second blank for disk changes including untracked project sources. Select a file for a line diff. The highlighted members are derived from before and after source lines. Caller edges always use the live index. At most 150 changed files or about 16 MiB are loaded. Edits that have not been saved are under Compare edits.
- Export graphs as SVG or PNG. SVG uses embedded HTML and is best viewed in a browser. Mermaid source is also available. Bookmarks and wiki notes stay in this Windows user profile. Move notes between checkouts with JSON or the app's marked Markdown format. Reattach an old note by selecting its destination, then Wiki notes → Attach here. Exports may contain code, notes and relative paths.
- The IDE action opens the saved file at a line with Rider, Visual Studio or VS Code. Select the executable on first use if needed.

## Code navigation and Unreal Engine

Click a result in the right pane to move the editor on the left. Esc closes the pane. Alt+Left returns to the previous location.

| Shortcut | Action |
| --- | --- |
| Alt+F7 or Shift+F12 | Find callers, callees, C++ member pointers and variable reads and writes. |
| Ctrl+U | Go to the base type or matching parent method. Choose between ambiguous candidates. |
| Ctrl+H | View the parent, indexed descendants and matching member names. |
| F12 or Ctrl+click | Open definitions, C++ implementations, `Super::` targets and included headers. |
| Ctrl+Alt+A | Follow the module map from dependents through the selection to its dependencies. |
| Ctrl+Alt+E | Search engine files, types, text or immediate subclasses. Try filtering paths by `Runtime/Engine/`. |

SlnCanvas resolves the adjacent `.uproject` engine association through the Windows registry. For custom builds, use **UE source → Choose engine folder** and choose the installation directory, Engine or Engine/Source. The per-solution override lives under `%LOCALAPPDATA%\SlnCanvas\Engines`. Install engine source locally. The release includes no engine code.

- Engine and plugin C++ and C# files open read only. SlnCanvas parses source pairs on demand. Ctrl+R reloads the solution and clears the in-memory engine catalog after external changes.
- Usage analysis covers the indexed solution and loaded engine files. Unresolved calls with matching names are listed separately. **Search solution text** and **Search engine text** extend the search to case-sensitive occurrences including declarations and comments. Results are paged in groups of 150. Engine call candidates match parsed calls by name. The initial engine type search can take some time to scan headers.
- The module map reads literal public, private and dynamic module dependencies from `Build.cs` without running build scripts or evaluating conditions. Other solutions show project references and statically resolved calls.

## Trace a change in 1.3

1. Open **Ctrl+Alt+A → System map**. Pin a system, follow incoming or outgoing edges and drill into a type, method or field. Groups reflect module and folder structure. The Git comparison also highlights changed dependencies.
2. Expand **Simulate** in a method flow. Supply booleans or numbers and step through branches and state changes. Save up to ten scenarios per function for this session. Search the graph with Enter or Shift+Enter and jump to the selected line with Ctrl+Enter.
3. Use **Ctrl+Alt+T** for timer targets, delegate bindings, broadcasts, RPCs and replication callbacks. Paste Blueprint nodes copied from Unreal Editor to look for C++ references. Matching names may refer to different instances.
4. Open **Ctrl+Alt+I** to inspect impact, call order, conditions, removal risks or project structure. Keep the selection pinned or use the question to find a target. Local tracing follows up to three levels and shows up to 90 evidence rows. Review the request before sending to AI. Follow the returned references back to source.
5. Use **Ctrl+Space** for symbol suggestions. **Ctrl+Alt+D** opens diagnostics and optional idle checks. Select a name and use **F2** to preview compiler references. Apply the edits to tabs, review and save each file. Check string, reflection and Blueprint references separately.

Scenarios evaluate basic comparisons, arithmetic, logical operations and assignments for up to 160 steps. Unknown values are shown as `?`. Choose unresolved branches manually. The app does not run the game, simulate external side effects, verify runtime delivery or parse binary `.uasset` files.

## Analysis limits

Tree-sitter indexes C# and C/C++ source across projects inside the solution folder. The app reads project XML as data. It skips external project links and generated Intermediate sources. A connected Unreal Engine is a separate read-only source root. Conditional MSBuild evaluation, generated code, .slnf, runtime dispatch, reflection, macros and overloads may be incomplete. Other languages are editor-only. Uncertain calls expose the site and candidates. Syntax diagnostics are approximate.

Optional compiler checks use the .NET 9 SDK and the bundled helper. C# uses Roslyn and a combined source compilation with runtime references. C++ requires clangd. SlnCanvas reads a subset of include paths, defines and standard flags from a solution-root `compile_commands.json` or a supported Win64 UnrealEditor Development build and uses a temporary source copy. Check the reported settings source and flag count. Default options apply when settings are missing. Diagnostics can differ from actual builds. Build scripts are never invoked.

Local caches in `%LOCALAPPDATA%\SlnCanvas\Index` may contain paths, symbols, comments and snippets from saved sources. Unsaved buffers are excluded. Exit the app and remove this directory to rebuild the caches.

## AI and external Codex Desktop

### Use your ChatGPT plan

1. Open a solution project. Click the person icon in the toolbar or **Tools → Settings → AI accounts and permissions**. Select **Continue with ChatGPT**.
2. In the system browser, sign in and authorize use of your ChatGPT plan for the chosen workspace. SlnCanvas uses [OpenAI's local open-source flow](https://developers.openai.com/siwc/token-sharing-open-source). Your account must allow plan usage. No CLI or API key is needed.
3. Select an available model, enable graph search, explanation or impact analysis and click **Apply to project**. Switching profiles never transfers permissions. Select a profile to reconnect or sign out.
4. Try Ctrl+Shift+K for graph search, select source for an explanation, or Ctrl+Alt+I for impact analysis. Check the displayed account, model and payload. After confirmation the answer streams in. Stop cancels the stream. Only a validated result can open a source location.

Sign-in and model discovery contact OpenAI. Approved requests send current-project context directly to the Responses API. SlnCanvas counts completed requests and reported input and output tokens locally per profile. Canceled requests may consume usage. Check the usage link for actual limits and manage app access in ChatGPT. The optional OpenAI API key in Advanced uses separate API billing.

Account credentials and keys are encrypted with Windows DPAPI under `%LOCALAPPDATA%\SlnCanvas\Accounts`. Sign-out clears local tokens and keeps profile registration, usage and project settings for reconnecting. If remote revocation fails, disconnect the app in ChatGPT settings. Removing a saved API key only deletes the local copy.

### Review, local options and handoff

- No AI is needed to open, edit, index or export. Settings also offers Disable AI, Codex CLI and Ollama per project. Review the displayed question and every candidate or numbered snippet before sending. Comments, unsaved text, names and relative paths can be included. Search ranks up to 90 candidates. The answer can jump only to a candidate supplied by the app. Cancel before sending to keep the payload local.
- Codex uses a signed-in Codex CLI via a temporary read-only job. Check CLI login in Settings. Usage can count against your account. Ollama uses only the loopback endpoint on port 11434. Select an installed local model and check your server's own network settings.
- Ctrl+L copies location metadata and opens the external Codex Desktop app. Paste it into your chosen chat. To enable the optional MCP tools, run `codex mcp add slncanvas -- "C:\Tools\SlnCanvas\SlnCanvas.exe" --mcp` with your actual installed path. Existing registrations with `SlnCanvasMcp.exe` still work. The tools are `get_selection` and `reveal_member`. The handoff includes absolute paths, line numbers and symbol metadata, without source text. Clear it with the toolbar button. It expires after two hours.

## Build and verify

Windows x64 with Visual Studio C++ Build Tools, Rust stable MSVC, Node.js 24, Python 3.11+, Git, .NET SDK 9 and WebView2.

```powershell
npm ci
python -m pip install playwright cryptography
./tools/release.ps1
python qa/smoke.py
python qa/layout.py
python qa/features.py
python qa/navigation.py
python qa/research.py  # set SLNCANVAS_QA_BRIDGE as in windows.yml and optionally SLNCANVAS_QA_CLANGD=1
python qa/portable.py
python qa/local_ai.py
python qa/accounts.py  # headless test bridge required, see .github/workflows/windows.yml
python qa/updates.py
```

Build outputs and SHA-256 files go to `out`. The release script checks the two EXE versions, locked tests, Clippy, notices and archive contents. Use a clean checkout for signing with `-SignerThumbprint`. Source archives use an allowlist. Local builds use revision 0.

### Updates

- Use **Tools → Updates → Check now**. The app checks the official [latest release](https://github.com/cwjjang03/SlnCanvas/releases/latest) at startup and every five minutes by default. Disable automatic checks there or set `SLNCANVAS_NO_UPDATE_CHECK=1` before launch. Only release metadata is requested during checks. No project data is sent. Checks use Windows PowerShell 5.1 and HTTPS.
- Click **Update and restart** to download the executable. The app validates the [GitHub asset digest](https://docs.github.com/en/rest/releases/assets), size and Windows product version. A signed installation also requires the same trusted signer. Public builds are unsigned and require your click. The editor asks about unsaved changes and reopens your solution. Cancel to continue editing.
- The executable is replaced at its existing path. To roll back, close the app and copy `SlnCanvas.exe.previous` over `SlnCanvas.exe`. The optional ZIP samples and separate MCP binary are left alone. Use `--mcp` on the main executable to follow app updates. On a read-only drive, save the latest executable in a writable folder. Users on 0.6.0 need to download the new app once.
- Each push to the official `main` branch runs Windows build and UI checks. The publish job checks the branch tip and release checksums, then creates a release tagged `vMAJOR.MINOR.PATCH.RUN` using the workflow run number for RUN. No manual tag is needed. Pull requests and manual workflow runs only build and test.

## License

SlnCanvas is released under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.txt) for bundled dependencies.
