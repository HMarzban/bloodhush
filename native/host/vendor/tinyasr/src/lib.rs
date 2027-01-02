// Changed by the Bloodhush authors, 2026. See NOTICE.
//! Whole on-device speech recognition with no dependencies: microphone audio in, words with times out.
//!
//! Two ways to recognize:
//!
//! - [`Session`]: live audio. A streaming pass (Zipformer2 transducer) gives text as you speak; the open
//!   sentence is re-decoded with full context at pauses; Silero VAD tells speech from silence, and the model's
//!   end-of-turn head whether the speaker has finished, which ends the sentence and makes its words final.
//! - [`Transcription`]: a finished recording. Only the full-context pass, over sentence-sized pieces cut at pauses;
//!   words come out piece by piece as they are decoded (an iterator).
//!
//! Both recognize in exactly one language, given when they are created. They never choose among several: spoken
//! language identification does that, once, before recognition: [`lid`] (tinylid; C API in include/tinylid.h), see
//! [`lid::Model::detect`].
//!
//! Every model is a file the caller hands over as bytes ([`Files`]): the recognizer (.tzf, int4, with its end-of-turn
//! head; uncompressed - the host unzips a .tzf.gz) and Silero VAD straight from its ONNX file. Languages are codes the
//! model file names (`"en"`, `"uz-Cyrl"`, ...; [`Models::langs`]), with their writing rules: the library knows none
//! of its own. The host calls in from whatever thread it
//! likes; the work runs on that thread, or on as many as the host allows ([`Models::set_threads`], or its own
//! parallel-for: [`Models::set_parallel_for`]), with the same results.
//!
//! ```no_run
//! # let read = |p: &str| std::fs::read(p).unwrap();
//! let (asr, vad) = (read("model.tzf"), read("silero_vad.onnx"));
//! let models = tinyasr::Models::load(tinyasr::Files { asr: &asr, vad: &vad }).unwrap();
//! let mic: Vec<f32> = vec![0.0; 16000];
//!
//! // the language: known (`let lang = "en";`), or picked by tinylid among the ones this model has
//! let mut lid = tinyasr::lid::Model::from_bytes(&read("tinylid.bin")).unwrap();
//! lid.set_vad(&vad).unwrap();
//! let lang = lid.detect(&mic, &models.langs()).map_or("en".to_string(), |(lang, _p)| lang);
//!
//! let mut s = tinyasr::Session::new(&models, &lang, Default::default()).unwrap();
//! for e in s.push(&mic).into_iter().chain(s.finish()) {
//!     if let tinyasr::Event::Commit(words) = e { println!("{words:?}") }
//! }
//! ```

#![cfg_attr(all(not(feature = "std"), not(test)), no_std)]
#![deny(unsafe_code)]

#[macro_use] // vec! in every module, also without std
extern crate alloc;

mod compat;
mod context;
mod fbank;
mod kernels;
pub mod lid;
mod model;
#[cfg(feature = "c-api")]
mod ffi;
mod file;
mod hear;
// a static library without std carries its allocator (the host's malloc) and panic handler
#[cfg(all(not(feature = "std"), not(target_arch = "wasm32"), not(test)))]
mod no_std_runtime;
mod onnx;
mod par;
mod pool;
mod session;
mod text;
mod tinypar;
mod vad;
mod zapformer;

use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;

pub use context::DEFAULT_CONTEXT_SCORE;
#[cfg(feature = "c-api")]
pub use ffi::words_json;
pub use file::{Paragraphs, Transcription};
#[cfg(feature = "std")]
pub use par::{alone, spread};
pub use session::Session;
pub use vad::{Vad, VadState};

/// Sample rate of all audio in and out (mono f32 in [-1, 1]).
pub const SAMPLE_RATE: u32 = 16_000;

/// Beam width of the full-context pass unless the host sets one ([`Options::beam`], [`Transcription::new`]); 1 is greedy.
pub const DEFAULT_BEAM: usize = 4;

/// Maximum number of merged phrases kept in a combined source+explicit context graph.
pub(crate) const MAX_MERGED_CONTEXT_PHRASES: usize = 64;
/// Maximum number of rare/OOV phrases automatically extracted from raw text sources.
const MAX_EXTRACTED_SOURCE_PHRASES: usize = 32;

