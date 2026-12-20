#[path = "../desktop.rs"]
#[allow(dead_code)]
mod desktop;
#[path = "../mcp.rs"]
mod mcp;

fn main() -> std::io::Result<()> {
    mcp::run()
}
