fn main() {
    println!("cargo:rerun-if-changed=dist/app.ico");
    println!("cargo:rerun-if-env-changed=SLNCANVAS_BUILD");
    let build = std::env::var("SLNCANVAS_BUILD").unwrap_or_else(|_| "0".into());
    let build: u16 = build.parse().expect("Invalid Windows build number");
    let version = format!("{}.{build}", env!("CARGO_PKG_VERSION"));
    let number = version.split('.').fold(0u64, |n, part| {
        (n << 16) | u64::from(part.parse::<u16>().unwrap())
    });
    println!("cargo:rustc-env=SLNCANVAS_VERSION={version}");
    println!("cargo:rustc-check-cfg=cfg(bundled_analyzer)");
    let helper = "target/release/analysis/Sln.Semantics.dll";
    println!("cargo:rerun-if-changed={helper}");
    if std::path::Path::new(helper).exists() {
        println!("cargo:rustc-cfg=bundled_analyzer");
    }
    winresource::WindowsResource::new()
        .set("FileVersion", &version)
        .set("ProductVersion", &version)
        .set_version_info(winresource::VersionInfo::FILEVERSION, number)
        .set_version_info(winresource::VersionInfo::PRODUCTVERSION, number)
        .set_icon("dist/app.ico")
        .set("FileDescription", "SlnCanvas")
        .set("ProductName", "SlnCanvas")
        .compile()
        .expect("Run npm run build first");
}
