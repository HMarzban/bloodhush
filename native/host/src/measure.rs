//! What the receipt shows about this computer. Each value is read from the system at the moment somebody asks; 0 or an
//! empty name means that the system did not say, and then the receipt leaves the value out.

/// Memory of this process in bytes, the way the system itself shows it: macOS "Memory" in Activity Monitor, Linux resident
/// memory, Windows the working set. The processes of the system that draw the pages are not in it.
#[cfg(target_os = "macos")]
pub fn memory_bytes() -> u64 {
    /// `struct rusage_info_v0` (sys/resource.h)
    #[repr(C)]
    #[derive(Default)]
    struct RusageInfoV0 {
        uuid: [u8; 16],
        user_system_wakeups_pageins_wired: [u64; 6],
        resident_size: u64,
        phys_footprint: u64,
        start_exit_abstime: [u64; 2],
    }
    unsafe extern "C" {
        fn proc_pid_rusage(pid: i32, flavor: i32, buffer: *mut RusageInfoV0) -> i32;
    }
    let mut r = RusageInfoV0::default();
    // SAFETY: flavor 0 (RUSAGE_INFO_V0) writes one `rusage_info_v0`.
    if unsafe { proc_pid_rusage(std::process::id() as i32, 0, &mut r) } == 0 { r.phys_footprint } else { 0 }
}

#[cfg(target_os = "linux")]
pub fn memory_bytes() -> u64 {
    let text = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let kib = text.lines().find_map(|l| l.strip_prefix("VmRSS:")).and_then(|v| v.trim().trim_end_matches("kB").trim().parse::<u64>().ok());
    kib.unwrap_or(0) * 1024
}

#[cfg(target_os = "windows")]
pub fn memory_bytes() -> u64 {
    /// `PROCESS_MEMORY_COUNTERS` (psapi.h)
    #[repr(C)]
    #[derive(Default)]
    struct Counters {
        cb: u32,
        page_faults: u32,
        peak_working_set: usize,
        working_set: usize,
        quotas: [usize; 4],
        pagefile: usize,
        peak_pagefile: usize,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn K32GetProcessMemoryInfo(process: *mut core::ffi::c_void, counters: *mut Counters, cb: u32) -> i32;
        fn GetCurrentProcess() -> *mut core::ffi::c_void;
    }
    let cb = size_of::<Counters>() as u32;
    let mut c = Counters { cb, ..Default::default() };
    // SAFETY: writes one `Counters` of the size it is told.
    if unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, cb) } != 0 { c.working_set as u64 } else { 0 }
}

/// Time that all processor cores together have worked for this process, in microseconds.
#[cfg(unix)]
pub fn processor_time_us() -> u64 {
    #[cfg(target_os = "macos")]
    const CLOCK_PROCESS_CPUTIME_ID: i32 = 12;
    #[cfg(not(target_os = "macos"))]
    const CLOCK_PROCESS_CPUTIME_ID: i32 = 2;
    unsafe extern "C" {
        fn clock_gettime(clock: i32, out: *mut [i64; 2]) -> i32;
    }
    let mut t = [0i64; 2]; // `struct timespec` on every 64-bit system: seconds, nanoseconds
    // SAFETY: writes one `timespec`.
    if unsafe { clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &mut t) } == 0 { t[0] as u64 * 1_000_000 + t[1] as u64 / 1_000 } else { 0 }
}

#[cfg(target_os = "windows")]
pub fn processor_time_us() -> u64 {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetProcessTimes(process: *mut core::ffi::c_void, made: *mut u64, ended: *mut u64, kernel: *mut u64, user: *mut u64) -> i32;
        fn GetCurrentProcess() -> *mut core::ffi::c_void;
    }
    let (mut made, mut ended, mut kernel, mut user) = (0u64, 0u64, 0u64, 0u64);
    // SAFETY: a `FILETIME` is two u32, low half first: one u64 on a little-endian system. Counted in 100 ns.
    if unsafe { GetProcessTimes(GetCurrentProcess(), &mut made, &mut ended, &mut kernel, &mut user) } != 0 { (kernel + user) / 10 } else { 0 }
}