/// Merge rare/OOV phrases extracted from raw `sources` with explicit `phrases` into one
/// case-insensitively deduplicated list capped at `MAX_MERGED_CONTEXT_PHRASES` (64).
/// Extracted source phrases (at most 32) are kept alongside explicit phrases so neither
/// clobbers the other.
pub(crate) fn merge_context_phrases(
    pieces: &[String],
    allowed_ids: &[u32],
    sources: &[(&str, f32)],
    phrases: &[&str],
) -> Vec<String> {
    let mut merged: Vec<String> = Vec::new();
    let mut seen_lower: Vec<String> = Vec::new();

    let mut push_unique = |s: &str| {
        let trimmed = s.trim();
        if trimmed.is_empty() || merged.len() >= MAX_MERGED_CONTEXT_PHRASES {
            return;
        }
        let key = trimmed.to_lowercase();
        if seen_lower.iter().any(|k| *k == key) {
            return;
        }
        seen_lower.push(key);
        merged.push(String::from(trimmed));
    };

    if sources.iter().any(|(s, w)| !s.trim().is_empty() && *w > 0.0) {
        let extracted = crate::context::extract_phrases(
            pieces,
            allowed_ids,
            sources,
            MAX_EXTRACTED_SOURCE_PHRASES,
        );
        for p in &extracted {
            push_unique(p);
        }
    }
    for &p in phrases {
        push_unique(p);
    }
    merged
}

/// Version of the library (its API and the model files it reads: 10 recognizes in exactly one language,
/// given to [`Session::new`] / [`Transcription::new`]; 9 added Zapformer `arch=1` + 2-layer causal gated
/// Conv1d `dec_conv2_k` decoder support on top of v8's optional `tinypar` TPAR4 paragraph / line-break formatting,
/// plus TZF7/6/5/4/3/2/1 and Silero VAD v5/v6); C: `tinyasr_version()`.
pub fn version() -> u32 {
    10
}

/// The place of the one language to recognize in among a model's `codes`. `lang` is one of the codes (any case, `_` or
/// `-`), or a plain language whose variants the model has ("uz": the first of "uz-Latn", "uz-Cyrl"; what tinylid says
/// for them). Anything else is an error that says what to do: no language (even if the model has a single one), or a
/// list of them.
fn one_lang(codes: &[&str], lang: &str) -> Result<usize, String> {
    let lang = lang.trim();
    let same = |a: &str, b: &str| a.len() == b.len() && a.bytes().zip(b.bytes()).all(|(a, b)| a.eq_ignore_ascii_case(&b) || (matches!(a, b'-' | b'_') && matches!(b, b'-' | b'_')));
    let what = if lang.is_empty() {
        "no language given: "
    } else if lang.contains([',', ';', ' ', '|', '+']) {
        "several languages given: "
    } else if let Some(k) = codes.iter().position(|c| same(c, lang)) {
        return Ok(k);
    } else if let Some(k) = codes.iter().position(|c| c.split(['-', '_']).next().is_some_and(|b| same(b, lang))) {
        return Ok(k);
    } else {
        "this model does not have the language given: "
    };
    let mut e = String::from(what);
    e.push_str("tinyasr recognizes in exactly one, of this model's: ");
    e.push_str(&codes.join(", "));
    e.push_str(". To choose among several, run tinylid first (tinylid_detect; Rust: lid::Model::detect) and pass its answer");
    Err(e)
}

/// A recognized word: its text (with punctuation) and times (s from the start of the audio). `join`: written without a
/// space before it (Khmer: a word is cut into syllables, Chinese into characters, each with its own times).
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub text: String,
    pub start: f32,
    pub end: f32,
    pub join: bool,
}

/// What recognition reports, in order.
#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    /// Final words, after all earlier ones; they never change.
    Commit(Vec<Word>),
    /// Replaces all committed words of the session (emitted at `finish` when `tinypar` is loaded, formatted with full context).
    Replace(Vec<Word>),
    /// The words not final yet, replacing the previous `Partial`: `open` from the full-context re-decode, `tail` from
    /// the streaming pass after it (newest, least sure).
    Partial { open: Vec<Word>, tail: Vec<Word> },
    /// Diagnostics: the end-of-turn head at a pause (time s, P(the speaker has finished)).
    Eou { at: f32, p: f32 },
}

