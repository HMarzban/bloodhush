// Added by the Bloodhush authors, 2026. See NOTICE.
//! No span of speech may go missing (see `src/hear.rs`), nor a command of one word, nor may a click in
//! silence become words, checked with the real recognizer.
//!
//! Needs macOS (`say`, `afconvert` make the clips) and the models: set `TINYASR_TEST_MODELS` to a folder with
//! `en-ru-uk.tzf` and `silero_vad.onnx`. Without them it says so and passes; the rules themselves are tested in
//! `src/hear.rs`.
#![cfg(target_os = "macos")]

use std::path::{Path, PathBuf};
use std::process::Command;

use tinyasr::{Event, Models, Options, Session, Transcription, Word};

/// The long clip of scripts/benchmark.sh: greedy search lost 16 s of it, from "Instead of uploading" on.
const ESSAY: &str = "Modern desktop software often ships an entire web browser just to render a settings panel and a toolbar. That convenience carries a heavy hidden cost in disk footprint, startup latency, and background memory usage. Native host bindings paired with a small web view offer a far leaner path because the operating system already maintains the rendering engine. [[slnc 800]] Switching topics to speech recognition architecture, quantized transducer models represent a major shift for personal computing. Instead of uploading every spoken sentence to a remote server cluster, a compact neural network runs directly on laptop processor cores with low latency. Voice activity detection trims silent pauses automatically so compute is spent strictly on real speech frames. [[slnc 800]] Finally, when users dictate longer memos or meeting summaries, raw uninterrupted walls of text are tiring to read and edit. A lightweight paragraph segmentation model scans the completed transcript and inserts natural topic breaks in milliseconds.";
const ESSAY_HAS: [&str; 6] = ["rendering engine", "remote server cluster", "compact neural network", "laptop processor cores", "real speech frames", "topic breaks"];

/// Heard from 7.1 s on, in the middle of a sentence: the default beam lost 15 s of it, in files and live.
const OUTAGE: &str = "Good morning everyone, and thank you for joining on such short notice. We had an outage last night that affected about four thousand customers in the northern region. The first alarm came in at twenty past eleven, and the on call engineer found that a certificate had expired on the load balancer. Because the renewal job had been disabled during the migration in March, nobody noticed until the connections started failing. We restored service within forty minutes, but the backlog of messages took another three hours to clear. I would like each team to check their own certificates this week and report back by Friday.";
const OUTAGE_HAS: [&str; 6] = ["first alarm", "certificate had expired", "load balancer", "renewal job", "connections started failing", "report back by friday"];

fn models() -> Option<Models> {
    let Some(dir) = std::env::var_os("TINYASR_TEST_MODELS").map(PathBuf::from) else {
        eprintln!("skipped: TINYASR_TEST_MODELS is not set");
        return None;
    };
    let mut m = Models::load_file(dir.join("en-ru-uk.tzf"), dir.join("silero_vad.onnx")).expect("the models load");
    m.set_threads(4);
    Some(m)
}

