#![cfg_attr(not(test), windows_subsystem = "windows")]

mod ask;
mod cache;
mod cloud;
mod compile;
mod desktop;
mod document;
mod fonts;
mod mcp;
mod oauth;
mod solution;
mod symbols;
mod unreal;
mod update;
mod vault;
mod workspace;

use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use solution::Solution;
use std::{
    borrow::Cow,
    env, fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::ControlFlow,
    window::{Icon, Theme, WindowBuilder},
};
use wry::{
    DragDropEvent, NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows,
    http::Response,
};

fn app_dir() -> PathBuf {
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir)
        .join("SlnCanvas")
}

fn example() -> Result<PathBuf> {
    let base = app_dir().join("Example");
    let manifest: std::collections::BTreeMap<String, String> =
        serde_json::from_str(include_str!("../dist/demo.json"))?;
    for (file, content) in manifest {
        let path = base.join(file);
        if !path.exists() {
            fs::create_dir_all(path.parent().unwrap())?;
            fs::write(path, content)?;
        }
    }
    Ok(base.join("Orbit.sln"))
}

#[derive(Default)]
struct Backend {
    requests: ask::Requests,
    cloud: cloud::Cloud,
    updates: update::Updater,
    current: Mutex<Option<Arc<Solution>>>,
}

#[derive(Deserialize)]
struct Message {
    id: u64,
    cmd: String,
    #[serde(default)]
    args: Value,
}

fn string<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key].as_str().context("필수 인수 누락")
}

