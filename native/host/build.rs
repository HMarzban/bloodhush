fn main() {
    println!("cargo:rerun-if-changed=include/lede_host.h");
    println!("cargo:rerun-if-changed=objc/macos_internal.h");
    println!("cargo:rerun-if-changed=objc/macos_ui.m");
    println!("cargo:rerun-if-changed=objc/macos_audio.m");
    println!("cargo:rerun-if-changed=objc/macos_paste.m");

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" {
        let mut build = cc::Build::new();
        build
            .file("objc/macos_ui.m")
            .file("objc/macos_audio.m")
            .file("objc/macos_paste.m")
            .flag("-fobjc-arc")
            .flag("-Wall")
            .flag("-Wextra")
            .flag("-Wno-unused-parameter");
        if std::env::var_os("MACOSX_DEPLOYMENT_TARGET").is_none() {
            build.flag("-mmacosx-version-min=15.0");
        }
        build.compile("lede_macos_ui");

        for fw in [
            "Cocoa",
            "WebKit",
            "CoreGraphics",
            "ApplicationServices",
            "AVFoundation",
            "CoreAudio",
            "AudioToolbox",
            "CoreFoundation",
            "QuartzCore",
            "Carbon",
            "ServiceManagement",
            "UniformTypeIdentifiers",
            "CoreMedia",
        ] {
            println!("cargo:rustc-link-lib=framework={fw}");
        }
    }

    if target_os == "linux" {
        build_linux();
    }
}

/// The C files of the Linux app. pkg-config gives the folders of the headers and nothing else: no library is linked, the app
/// looks GTK and WebKitGTK up when it opens its window.
fn build_linux() {
    println!("cargo:rerun-if-changed=csrc");
    let asked = std::process::Command::new(std::env::var("PKG_CONFIG").unwrap_or("pkg-config".into()))
        .args(["--cflags-only-I", "webkit2gtk-4.1", "gtk+-3.0", "gio-2.0"])
        .output();
    let Some(flags) = asked.ok().filter(|out| out.status.success()) else {
        panic!("The headers of GTK 3 and WebKitGTK 4.1 are missing. Ubuntu and Debian: sudo apt install pkg-config libwebkit2gtk-4.1-dev");
    };
    let mut build = cc::Build::new();
    build.std("gnu11").flag("-Wall").flag("-Wextra").warnings(false);
    for folder in String::from_utf8_lossy(&flags.stdout).split_whitespace().filter_map(|f| f.strip_prefix("-I")) {
        build.flag("-isystem").flag(folder);
    }
    for file in ["csrc/linux_ui.c", "csrc/linux_input.c", "csrc/linux_wl_clip.c", "csrc/linux_tray.c"] {
        if std::path::Path::new(file).exists() {
            build.file(file);
        }
    }
    build.compile("lede_linux_ui");
}