/// `text` spoken by the macOS voice Samantha, as 16 kHz samples.
fn spoken(name: &str, text: &str, rate: &str) -> Vec<f32> {
    let base: PathBuf = std::env::temp_dir().join(format!("tinyasr-lost-span-{}-{name}", std::process::id()));
    let (aiff, wav) = (base.with_extension("aiff"), base.with_extension("wav"));
    let run = |c: &mut Command| assert!(c.status().expect("the command starts").success());
    run(Command::new("say").args(["-v", "Samantha", "-r", rate, "-o"]).arg(&aiff).arg(text));
    run(Command::new("afconvert").args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1"]).arg(&aiff).arg(&wav));
    let pcm = samples(&wav);
    let _ = (std::fs::remove_file(aiff), std::fs::remove_file(wav));
    pcm
}

fn samples(wav: &Path) -> Vec<f32> {
    let b = std::fs::read(wav).expect("the clip was written");
    let data = b.windows(4).position(|w| w == b"data").expect("a data chunk") + 8;
    b[data..].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect()
}

fn plain(ws: &[Word]) -> String {
    let text: Vec<&str> = ws.iter().map(|w| w.text.trim_matches(|c: char| !c.is_alphanumeric())).collect();
    text.join(" ").to_lowercase()
}

fn file(m: &Models, pcm: &[f32], beam: usize) -> String {
    let mut t = Transcription::new(m, "en", beam).unwrap();
    t.push(pcm);
    t.finish();
    plain(&t.flatten().collect::<Vec<_>>())
}

fn live(m: &Models, pcm: &[f32], beam: usize) -> String {
    // a clock that stands still: re-decodes come at the same places on every machine
    let mut s = Session::new(m, "en", Options { beam, clock: Some(Box::new(|| 0.0)), ..Options::default() }).unwrap();
    let mut ev: Vec<Event> = pcm.chunks(5120).flat_map(|c| s.push(c)).collect();
    ev.extend(s.finish());
    let words: Vec<Word> = ev.into_iter().filter_map(|e| if let Event::Commit(w) = e { Some(w) } else { None }).flatten().collect();
    plain(&words)
}

#[track_caller]
fn assert_has(what: &str, text: &str, phrases: &[&str]) {
    let missing: Vec<_> = phrases.iter().filter(|p| !text.contains(**p)).collect();
    assert!(missing.is_empty(), "{what}: {missing:?} went missing from: {text}");
}

#[test]
fn greedy_file_keeps_every_sentence() {
    let Some(m) = models() else { return };
    let pcm = spoken("essay", ESSAY, "175");
    for beam in [1, 4] {
        assert_has(&format!("beam {beam}"), &file(&m, &pcm, beam), &ESSAY_HAS);
    }
}

#[test]
fn default_beam_keeps_a_recording_that_starts_mid_sentence() {
    let Some(m) = models() else { return };
    let pcm = spoken("outage", OUTAGE, "160");
    let late = &pcm[(7.1 * 16000.0) as usize..];
    assert_has("file", &file(&m, late, 4), &OUTAGE_HAS);
    assert_has("live", &live(&m, late, 4), &OUTAGE_HAS);
}

/// Said alone, each of these came back empty before upstream gave the decoder the start it was trained with (#165).
#[test]
fn one_word_alone_is_written() {
    let Some(m) = models() else { return };
    for word in ["stop", "save", "undo", "send", "new line"] {
        let pcm = spoken(&word.replace(' ', "-"), word, "175");
        for beam in [1, 4] {
            // how it is spelled is another matter ("undoo")
            assert!(!file(&m, &pcm, beam).is_empty(), "{word}, file, beam {beam}");
            assert!(!live(&m, &pcm, beam).is_empty(), "{word}, live, beam {beam}");
        }
    }
}

/// The app's own start sound (`synth_earcon_pcm` in the host: 58 ms, rising from 523 to 659 Hz) in a muted room. It
/// became "What do you want?" and "What is the best?".
#[test]
fn a_click_in_silence_writes_nothing() {
    let Some(m) = models() else { return };
    let n = 928;
    let edge = |i: usize, fade: f64| if (i as f64) < fade { 0.5 - 0.5 * (std::f64::consts::PI * i as f64 / fade).cos() } else { 1.0 };
    for (lead, gain, len) in [(460, 1.0, 20800), (460, 0.35, 24000), (690, 0.7, 24000), (1840, 1.0, 16000), (2300, 0.5, 16000)] {
        let mut pcm = vec![0.0f32; len];
        let mut phase = 0.0f64;
        for i in 0..n {
            let wave = (phase.sin() + 0.12 * (2.0 * phase).sin()) / 1.12;
            pcm[lead + i] = (wave * 0.42 * edge(i, 80.0) * edge(n - 1 - i, 128.0)) as f32 * gain;
            phase += std::f64::consts::TAU * (523.25 + 136.0 * i as f64 / (n - 1) as f64) / 16000.0;
        }
        assert_eq!(live(&m, &pcm, tinyasr::DEFAULT_BEAM), "", "lead {lead}, gain {gain}");
    }
}