impl Backend {
    fn ai_project(&self, args: &Value) -> Result<String> {
        let current = self.current.lock().unwrap();
        let sln = current.as_ref().context("먼저 솔루션을 여세요.")?;
        ensure!(args["solution"] == sln.path, "솔루션이 변경되었습니다.");
        let p = args["project"]
            .as_u64()
            .and_then(|i| sln.projects.get(i as usize))
            .context("솔루션 프로젝트를 선택하세요.")?;
        Ok(cloud::project(&sln.path, &p.path))
    }
    fn handle(&self, cmd: &str, args: Value) -> Result<Value> {
        match cmd {
            "aiStatus" => ask::status(),
            "saveAsset" => workspace::write_asset(&args),
            "importNotes" => workspace::import_notes(),
            "version" => Ok(json!(env!("SLNCANVAS_VERSION"))),
            "updateInfo" => Ok(json!({
                "version": env!("SLNCANVAS_VERSION"),
                "auto": !cfg!(test) && env::var_os("SLNCANVAS_NO_UPDATE_CHECK").is_none()
            })),
            "licenses" => Ok(json!(concat!(
                include_str!("../LICENSE"),
                "\n",
                include_str!("../THIRD_PARTY_NOTICES.txt")
            ))),
            "checkUpdate" => self.updates.check(),
            "downloadUpdate" => self.updates.download(string(&args, "version")?),
            "applyUpdate" => {
                let model = self.current.lock().unwrap();
                self.updates.apply(
                    string(&args, "version")?,
                    model.as_ref().map(|s| s.path.as_str()),
                )
            }
            "account" => {
                let project = if args["solution"].is_string()
                    || args["op"] == "bind"
                    || args["op"] == "unbind"
                {
                    self.ai_project(&args)?
                } else {
                    String::new()
                };
                self.cloud.account(&args, &project)
            }
            "cloudStart" => {
                let project = self.ai_project(&args)?;
                self.requests.cancel();
                self.cloud.start(args, project)
            }
            "cloudPoll" => self.cloud.poll(&args),
            "ask" => {
                self.cloud.cancel();
                self.requests.run(&args)
            }
            "cancelAsk" => {
                self.requests.cancel();
                self.cloud.cancel();
                Ok(Value::Null)
            }
            "startup" => Ok(json!(env::args_os().nth(1).map(PathBuf::from))),
            "blueprint" => Ok(serde_json::to_value(symbols::blueprint(
                string(&args, "file")?,
                string(&args, "text")?,
                string(&args, "name")?,
                args["line"].as_u64().context("함수 위치 누락")? as usize,
                args["column"].as_u64().map(|c| c as usize),
            )?)?),
            "fonts" => Ok(json!(fonts::installed())),
            "pick" => Ok(json!(
                rfd::FileDialog::new()
                    .add_filter("Visual Studio 솔루션", &["sln", "slnx"])
                    .pick_file()
            )),
            "open" => {
                self.cloud.cancel();
                let path = match args["path"].as_str() {
                    Some(s) => PathBuf::from(s),
                    None => example()?,
                };
                let mut model = Solution::open(&path)?;
                model.engine = unreal::Engine::discover(&model);
                let mut out = serde_json::to_value(&model)?;
                out["engine"] = json!(model.engine.as_ref().map(|e| e.info()));
                out["stamp"] = json!(model.stamp().to_string());
                out["example"] = json!(model.root == app_dir().join("Example"));
                *self.current.lock().unwrap() = Some(Arc::new(model));
                Ok(out)
            }
            "read" | "save" | "poll" => {
                let model = self.current.lock().unwrap();
                let sln = model.as_ref().context("솔루션을 먼저 여세요.")?;
                ensure!(
                    args["solution"] == sln.path,
                    "열려 있는 솔루션이 바뀌었습니다."
                );
                let project = args["project"].as_u64().context("프로젝트를 선택하세요.")? as usize;
                let file = string(&args, "file")?;
                let path = if file.starts_with(unreal::PREFIX) {
                    ensure!(cmd != "save", "엔진 소스는 읽기 전용입니다.");
                    ensure!(project == sln.projects.len(), "잘못된 엔진 프로젝트입니다.");
                    sln.engine
                        .as_ref()
                        .context("엔진 연결이 필요합니다.")?
                        .path(file)?
                } else {
                    sln.file(project, file)?
                };
                let doc = if cmd != "save" {
                    document::read(&path)?
                } else {
                    document::save(&path, string(&args, "hash")?, string(&args, "text")?)?
                };
                if cmd == "poll" && args["hash"] == doc.hash {
                    return Ok(Value::Null);
                }
                Ok(serde_json::to_value(doc)?)
            }
            "export" => {
                let name = string(&args, "name")?;
                let file = Path::new(name).with_extension("mmd");
                let Some(p) = rfd::FileDialog::new()
                    .add_filter("Mermaid", &["mmd"])
                    .set_file_name(file.file_name().unwrap().to_string_lossy())
                    .save_file()
                else {
                    return Ok(Value::Null);
                };
                ensure!(
                    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("mmd")),
                    ".mmd 확장자로 저장하세요."
                );
                fs::write(&p, string(&args, "source")?)?;
                Ok(json!(p))
            }
            "engineSearch" | "engineLookup" | "engineUnits" | "chooseEngine" | "modules"
            | "projectText" | "index" | "scan" | "changes" | "ide" | "semantic" => {
                let model = self
                    .current
                    .lock()
                    .unwrap()
                    .clone()
                    .context("솔루션 없음")?;
                ensure!(args["solution"] == model.path, "다른 솔루션입니다.");
                match cmd {
                    "chooseEngine" => unreal::Engine::choose(&model),
                    "engineSearch" | "engineLookup" | "engineUnits" => model
                        .engine
                        .as_ref()
                        .context("엔진 연결이 필요합니다.")?
                        .query(cmd, &args),
                    "modules" => unreal::modules(&model, &args),
                    "projectText" => unreal::project_text(&model, &args),
                    "index" => symbols::index(&model),
                    "changes" => workspace::changes(&model, &args),
                    "ide" => workspace::ide(&model, &args),
                    "semantic" => workspace::semantic(&model, &args),
                    _ => {
                        let mut next = Solution::open(Path::new(&model.path))?;
                        next.engine = model.engine.clone();
                        let stamp = next.stamp().to_string();
                        if args["stamp"] == stamp {
                            return Ok(Value::Null);
                        }
                        let mut out = serde_json::to_value(&next)?;
                        out["engine"] = json!(next.engine.as_ref().map(|e| e.info()));
                        out["stamp"] = json!(stamp);
                        out["example"] = json!(next.root == app_dir().join("Example"));
                        let mut guard = self.current.lock().unwrap();
                        if guard.as_ref().is_none_or(|m| !Arc::ptr_eq(m, &model)) {
                            return Ok(Value::Null);
                        }
                        *guard = Some(Arc::new(next));
                        Ok(out)
                    }
                }
            }
            "parse" => Ok(serde_json::to_value(symbols::editor_parse(
                string(&args, "file")?,
                string(&args, "text")?,
            )?)?),
            "desktop" => {
                let state = self.current.lock().unwrap();
                let model = state.as_ref().context("솔루션 없음")?;
                ensure!(args["solution"] == model.path, "다른 솔루션입니다.");
                let session = desktop::publish(args)?;
                desktop::activate()?;
                Ok(session)
            }
            "inbox" => Ok(desktop::pending(
                string(&args, "session")?,
                string(&args, "last")?,
            )),
            "unshare" => {
                desktop::close();
                Ok(Value::Null)
            }
            _ => bail!("알 수 없는 작업입니다."),
        }
    }
}

