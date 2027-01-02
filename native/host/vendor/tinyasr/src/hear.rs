// Added by the Bloodhush authors, 2026. See NOTICE.
//! A full-context decoding checked against the voice activity detector, so that a span of speech cannot go missing.
//!
//! The decoder can fall silent: a piece that begins in the middle of speech (a recording that starts late, the rest of
//! a piece cut at 20 s) may miss its first word by a hair, and with no text behind it the search then answers "blank"
//! for as long as the piece lasts. Greedy search does it most, but every hypothesis of a beam can too, and a wider beam
//! over the same encoder output does not bring the words back. What does is a second of quiet before the audio, which
//! is how the model has heard speech begin. Now and then it is the quiet that silences the decoder, also the 0.3 s that
//! `compress` adds: then the audio without any is what brings them back, so that is tried last.
//!
//! In a good decoding speech never goes [`HOLE`] frames without a token (measured: at most 0.6 s), so nothing changes
//! there: the second decoding runs only when there is a hole.

use alloc::vec;
use alloc::vec::Vec;

use crate::context::ContextGraph;
use crate::model::{Model, Token};
use crate::session::FR;

/// Frames of speech without a token (1.5 s) that mean words were lost.
const HOLE: usize = 38;
/// Frames of quiet put before the audio when it is decoded again: 1 s (the most leading silence `compress` leaves), and
/// if speech is still left out, 0.5 s.
const LEADS: [usize; 2] = [25, 12];

/// Frames with a sound in them (0.2 s) that a recording needs to have speech in it: the shortest
/// word measured, "up", has 9.
const SOUNDING: usize = 5;
/// Peaks up to this (-80 dBFS) are not a sound: the microphone is off or muted, or a noise gate is shut.
const FAINT: f32 = 1e-4;

/// Whether `x` has enough sound in it to hold a word. On a click in digital silence, such as the app's own start sound
/// coming back through a muted room, the model writes a sentence nobody said ("What do you want?").
pub(crate) fn sounds(x: &[f32]) -> bool {
    x.chunks(FR as usize).filter(|f| f.iter().any(|v| v.abs() > FAINT)).nth(SOUNDING - 1).is_some()
}

/// Whole frames of digital silence before the first sound of `x`: the quiet `compress` adds, or a recording's own.
fn quiet_frames(x: &[f32]) -> usize {
    x.iter().position(|&v| v != 0.0).map_or(0, |i| i / FR as usize)
}

/// How a full pass is decoded.
pub(crate) struct Search<'a> {
    pub asr: &'a Model,
    pub lang: usize,
    pub beam: usize,
    pub serial: bool,
    pub ctx: Option<&'a ContextGraph>,
}

/// The longest run of speech frames with no token in it. `speech`: per frame of the decoded audio.
fn hole(tk: &[Token], speech: &[bool]) -> usize {
    let mut has = vec![false; speech.len()];
    for t in tk {
        if let Some(h) = has.get_mut(t.frame as usize) {
            *h = true;
        }
    }
    let (mut run, mut longest) = (0, 0);
    for (&s, &h) in speech.iter().zip(&has) {
        if h {
            run = 0;
        } else if s {
            run += 1;
            longest = longest.max(run);
        }
    }
    longest
}

/// Whether `tk` leaves out speech.
pub(crate) fn lost(tk: &[Token], speech: &[bool]) -> bool {
    hole(tk, speech) >= HOLE
}

/// The decoding with the smallest hole: `first`, or one of `more`, asked for in turn until one has no hole.
fn fullest(first: Vec<Token>, speech: &[bool], more: impl Iterator<Item = Vec<Token>>) -> Vec<Token> {
    let mut h = hole(&first, speech);
    let mut best = first;
    if h < HOLE {
        return best;
    }
    for tk in more {
        let k = hole(&tk, speech);
        if k < h {
            (best, h) = (tk, k);
        }
        if h < HOLE {
            break;
        }
    }
    best
}

