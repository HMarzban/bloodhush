//! `bloodhush.com`: the door for a terminal.
//!
//! `bloodhush.exe` is a program with windows, so a terminal does not wait for it and shows nothing of what it prints.
//! When somebody types `bloodhush --doctor`, Windows prefers the name that ends in `.com`, which is this small program:
//! it starts `bloodhush.exe` beside it with the same words, waits, and gives back its exit code.
//! Without words it opens the app and leaves the terminal free.
#![deny(warnings)]

use std::os::windows::process::CommandExt;
use std::process::{Command, ExitCode};

const DETACHED_PROCESS: u32 = 8;

fn main() -> ExitCode {
    let exe = std::env::current_exe().unwrap_or_default().with_extension("exe");
    let words: Vec<_> = std::env::args_os().skip(1).collect();
    let mut app = Command::new(&exe);
    let ended = if words.is_empty() {
        app.creation_flags(DETACHED_PROCESS).spawn().map(|_| 0)
    } else {
        app.args(&words).status().map(|s| s.code().unwrap_or(1))
    };
    match ended {
        Ok(code) => std::process::exit(code),
        Err(e) => {
            eprintln!("{} does not start: {e}", exe.display());
            ExitCode::FAILURE
        }
    }
}
