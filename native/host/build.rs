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
}
