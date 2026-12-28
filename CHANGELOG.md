# 1.3.4

This release includes the sign-in, streaming and project settings work for 1.3.2 through 1.3.4.

- Sign in with ChatGPT in the system browser, switch accounts and workspaces, refresh sessions, or sign out. Windows protects local credentials.
- Search the graph, explain code and investigate changes with streamed Responses API results. Every request has a review step. Stop an answer in progress or follow validated evidence to code.
- Choose models and permissions per project. See local request and token totals and open the provider's usage page. A separate API key profile is optional.
- Codex Desktop handoff, MCP, Codex CLI, Ollama and offline navigation remain available.

# 1.3.1

- Consolidated file tabs, context controls, and symbol search. Long filenames keep their extensions visible.
- Added F11 focus mode and branch shortcuts in the flow view. Selected paths now share a distinct highlight from edge to node.
- Reorganized simulation inputs and steps to leave more room for the graph on small screens.

# 1.3.0

- Trace hypothetical branches, loops and variable changes from the flow graph. Save scenarios, search nodes and navigate with the minimap.
- Follow Unreal timers, delegates, RPCs, replication callbacks and references from copied Blueprint nodes.
- Explore project systems by module and folder, pin favorites and drill down to code. Review dependency changes alongside Git diffs.
- Cache saved source analysis and engine header types, page through engine results and search call candidates.
- Inspect Roslyn and clangd diagnostics, preview symbol renames in editable tabs and complete project symbols.
- Investigate changes and execution paths locally or submit reviewed evidence to the configured AI provider.

# 0.8.0

- Browse a locally installed Unreal Engine and plugin sources read only. Detect the engine from the project or select it manually.
- Navigate between declarations, overrides, base types, implementers, included headers and C++ implementations. Inspect callers, member pointers and variable access beside the editor.
- Explore a focused module map from Build.cs rules or follow project references and static calls in other solutions.
- Add headless checks with a self-contained, synthetic engine fixture.

# 0.7.1

- Highlight double-clicked code in the editor and Flow diagram, with a distinct mark for other matches.
- Press F12 to navigate to a function definition, including C++ implementations. Ambiguous calls open a candidate list. Alt+Left returns to the original call.
- Track method name positions separately from declaration lines for attributes, multiline signatures and same-line overloads.

# 0.7.0

- Windows update checks now use the system PowerShell modules even when launched from a PowerShell 7 environment. If build 0.7.0.5 reports a missing cmdlet during installation, download the latest EXE once.

- Run one Windows executable with built-in MCP mode, analyzer helper and third-party notices.
- Check for GitHub releases on startup, every five minutes or on demand. Approve an update to verify the download, handle unsaved edits and restart with the open solution.
- Publish checked Windows builds from main with a unique fourth version component.

# 0.6.0 preview

- Added solution-wide navigation, receiver-aware links, ambiguous call candidates, transitive impact and project views.
- Added SLNX import, partial-file diagnostics, automatic reindexing, multiple editor tabs, disk comparison and Git change graphs.
- Added optional Roslyn and clangd lookups, external IDE launch, graph export, bookmarks and portable notes.
- Added AI previews, per-project settings, Ollama, English interface options and Windows release checks.