fn assets(path: &str) -> Response<Cow<'static, [u8]>> {
    let (mime, contents): (&str, &[u8]) = match path {
        "/" | "/index.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../ui/index.html"),
        ),
        "/app.js" => ("text/javascript", include_bytes!("../dist/app.js")),
        "/elk.js" => (
            "text/javascript",
            include_bytes!("../node_modules/elkjs/lib/elk-worker.min.js"),
        ),
        "/mermaid.js" => (
            "text/javascript",
            include_bytes!("../node_modules/mermaid/dist/mermaid.min.js"),
        ),
        "/app.css" => ("text/css", include_bytes!("../dist/app.css")),
        "/mark.svg" => ("image/svg+xml", include_bytes!("../ui/mark.svg")),
        _ => {
            return Response::builder()
                .status(404)
                .body(Cow::Borrowed(&[][..]))
                .unwrap();
        }
    };
    Response::builder().header("Content-Type",mime).header("Cache-Control","no-store")
        .header("Content-Security-Policy","default-src 'none'; img-src 'self' data:; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; frame-src 'none'; object-src 'none'")
        .body(Cow::Borrowed(contents)).unwrap()
}

enum Ui {
    Theme(Theme),
    Eval(String),
    Quit,
}

// On hosted CI a desktop session for WebView2 is not always available.
// The test binary serves the same embedded assets and backend over private pipes.
#[cfg(test)]
#[test]
#[ignore = "launched by the headless Playwright suite"]
fn playwright_bridge() -> Result<()> {
    use base64::prelude::*;
    use std::io::{self, BufRead, Write};
    let backend = Backend::default();
    let solution = env::var_os("SLNCANVAS_QA_SOLUTION").context("QA fixture required")?;
    let mut stdout = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let message: Message = serde_json::from_str(&line?)?;
        let result = match message.cmd.as_str() {
            "startup" => Ok(json!(PathBuf::from(&solution))),
            "asset" => {
                let response = assets(message.args.as_str().context("Expected asset path")?);
                let headers = response
                    .headers()
                    .iter()
                    .filter_map(|(key, value)| Some((key.as_str(), value.to_str().ok()?)))
                    .collect::<std::collections::BTreeMap<_, _>>();
                Ok(
                    json!({"headers":headers,"status":response.status().as_u16(),
                    "data":BASE64_STANDARD.encode(response.body())}),
                )
            }
            "pick" | "chooseEngine" | "desktop" | "ide" | "saveAsset" | "export"
            | "importNotes" | "applyUpdate" | "downloadUpdate" => {
                bail!("Unexpected native dialog or launch during headless test")
            }
            cmd => backend.handle(cmd, message.args),
        };
        let response = match result {
            Ok(value) => json!({"id":message.id,"result":value}),
            Err(e) => json!({"id":message.id,"error":format!("{e:#}")}),
        };
        writeln!(stdout, "SLN_REPLY {response}")?;
        stdout.flush()?;
    }
    Ok(())
}

