// Changed by the Bloodhush authors, 2026. See NOTICE.
//! Reuse of the big temporary buffers of a pass. A pass allocates and frees hundreds of buffers of 16 KiB to a few MiB;
//! allocators hand such sizes back to the system at once (Android: every use then faults its pages in again, ~15% of
//! the time of a pass on a phone), so they are kept here instead: `zeros` / `copy` take one, `give` returns it. At most
//! `CAP` values are kept, and none after the outermost call returns (`clear`): memory at rest is unchanged.
//! Which buffer a caller gets never changes a result (they are zeroed or overwritten whole).

use alloc::vec::Vec;

/// A buffer of n zeros.
pub fn zeros(n: usize) -> Vec<f32> {
    if let Some(mut v) = imp::take(n) {
        v.clear();
        v.resize(n, 0.0);
        return v;
    }
    alloc::vec![0.0; n]
}

/// A buffer of n values the caller writes whole before reading any (a reused one keeps its old contents).
pub fn any(n: usize) -> Vec<f32> {
    if let Some(mut v) = imp::take(n) {
        v.resize(n, 0.0);
        return v;
    }
    alloc::vec![0.0; n]
}

/// A copy of x.
pub fn copy(x: &[f32]) -> Vec<f32> {
    if let Some(mut v) = imp::take(x.len()) {
        v.clear();
        v.extend_from_slice(x);
        return v;
    }
    x.to_vec()
}

/// A buffer of n `i8` zeros.
pub fn zeros_i8(n: usize) -> Vec<i8> {
    if let Some(mut v) = imp::take_i8(n) {
        v.clear();
        v.resize(n, 0);
        return v;
    }
    alloc::vec![0; n]
}

/// A buffer of n `i8` values the caller writes whole before reading any.
pub fn any_i8(n: usize) -> Vec<i8> {
    if let Some(mut v) = imp::take_i8(n) {
        v.resize(n, 0);
        return v;
    }
    alloc::vec![0; n]
}

pub use imp::{clear, give, give_i8};

#[cfg(feature = "std")]
mod imp {
    use std::cell::RefCell;
    use std::sync::Mutex;

    /// Smaller buffers are the allocator's business (values).
    const MIN: usize = 4096;
    /// Values kept at most (12 MiB).
    const CAP: usize = 3 << 20;
    /// The same for each thread that runs its passes alone (2 MiB).
    const CAP_ALONE: usize = 1 << 19;

    /// Buffers of one kind.
    struct Kept<T> {
        free: Vec<Vec<T>>,
        values: usize, // sum of their capacities
    }

    impl<T> Kept<T> {
        const NONE: Kept<T> = Kept { free: Vec::new(), values: 0 };

        /// The smallest kept buffer that holds n values (and at most 2n: a big one is not spent on a small need).
        fn take(&mut self, n: usize) -> Option<Vec<T>> {
            let fits = (0..self.free.len()).filter(|&i| (n..=2 * n).contains(&self.free[i].capacity()));
            let i = fits.min_by_key(|&i| self.free[i].capacity())?;
            let v = self.free.swap_remove(i);
            self.values -= v.capacity();
            Some(v)
        }

        fn give(&mut self, v: Vec<T>, cap: usize) {
            if self.values + v.capacity() <= cap {
                self.values += v.capacity();
                self.free.push(v);
            }
        }
    }

    struct Pool {
        floats: Kept<f32>,
        bytes: Kept<i8>,
    }

    impl Pool {
        const EMPTY: Pool = Pool { floats: Kept::NONE, bytes: Kept::NONE };
    }

    static POOL: Mutex<Pool> = Mutex::new(Pool::EMPTY);

    thread_local! {
        /// The buffers of a thread that runs its passes alone ([`crate::par::alone`]). Several passes at once would wait
        /// for each other at one pool, and the end of one would free what the others are about to use again.
        static OWN: RefCell<Pool> = const { RefCell::new(Pool::EMPTY) };
    }

    /// Runs `f` with this thread's pool and the values it may keep.
    fn with<R>(f: impl FnOnce(&mut Pool, usize) -> R) -> R {
        if crate::par::is_alone() {
            OWN.with(|p| f(&mut p.borrow_mut(), CAP_ALONE))
        } else {
            f(&mut POOL.lock().unwrap_or_else(|e| e.into_inner()), CAP)
        }
    }

    pub fn take(n: usize) -> Option<Vec<f32>> {
        if n < MIN {
            return None;
        }
        crate::par::between();
        with(|p, _| p.floats.take(n))
    }

    /// A buffer no longer needed.
    pub fn give(v: Vec<f32>) {
        if v.capacity() >= MIN {
            with(|p, cap| p.floats.give(v, cap));
        }
    }

    pub fn take_i8(n: usize) -> Option<Vec<i8>> {
        if n < MIN { None } else { with(|p, _| p.bytes.take(n)) }
    }

    /// An `i8` buffer no longer needed.
    pub fn give_i8(v: Vec<i8>) {
        if v.capacity() >= MIN {
            with(|p, cap| p.bytes.give(v, cap));
        }
    }

    /// Frees every kept buffer. A thread that runs alone keeps its own until it ends: it goes on with the next pass.
    pub fn clear() {
        if !crate::par::is_alone() {
            let old = with(|p, _| core::mem::replace(p, Pool::EMPTY));
            drop(old);
        }
    }
}

#[cfg(not(feature = "std"))]
mod imp {
    use alloc::vec::Vec;

    pub fn take(_: usize) -> Option<Vec<f32>> {
        None
    }

    pub fn give(_: Vec<f32>) {}

    pub fn take_i8(_: usize) -> Option<Vec<i8>> {
        None
    }

    pub fn give_i8(_: Vec<i8>) {}

    pub fn clear() {}
}