/// The name of the processor, as its maker wrote it: "Apple M5 Max". Empty when the system does not say, as Linux on ARM.
#[cfg(target_os = "macos")]
pub fn processor_name() -> String {
    unsafe extern "C" {
        fn sysctlbyname(name: *const core::ffi::c_char, out: *mut u8, len: *mut usize, new: *const u8, new_len: usize) -> i32;
    }
    let mut buf = [0u8; 128];
    let mut len = buf.len();
    // SAFETY: writes at most `len` bytes and says how many.
    let rc = unsafe { sysctlbyname(c"machdep.cpu.brand_string".as_ptr(), buf.as_mut_ptr(), &mut len, core::ptr::null(), 0) };
    if rc == 0 { tidy(&String::from_utf8_lossy(&buf[..len])) } else { String::new() }
}

#[cfg(target_os = "linux")]
pub fn processor_name() -> String {
    let text = std::fs::read_to_string("/proc/cpuinfo").unwrap_or_default();
    text.lines().find(|l| l.starts_with("model name")).and_then(|l| l.split_once(':')).map(|(_, v)| tidy(v)).unwrap_or_default()
}

#[cfg(target_os = "windows")]
pub fn processor_name() -> String {
    use windows::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW};
    use windows::core::w;
    let mut buf = [0u16; 128];
    let mut bytes = size_of_val(&buf) as u32;
    // SAFETY: writes at most `bytes` into `buf`.
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"),
            w!("ProcessorNameString"),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
    };
    let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
    if rc.is_ok() { tidy(&String::from_utf16_lossy(&buf[..end])) } else { String::new() }
}

/// "Intel(R) Core(TM) i7-8550U CPU @ 1.80GHz" is "Intel Core i7-8550U".
fn tidy(name: &str) -> String {
    let plain = name.trim_end_matches('\0').replace("(R)", "").replace("(TM)", "").replace("(tm)", "");
    let plain = plain.split(" @ ").next().unwrap_or("").replace(" CPU", "");
    plain.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The size of this app on the disk: the bundle on a Mac, elsewhere the program and the `ui` folder beside it.
pub fn app_bytes() -> u64 {
    let Ok(exe) = std::env::current_exe().and_then(|p| p.canonicalize()) else { return 0 };
    if let Some(bundle) = exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")) {
        return folder_bytes(bundle);
    }
    let program = std::fs::metadata(&exe).map_or(0, |m| m.len());
    program + exe.parent().map_or(0, |dir| folder_bytes(&dir.join("ui")))
}

/// All files below `dir`. Links are not followed.
fn folder_bytes(dir: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries.flatten().map(|e| match e.metadata() {
        Ok(m) if m.is_dir() => folder_bytes(&e.path()),
        Ok(m) => m.len(),
        Err(_) => 0,
    }).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_system_says_what_this_program_uses() {
        let t = processor_time_us();
        assert!(t > 0 && memory_bytes() > 1 << 20, "{t} us, {} bytes", memory_bytes());
        let began = std::time::Instant::now();
        let mut n = 1u64;
        while began.elapsed().as_millis() < 60 {
            n = std::hint::black_box(n.wrapping_mul(3));
        }
        // On a busy computer the 60 ms are not all ours
        assert!(processor_time_us() > t + 5_000, "{} us more", processor_time_us() - t);
        assert!(app_bytes() > 1 << 20);
    }

    #[test]
    fn a_processor_has_its_name_without_marks_and_clock() {
        assert_eq!(tidy("Intel(R) Core(TM) i7-8550U CPU @ 1.80GHz\0"), "Intel Core i7-8550U");
        assert_eq!(tidy(" AMD Ryzen 7 5800X 8-Core Processor   "), "AMD Ryzen 7 5800X 8-Core Processor");
        #[cfg(target_os = "macos")]
        assert!(processor_name().starts_with("Apple ") || processor_name().starts_with("Intel "));
    }
}
