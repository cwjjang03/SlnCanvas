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