fn launch() -> Result<()> {
    let event_loop = tao::event_loop::EventLoopBuilder::<Ui>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let drop_proxy = proxy.clone();
    let state = Arc::new(Backend::default());
    let backend = state.clone();
    let icon = Icon::from_rgba(include_bytes!("../dist/icon.rgba").to_vec(), 64, 64).ok();
    let window = WindowBuilder::new()
        .with_title("SlnCanvas")
        .with_theme(Some(Theme::Dark))
        .with_window_icon(icon)
        .with_inner_size(LogicalSize::new(1500., 930.))
        .with_min_inner_size(LogicalSize::new(880., 590.))
        .build(&event_loop)?;
    if let Some(monitor) = window.current_monitor() {
        let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
        if size.width < 1510. || size.height < 1020. {
            window.set_maximized(true);
        }
    }
    let mut ctx = WebContext::new(Some(app_dir().join("WebView")));
    let webview = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_custom_protocol("slngraph".into(), |_, req| assets(req.uri().path()))
        .with_https_scheme(true)
        .with_background_color((30, 30, 30, 255))
        .with_hotkeys_zoom(false)
        .with_browser_accelerator_keys(false)
        .with_devtools(false)
        .with_navigation_handler(|url| {
            url == "https://slngraph.localhost/" || url == "slngraph://localhost/"
        })
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_drag_drop_handler(move |evt| {
            if let DragDropEvent::Drop { paths, .. } = evt
                && let Some(p) = paths.iter().find(|p| {
                    p.extension().is_some_and(|s| {
                        s.eq_ignore_ascii_case("sln") || s.eq_ignore_ascii_case("slnx")
                    })
                })
            {
                let _ = drop_proxy
                    .send_event(Ui::Eval(format!("window.onSolutionDrop?.({})", json!(p))));
            }
            true
        })
        .with_ipc_handler(move |req| {
            let Ok(m) = serde_json::from_str::<Message>(req.body()) else {
                return;
            };
            if m.cmd == "theme" {
                let theme = if m.args["light"] == true {
                    Theme::Light
                } else {
                    Theme::Dark
                };
                let _ = proxy.send_event(Ui::Theme(theme));
                return;
            }
            if m.cmd == "quit" {
                let _ = proxy.send_event(Ui::Quit);
                return;
            }
            let tx = proxy.clone();
            let service = backend.clone();
            thread::spawn(move || {
                let result = service.handle(&m.cmd, m.args);
                let response = match result {
                    Ok(value) => json!({"id":m.id,"result":value}),
                    Err(e) => json!({"id":m.id,"error":format!("{e:#}")}),
                };
                let _ = tx.send_event(Ui::Eval(format!("window.receive({response})")));
            });
        })
        .with_url("slngraph://localhost/")
        .build(&window)?;
    event_loop.run(move|event,_,flow|{
        *flow=ControlFlow::Wait;
        let _keep_alive=(&ctx,&window);
        match event{
            Event::UserEvent(Ui::Theme(theme))=>window.set_theme(Some(theme)),
            Event::UserEvent(Ui::Eval(js))=>{let _=webview.evaluate_script(&js);}
            Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>{
                let _=webview.evaluate_script("window.closeApp ? window.closeApp() : window.ipc.postMessage('{\"id\":0,\"cmd\":\"quit\"}')");
            }
            Event::UserEvent(Ui::Quit)=>{
                state.requests.cancel();state.cloud.shutdown();
                desktop::close();
                *flow=ControlFlow::Exit;
            }
            _=>()
        }
    })
}

fn main() {
    if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp")) {
        let _ = mcp::run();
        return;
    }
    if let Err(err) = launch() {
        rfd::MessageDialog::new()
            .set_title("SlnCanvas")
            .set_description(format!(
                "시작 실패 · {err:#}\nMicrosoft Edge WebView2 런타임을 확인하세요."
            ))
            .set_level(rfd::MessageLevel::Error)
            .show();
    }
}
