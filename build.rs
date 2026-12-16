fn main() {
    println!("cargo:rerun-if-changed=dist/app.ico");
    winresource::WindowsResource::new()
        .set_icon("dist/app.ico")
        .set("FileDescription", "SlnCanvas")
        .set("ProductName", "SlnCanvas")
        .compile()
        .expect("Run npm run build first");
}
