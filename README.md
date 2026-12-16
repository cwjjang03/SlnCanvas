# SlnCanvas

[한국어](README.ko.md) · Windows x64 · WebView2 · C# and C++

Explore a Visual Studio solution as linked diagrams, edit the source beside the graph and follow a change back to its callers. Navigation works offline. Codex and Ollama are optional.

**[Download the Windows x64 preview](https://github.com/cwjjang03/SlnCanvas/releases/download/v0.6.0/SlnCanvas-win-x64.zip)** · [SHA-256](https://github.com/cwjjang03/SlnCanvas/releases/download/v0.6.0/SlnCanvas-win-x64.zip.sha256) · [Release notes](https://github.com/cwjjang03/SlnCanvas/releases/tag/v0.6.0)

![Impact graph for the public Orbit sample](docs/Orbit.png)

## Run the preview

Extract `SlnCanvas-win-x64.zip` and run `SlnCanvas.exe`. Keep the other files beside it. Install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if missing. To install a per-user Start menu shortcut instead, run `./Install.ps1` in PowerShell from the extracted folder. No administrator rights are needed. The preview binaries are unsigned. Verify the SHA-256 and review scripts before running them.

Open a classic `.sln` or XML `.slnx` using Ctrl+O, drag and drop or a command-line argument. On first launch without a solution, the app opens its editable Orbit example. Use the solution menu to reopen it. **Tools → Settings → English** switches the interface. Generated explanations and some diagnostics may still appear in Korean.

### One-minute tour

1. Press Ctrl+K, find `PlaceAsync` in Orbit.Core and choose Flow beside the method.
2. Click a statement for its source position. Choose Dive at `_store.SaveAsync(order)` to reach Orbit.Data. Alt+Left returns to the previous view. Use the search scope to filter to one project.
3. Open Tools with Ctrl+J. Impact on `SaveAsync` shows `PlaceAsync` and its upstream callers. Select a field to inspect readers and writers. Each edge points from the changed symbol to a user. In Project graph the arrows point to dependencies.
4. Open `samples/Cpp/Counter.slnx` for a small header and implementation pair. This is an analysis fixture, not a buildable MSBuild project.

## Working with code

- Ctrl+P filters files. Edit multiple tabs, compare a draft with its last saved copy or the disk version, and press Ctrl+S to save the active file. Save conflicts preserve your edits. Export a text copy to recover a deleted file. Drafts live in memory. Closing the solution asks about unsaved files.
- External file changes trigger rescans. Ctrl+R explicitly reopens the solution. The status bar opens Diagnostics with failures and skipped items. Mixed line endings are read-only. Editor files are limited to 4 MiB.
- Git changes accepts two commit names, tags or branches. Leave the second blank for disk changes including untracked project sources. Select a file for a line diff. The highlighted members are derived from before and after source lines. Caller edges always use the live index. At most 150 changed files or about 16 MiB are loaded. Edits that have not been saved are under Compare edits.
- Export graphs as SVG or PNG. SVG uses embedded HTML and is best viewed in a browser. Mermaid source is also available. Bookmarks and wiki notes stay in this Windows user profile. Move notes between checkouts with JSON or the app's marked Markdown format. Reattach an old note by selecting its destination, then Wiki notes → Attach here. Exports may contain code, notes and relative paths.
- The IDE action opens the saved file at a line with Rider, Visual Studio or VS Code. Select the executable on first use if needed.

## Analysis limits

Tree-sitter indexes C# and C/C++ source across projects inside the solution folder. The app reads project XML as data. It skips external links and generated Intermediate sources. Conditional MSBuild evaluation, generated code, .slnf, runtime dispatch, reflection, macros and overloads may be incomplete. Other languages are editor-only. Uncertain calls expose the site and candidates. Syntax diagnostics are approximate.

Optional Resolve calls uses the .NET 9 SDK and the bundled helper for the current file. C# uses Roslyn with the available runtime references and a combined source compilation. C++ also needs clangd.exe on PATH. It operates on a temporary source copy without project flags or compilation databases. Results are temporary and invalidated when sources change. This does not execute project builds.

## AI and external Codex Desktop

- No AI is needed to open, edit, index or export. Choose Disable AI, Codex or Ollama per project. Review the displayed question and every candidate or numbered snippet before sending. Comments, unsaved text, names and relative paths can be included. Search ranks up to 90 candidates. The answer can jump only to a candidate supplied by the app. Cancel before sending to keep the payload local.
- Codex uses a signed-in Codex CLI via a temporary read-only job. Check CLI login in Settings. Usage can count against your account. Ollama uses only the loopback endpoint on port 11434. Select an installed local model and check your server's own network settings.
- Ctrl+L copies location metadata and opens the external Codex Desktop app. Paste it into your chosen chat. To enable the optional MCP tools, run `codex mcp add slncanvas -- "C:\Tools\SlnCanvas\SlnCanvasMcp.exe"` with your actual installed path. The tools are `get_selection` and `reveal_member`. The handoff includes absolute paths, line numbers and symbol metadata, without source text. Clear it with the toolbar button. It expires after two hours.

## Build and verify

Windows x64 with Visual Studio C++ Build Tools, Rust stable MSVC, Node.js 24, Python 3.11+, Git, .NET SDK 9 and WebView2.

```powershell
npm ci
npm run release
dotnet build analysis -c Release -o target/release/analysis
python -m pip install playwright
./tools/release.ps1
python qa/smoke.py
python qa/layout.py
python qa/features.py
python qa/portable.py
python qa/local_ai.py
```

Build outputs and SHA-256 files go to `out`. The release script checks the two EXE versions, locked tests, Clippy, notices and archive contents. Use a clean checkout for signing with `-SignerThumbprint`. Source archives use an allowlist. The Windows workflow builds artifacts only.

### Updates

Portable launches make no update requests. Optionally run `./Install.ps1 -Repository cwjjang03/SlnCanvas` with the trusted public release repository to check at most daily via the Start menu shortcut. Add `-AutoUpdate` for verified signed releases. It requires the GitHub asset digest and the same trusted signing certificate for both versions and runnable components. Unsigned versions require manual installation. The publisher must provide a stable release tag such as `v0.6.0` and an asset named `SlnCanvas-win-x64.zip`. Remove the Start menu shortcut and the versioned folder under `%LOCALAPPDATA%\Programs\SlnCanvas` to uninstall. Preserve your separate user data if you intend to return.

## License

SlnCanvas is released under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.txt) for bundled dependencies.
