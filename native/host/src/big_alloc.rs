//! Large Rust buffers get their own pages on macOS, so that freeing one gives its memory back.
//!
//! The system allocator keeps freed blocks for reuse, and from about 3 MiB up only for the same size again. A speech
//! pass allocates buffers sized by the length of the audio, so nearly every sentence left another set of dead blocks
//! behind: a 27 s dictation ended at 326 MiB resident with 60 MiB in use. `malloc_zone_pressure_relief` returns
//! nothing for them (macOS 27.3). Mapped directly, the same dictation ends at 95 MiB, at the same speed: the engine's
//! own pool (`tinyasr`'s `pool.rs`) reuses the buffers inside a pass, so few mappings are made.
//!
//! The limit is low because many threads write a recording, and each frees blocks of 64 to 256 KiB: with a limit of
//! 256 KiB the app kept 224 MB after 22 minutes of sound, with 64 KiB 156 MB. A dictation costs 2% more processor time
//! for that and has 16 MB less. 32 KiB saved 20 MB more and cost 4%.
//!
//! Other systems keep the default allocator: glibc and Windows already map large blocks and unmap them when freed.

use core::ffi::c_void;
use std::alloc::{GlobalAlloc, Layout, System};

/// Blocks of this many bytes and more are mapped.
const BIG: usize = 64 * 1024;
/// The smallest page size of a Mac (Intel): what `mmap` aligns to at least.
const PAGE: usize = 4096;

const PROT_READ_WRITE: i32 = 0x01 | 0x02;
const MAP_PRIVATE_ANON: i32 = 0x0002 | 0x1000;

unsafe extern "C" {
    fn mmap(addr: *mut c_void, len: usize, prot: i32, flags: i32, fd: i32, offset: i64) -> *mut c_void;
    fn munmap(addr: *mut c_void, len: usize) -> i32;
}

pub struct BigAlloc;

#[global_allocator]
static GLOBAL: BigAlloc = BigAlloc;

/// Decided from the layout alone, so `dealloc` takes the same way as the `alloc` before it.
fn mapped(l: &Layout) -> bool {
    l.size() >= BIG && l.align() <= PAGE
}

/// Fresh zeroed pages, or null.
fn map(len: usize) -> *mut u8 {
    // SAFETY: a new anonymous mapping at an address the kernel picks; touches no existing memory.
    let p = unsafe { mmap(core::ptr::null_mut(), len, PROT_READ_WRITE, MAP_PRIVATE_ANON, -1, 0) };
    if p as isize == -1 { core::ptr::null_mut() } else { p.cast() }
}

// SAFETY: every block comes from `mmap` or from `System`, chosen by `mapped` from its layout, which the caller must pass
// again unchanged to `dealloc` and `realloc`; both give blocks of at least the size and alignment asked for.
unsafe impl GlobalAlloc for BigAlloc {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        if mapped(&l) { map(l.size()) } else { unsafe { System.alloc(l) } }
    }

    unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 {
        if mapped(&l) { map(l.size()) } else { unsafe { System.alloc_zeroed(l) } }
    }

    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        if mapped(&l) {
            unsafe { munmap(p.cast(), l.size()) };
        } else {
            unsafe { System.dealloc(p, l) }
        }
    }

    unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
        // SAFETY: the caller guarantees `size` is not zero and does not overflow when rounded up to the alignment.
        let new = unsafe { Layout::from_size_align_unchecked(size, l.align()) };
        if !mapped(&l) && !mapped(&new) {
            return unsafe { System.realloc(p, l, size) };
        }
        let q = unsafe { self.alloc(new) };
        if !q.is_null() {
            unsafe {
                core::ptr::copy_nonoverlapping(p, q, l.size().min(size));
                self.dealloc(p, l);
            }
        }
        q
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `struct rusage_info_v0` (sys/resource.h).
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

    /// Memory this process is charged for (bytes).
    fn footprint() -> u64 {
        let mut r = RusageInfoV0::default();
        // SAFETY: flavor 0 (RUSAGE_INFO_V0) writes one `rusage_info_v0`.
        assert_eq!(unsafe { proc_pid_rusage(std::process::id() as i32, 0, &mut r) }, 0);
        r.phys_footprint
    }

    /// Buffers keep their contents as they grow and shrink across the size where mapping starts.
    #[test]
    fn contents_survive_every_way_across_the_threshold() {
        let mut v: Vec<u32> = Vec::new();
        for i in 0..(3 * BIG / 4) as u32 {
            v.push(i);
        }
        assert!(v.iter().enumerate().all(|(i, &x)| x == i as u32));
        v.truncate(1000);
        v.shrink_to_fit();
        assert!(v.len() == 1000 && v.iter().enumerate().all(|(i, &x)| x == i as u32));
        for n in [BIG - 1, BIG, BIG + 1] {
            assert!(vec![0u8; n].iter().all(|&b| b == 0), "{n} zeroed bytes");
        }
    }

    /// The point of it all: a big buffer's memory leaves the process as soon as it is freed. (128 MiB, so that what the
    /// other tests allocate meanwhile does not matter.)
    #[test]
    fn freed_big_buffers_leave_the_process() {
        const MIB: u64 = 1 << 20;
        let before = footprint();
        let v = vec![1u8; 128 << 20];
        assert!(footprint() > before + 100 * MIB && v[v.len() - 1] == 1);
        drop(v);
        assert!(footprint() < before + 50 * MIB, "{} MiB kept", (footprint() - before) / MIB);
    }

    /// Alignments above a page are the system allocator's.
    #[test]
    fn big_alignments_hold() {
        for align in [64, PAGE, 4 * PAGE, 64 * PAGE] {
            let l = Layout::from_size_align(2 * BIG, align).unwrap();
            // SAFETY: a valid layout of non-zero size, freed with the same layout.
            unsafe {
                let p = std::alloc::alloc(l);
                assert!(!p.is_null() && p as usize % align == 0, "align {align}");
                std::alloc::dealloc(p, l);
            }
        }
    }
}
