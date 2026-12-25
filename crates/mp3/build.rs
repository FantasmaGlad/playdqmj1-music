fn main() {
    println!("cargo::rerun-if-changed=libc");
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("wasm32") {
        cc::Build::new().file("libc/libc.c").compile("music_libc");
    }
}
