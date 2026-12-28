# Contributing

Read the Windows build steps in README.md. Keep changes focused and include a small public reproduction under samples or qa. Use generated fixtures for edits and external modification tests. Keep local solution names, private source, terminal logs and user paths out of screenshots and reports.

Run cargo fmt, npm run build, the locked Rust tests, Clippy and the relevant Windows tests. Check both the 900 × 600 layout and a normal window. For an indexing change, include an ambiguous call and a cross-project example. For AI changes, use qa/local_ai.py and qa/accounts.py without a live account. The account suite needs the headless test bridge and cryptography. Its mock issuer and streaming endpoint are available only in the Rust test build.

Describe what changed, how to reproduce it and which tests ran. Include limitations and platform requirements. Contributions must be yours to share.

The Python tests launch the native WebView2 app by default. On GitHub-hosted Windows runners the same tests use headless Chromium and a test-only Rust binary. It serves the embedded assets and dispatches app requests over standard input and output. The bridge is excluded from release binaries. Run the native tests on Windows for changes involving window management, WebView2 or native dialogs.
