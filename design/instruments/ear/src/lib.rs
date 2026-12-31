//! TinyASR for the browser. The engine's own C functions (include/tinyasr.h) are exported as they are, with
//! `tinylid_alloc` / `tinylid_dealloc` for memory; all this crate adds is the clock, which wasm does not have.

// Not used by name: linking it is what exports its C functions.
extern crate tinyasr;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// Monotonic seconds, from the page (`performance.now() / 1000`).
    safe fn now() -> f64;
}

extern "C" fn clock() -> f64 {
    now()
}

/// The clock to hand to `tinyasr_session_new`.
#[unsafe(no_mangle)]
pub extern "C" fn ear_clock() -> extern "C" fn() -> f64 {
    clock
}