/// The model files, as bytes.
pub struct Files<'a> {
    /// The recognizer (.tzf, uncompressed). If it has no end-of-turn head (`eou_head.*`, v5.6 on), a sentence ends
    /// only after 1.6 s of silence.
    pub asr: &'a [u8],
    /// silero_vad.onnx (v5 or v6).
    pub vad: &'a [u8],
}

/// The loaded models; read-only, so one instance can serve several sessions.
pub struct Models {
    asr: model::Model,
    vad: Vad,
    pub(crate) para: Option<tinypar::TinyPar>,
    #[cfg(feature = "std")]
    exec: Option<alloc::sync::Arc<par::Exec>>,
}

impl Models {
    pub fn load(f: Files) -> Result<Models, &'static str> {
        Ok(Models {
            asr: crate::model::Model::from_bytes(f.asr)?,
            vad: Vad::from_onnx(f.vad)?,
            para: None,
            #[cfg(feature = "std")]
            exec: None,
        })
    }

    /// Load models directly from disk paths. The `.tzf` recognizer is streamed one tensor at a time so the full raw
    /// file is never held in RAM alongside the packed model.
    #[cfg(feature = "std")]
    pub fn load_file(asr: impl AsRef<std::path::Path>, vad: impl AsRef<std::path::Path>) -> Result<Models, &'static str> {
        let vad_bytes = std::fs::read(vad).map_err(|_| "vad file: cannot read")?;
        Ok(Models {
            asr: crate::model::Model::from_file(asr.as_ref())?,
            vad: Vad::from_onnx(&vad_bytes)?,
            para: None,
            exec: None,
        })
    }

    /// Bind an optional `tinypar` paragraph / line-break model (`.tpar`, uncompressed). `None` disables paragraphing.
    pub fn set_para(&mut self, para: Option<&[u8]>) -> Result<(), &'static str> {
        self.para = match para {
            Some(bytes) if !bytes.is_empty() => Some(tinypar::TinyPar::from_bytes(bytes)?),
            _ => None,
        };
        Ok(())
    }

    /// Bind an optional `tinypar` model from a file path. `None` disables paragraphing.
    #[cfg(feature = "std")]
    pub fn set_para_file(&mut self, para: Option<&std::path::Path>) -> Result<(), &'static str> {
        self.para = match para {
            Some(p) => {
                let bytes = std::fs::read(p).map_err(|_| "para file: cannot read")?;
                if bytes.is_empty() { None } else { Some(tinypar::TinyPar::from_bytes(&bytes)?) }
            }
            None => None,
        };
        Ok(())
    }

    /// Run the bigger steps on up to `threads` threads (1, the default: only the calling one). The extra threads
    /// start on first use, from the thread that calls in, and inherit its CPU affinity (Linux, Android): pin that
    /// thread to the cores you want them on. Results are the same for any number of threads.
    #[cfg(feature = "std")]
    pub fn set_threads(&mut self, threads: usize) {
        self.exec = (threads > 1).then(|| alloc::sync::Arc::new(par::Exec::Pool(par::Pool::new(threads))));
    }

    /// Run the bigger steps through the host's parallel-for instead: `f(n, task)` must call `task(i)` for every i in
    /// 0..n, possibly at the same time, and return when all have finished. `threads`: how many it runs at once (steps
    /// too small to be worth splitting stay on one thread).
    #[cfg(feature = "std")]
    pub fn set_parallel_for(&mut self, threads: usize, f: impl Fn(usize, &(dyn Fn(usize) + Sync)) + Send + Sync + 'static) {
        self.exec = (threads > 1).then(|| alloc::sync::Arc::new(par::Exec::Host(alloc::boxed::Box::new(f), threads)));
    }

    /// Runs `body` with this instance's threads.
    fn with_threads<R>(&self, body: impl FnOnce() -> R) -> R {
        #[cfg(feature = "std")]
        let r = par::enter(self.exec.as_ref(), body);
        #[cfg(not(feature = "std"))]
        let r = body();
        pool::clear(); // the pass's temporary buffers
        r
    }

    /// The languages of the recognizer: the codes its file names, in its order. A recognition takes one of them; to
    /// find out which, hand them to tinylid ([`lid::Model::detect`]).
    pub fn langs(&self) -> Vec<&str> {
        self.asr.langs.iter().map(|l| l.code.as_str()).collect()
    }

    /// How well `audio` (a few seconds at most) reads as `lang`: the log-probability of its likeliest text. Of several
    /// languages the one that is spoken mostly has the highest, also between models. None when there is no text.
    pub fn likelihood(&self, audio: &[f32], lang: &str) -> Option<f32> {
        let lang = self.one_lang(lang).ok()?;
        self.with_threads(|| self.asr.likelihood(audio, lang, DEFAULT_BEAM))
    }

    /// See [`one_lang`].
    fn one_lang(&self, lang: &str) -> Result<usize, String> {
        one_lang(&self.langs(), lang)
    }

    /// The code of the model's `k`-th language.
    fn code(&self, k: usize) -> &str {
        &self.asr.langs[k].code
    }

    /// Streaming chunk of the recognizer (ms).
    pub fn chunk_ms(&self) -> u32 {
        (self.asr.chunk * 20) as u32
    }

    /// P(the speaker has finished) at the end of `turn` (the audio since the last sentence end, with the pause); None
    /// without the head or for a turn too short to decode.
    fn eou(&self, turn: &[f32], lang: usize) -> Option<f32> {
        self.asr.full_head(turn, lang).1
    }
}