impl Search<'_> {
    /// `tk`, a decoding of the audio `x` (whole frames, as from `compress`), or if it leaves out speech, a fuller one:
    /// of the same audio after a moment of quiet, or with no quiet before it, at this beam width and then greedy (or the
    /// default width if this one is greedy). One more encoder pass (at most three), and only then.
    pub(crate) fn checked(&self, tk: Vec<Token>, x: &[f32], speech: &[bool]) -> Vec<Token> {
        let other = if self.beam > 1 { 1 } else { crate::DEFAULT_BEAM };
        let after = LEADS.into_iter().filter_map(|lead| self.encode_after(lead, x).map(|e| (-(lead as i64), e)));
        let bare = core::iter::once_with(|| match quiet_frames(x) {
            0 => None,
            q => self.asr.encode_audio(&x[q * FR as usize..], self.lang).map(|e| (q as i64, e)),
        });
        let again = after.chain(bare.flatten()).flat_map(|(moved, (enc, te))| {
            [self.beam, other].into_iter().map(move |beam| {
                let mut tk = self.asr.search(&enc, te, self.lang, beam, self.serial, self.ctx);
                tk.iter_mut().for_each(|t| t.frame = (t.frame as i64 + moved).max(0) as u32);
                tk
            })
        });
        fullest(tk, speech, again)
    }

    /// The encoder output of `x` after `lead` frames of quiet.
    fn encode_after(&self, lead: usize, x: &[f32]) -> Option<(Vec<f32>, usize)> {
        let n = lead * FR as usize;
        let mut y = vec![0.0; n + x.len()];
        y[n..].copy_from_slice(x);
        self.asr.encode_audio(&y, self.lang)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(frames: &[u32]) -> Vec<Token> {
        frames.iter().map(|&frame| Token { id: 1, frame, logp: 0.0 }).collect()
    }

    #[test]
    fn a_click_in_silence_is_not_speech() {
        let f = FR as usize;
        let mut x = vec![0.0; 40 * f];
        assert!(!sounds(&x));
        x[10 * f..14 * f].fill(0.3);
        assert!(!sounds(&x));
        x[30 * f] = -0.3; // sounds apart from each other count together
        assert!(sounds(&x));
        assert!(!sounds(&vec![FAINT; 40 * f]));
        assert!(sounds(&vec![0.001; 5 * f])); // a quiet microphone is heard
    }

    #[test]
    fn holes_count_speech_only() {
        let speech = vec![true; 400];
        assert_eq!(hole(&[], &speech), 400);
        assert_eq!(hole(&at(&[0, 30, 60, 399]), &speech), 338);
        assert_eq!(hole(&at(&[500]), &speech), 400, "a token past the audio hides nothing");
        assert_eq!(hole(&[], &[]), 0);
        // a pause between two words is not a hole, however long; speech on both sides of it adds up
        let mut paused = vec![true; 20];
        paused.extend(vec![false; 300]);
        paused.extend(vec![true; 10]);
        assert_eq!(hole(&[], &paused), 30);
        assert!(!lost(&[], &paused));
    }

    /// Speech with no words is asked about again, and the fullest answer wins; a good decoding is never touched.
    #[test]
    fn a_lost_span_is_decoded_again() {
        let speech = vec![true; 100];
        let every = |n: usize| at(&(0..100).step_by(n).map(|f| f as u32).collect::<Vec<_>>());
        let asked = core::cell::Cell::new(0);
        let more = |l: Vec<Vec<Token>>| l.into_iter().inspect(|_| asked.set(asked.get() + 1));
        let frames = |tk: Vec<Token>| tk.len();
        assert_eq!(frames(fullest(every(10), &speech, more(vec![every(5)]))), 10);
        assert_eq!(asked.get(), 0, "no hole: nothing is decoded twice");
        assert_eq!(frames(fullest(vec![], &speech, more(vec![every(5), every(10)]))), 20);
        assert_eq!(asked.get(), 1, "the first full answer is taken");
        assert_eq!(frames(fullest(vec![], &speech, more(vec![at(&[0, 50]), vec![]]))), 2, "the best of poor answers");
        assert_eq!(frames(fullest(at(&[50]), &speech, more(vec![vec![], at(&[0])]))), 1, "never a worse one");
    }

    #[test]
    fn quiet_before_the_first_sound() {
        let fr = FR as usize;
        let mut x = vec![0.0; 8 * fr];
        assert_eq!(quiet_frames(&x), 0, "nothing but silence: nothing to take away");
        x.extend(vec![0.1; 3 * fr]);
        assert_eq!(quiet_frames(&x), 8);
        x[7 * fr + 5] = -0.01;
        assert_eq!(quiet_frames(&x), 7, "only whole frames");
        assert_eq!(quiet_frames(&[0.1, 0.0]), 0);
        assert_eq!(quiet_frames(&[]), 0);
    }
}
