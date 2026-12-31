//! What the native engine writes for a clip, fed the way the page feeds it: `native <model.tzf> <vad.onnx> <clip.wav> <lang>`.
//! The clip is 16 kHz mono 16-bit. Prints the live text, a line feed, the whole-file text. Build it with --release.

use tinyasr::{Event, Models, Session, Transcription, Word};

fn text(words: &[Word]) -> String {
    let mut t = String::new();
    for w in words {
        if !t.is_empty() && !w.join {
            t.push(' ');
        }
        t.push_str(&w.text);
    }
    t
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let [_, asr, vad, clip, lang] = &a[..] else { panic!("native <model.tzf> <vad.onnx> <clip.wav> <lang>") };
    let models = Models::load_file(asr, vad).unwrap();
    let wav = std::fs::read(clip).unwrap();
    let at = wav.windows(4).position(|w| w == b"data").expect("a wav file") + 8;
    let pcm: Vec<f32> = wav[at..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();

    let mut live = Vec::new();
    let mut s = Session::new(&models, lang, Default::default()).unwrap();
    let mut keep = |ev: Vec<Event>| ev.into_iter().for_each(|e| if let Event::Commit(w) = e { live.extend(w) });
    pcm.chunks(1600).for_each(|x| keep(s.push(x)));
    keep(s.finish());

    let mut f = Transcription::new(&models, lang, tinyasr::DEFAULT_BEAM).unwrap();
    f.push(&pcm);
    f.finish();
    let whole: Vec<Word> = f.flatten().collect();
    println!("{}\n{}", text(&live), text(&whole));
}