/// Session settings.
pub struct Options {
    /// A monotonic clock (s). Re-decodes are spaced by how long they took, to keep them under ~1/3 of real time on a
    /// slow device; without a clock their time is estimated as `decode_rtf` x the audio.
    pub clock: Option<Box<dyn Fn() -> f64>>,
    pub decode_rtf: f32,
    /// Beam width of the full-context pass (re-decodes of the open sentence); 1: greedy (fastest). Streaming text is
    /// always greedy.
    pub beam: usize,
    /// Save CPU in live sessions (for low/mid-range devices): run the end-of-turn head once per pause on a shorter
    /// window, count its time against the re-decode budget, and space out periodic re-decodes.
    pub low_cpu: bool,
}

impl Default for Options {
    fn default() -> Options {
        Options { clock: None, decode_rtf: 0.1, beam: DEFAULT_BEAM, low_cpu: false }
    }
}

#[cfg(test)]
mod tests {
    use super::one_lang;

    #[test]
    fn exactly_one_language() {
        let uz = ["en", "uz-Latn", "uz-Latin-Russian", "uz-Cyrl"];
        // the model's own codes, each variant by itself
        for (k, c) in uz.iter().enumerate() {
            assert_eq!(one_lang(&uz, c), Ok(k));
        }
        assert_eq!(one_lang(&uz, " UZ_cyrl "), Ok(3));
        assert_eq!(one_lang(&["bg", "sr", "sr_latn"], "sr"), Ok(1));
        assert_eq!(one_lang(&["bg", "sr", "sr_latn"], "sr-Latn"), Ok(2));
        // tinylid's plain code: the first variant
        assert_eq!(one_lang(&uz, "uz"), Ok(1));
        assert_eq!(one_lang(&["nl", "no-Bokmål", "no-Nynorsk"], "no"), Ok(1));
        // also when the model has only one
        assert_eq!(one_lang(&["fa"], "fa"), Ok(0));
        assert!(one_lang(&["fa"], "").is_err());
        assert!(one_lang(&["fa"], "en").is_err());
        assert!(one_lang(&["fa"], "fa,en").is_err());
    }

    #[test]
    fn several_or_none_point_to_tinylid() {
        let m = ["en", "ru", "uk"];
        for (lang, why) in [("", "no language"), (" ", "no language"), ("en,ru", "several"), ("en ru", "several"), ("en,", "several"), ("de", "does not have"), ("e", "does not have")] {
            let e = one_lang(&m, lang).unwrap_err();
            assert!(e.contains(why) && e.contains("en, ru, uk") && e.contains("tinylid_detect"), "{lang:?}: {e}");
        }
    }

    #[test]
    fn context_merge_preserves_sources_and_caps_at_64_deduped() {
        let mut pieces: Vec<String> = vec![
            "<blk>", "▁the", "▁hello", "▁meeting",
            "▁t", "iny", "as", "r",
            "▁z", "ap", "form", "er",
            "<eou>", // index 12 is text::EOU_TOKEN
            "▁b", "lood", "lang",
            "▁a", "via", "sales",
            "▁term",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        for ch in 'a'..='z' {
            pieces.push(String::from(ch));
        }
        for d in '0'..='9' {
            pieces.push(String::from(d));
        }
        let allowed: Vec<u32> = (1..pieces.len() as u32).collect();

        // Title, caption, and description each carry a distinct multi-piece rare word,
        // plus common single-piece words that must be filtered out.
        let sources = [
            ("Zapformer", 2.0f32),
            ("the hello TinyASR meeting", 1.3f32),
            ("notes about Bloodlang", 1.0f32),
        ];
        // Explicit phrases include duplicates (different case) plus >64 unique entries.
        let mut explicit_owned: Vec<String> = vec![
            String::from("tinyasr"),
            String::from("Aviasales"),
            String::from("  "),
            String::from("AVIASALES"),
        ];
        for i in 0..70 {
            explicit_owned.push(format!("term{i:02}"));
        }
        let explicit_refs: Vec<&str> = explicit_owned.iter().map(|s| s.as_str()).collect();

        let merged = super::merge_context_phrases(&pieces, &allowed, &sources, &explicit_refs);
        assert_eq!(merged.len(), 64, "merged list must be capped at 64, got {}", merged.len());
        // None of title/caption/description were clobbered by explicit phrases.
        assert!(merged.iter().any(|w| w.eq_ignore_ascii_case("Zapformer")), "missing title term: {merged:?}");
        assert!(merged.iter().any(|w| w.eq_ignore_ascii_case("TinyASR")), "missing caption term: {merged:?}");
        assert!(merged.iter().any(|w| w.eq_ignore_ascii_case("Bloodlang")), "missing description term: {merged:?}");
        // Explicit phrase is also present and deduplicated case-insensitively.
        assert!(merged.iter().any(|w| w.eq_ignore_ascii_case("Aviasales")), "missing explicit term: {merged:?}");
        assert_eq!(
            merged.iter().filter(|w| w.eq_ignore_ascii_case("TinyASR")).count(),
            1,
            "duplicate TinyASR should be deduplicated"
        );
        assert_eq!(
            merged.iter().filter(|w| w.eq_ignore_ascii_case("Aviasales")).count(),
            1,
            "duplicate Aviasales should be deduplicated"
        );
        // Common single-piece words from sources were not kept.
        assert!(!merged.iter().any(|w| w.eq_ignore_ascii_case("meeting")));

        // Compiles into ONE ContextGraph that boosts both source-extracted and explicit terms.
        let refs: Vec<&str> = merged.iter().map(|s| s.as_str()).collect();
        let cg = crate::context::ContextGraph::from_phrases(&pieces, &allowed, &refs, 1.5)
            .expect("merged context graph must build");
        // Verify "Bloodlang" (description) matches: "▁b" (13) -> "lood" (14) -> "lang" (15)
        let (s1, d1) = cg.step(0, 13);
        let (s2, d2) = cg.step(s1, 14);
        let (s3, d3) = cg.step(s2, 15);
        assert!(d1 + d2 + d3 + cg.finalize(s3) > 0.0, "description word must be boosted");
        // Verify "Aviasales" (explicit phrase) matches: "▁a" (16) -> "via" (17) -> "sales" (18)
        let (a1, ad1) = cg.step(0, 16);
        let (a2, ad2) = cg.step(a1, 17);
        let (a3, ad3) = cg.step(a2, 18);
        assert!(ad1 + ad2 + ad3 + cg.finalize(a3) > 0.0, "explicit phrase must be boosted");
    }
}
