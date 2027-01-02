//! The short sounds of the app on Linux, on a thread of their own. The page cannot play them: WebKit wakes its sound
//! device on the thread that draws, for the window and the floating display together. When the sound server did not
//! answer, both stood still until the app was started again.

use super::{EARCON_SR, pulse};
use crate::{LEDE_ERR_UNSUPPORTED, LEDE_OK};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::OnceLock;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};

/// A sound that waited longer than this would come at the wrong moment.
const LATE: Duration = Duration::from_millis(400);
/// As loud as the page played them on Linux before.
const LOUDNESS: f32 = 1.0 / 3.0;

/// Never waits for the speaker.
pub fn play(wav: &[u8], volume: f32) -> i32 {
    static PLAYER: OnceLock<Option<Sender<(Instant, Vec<i16>)>>> = OnceLock::new();
    let player = PLAYER.get_or_init(|| {
        let (to, from) = channel::<(Instant, Vec<i16>)>();
        let work = move || {
            for (asked, pcm) in from {
                if asked.elapsed() < LATE && !pulse::Server::connect().is_some_and(|s| s.play(&pcm, EARCON_SR)) {
                    play_alsa(pcm);
                }
            }
        };
        std::thread::Builder::new().name("bloodhush-sound".into()).spawn(work).ok().map(|_| to)
    });
    let pcm = wav[44..].chunks_exact(2).map(|b| (f32::from(i16::from_le_bytes([b[0], b[1]])) * volume * LOUDNESS) as i16);
    match player {
        Some(to) if to.send((Instant::now(), pcm.collect())).is_ok() => LEDE_OK,
        _ => LEDE_ERR_UNSUPPORTED,
    }
}

/// For a system without a sound server.
fn play_alsa(pcm: Vec<i16>) {
    let Some(speaker) = cpal::default_host().default_output_device() else { return };
    let config = cpal::StreamConfig { channels: 2, sample_rate: cpal::SampleRate(EARCON_SR), buffer_size: cpal::BufferSize::Default };
    let lasts = Duration::from_millis(pcm.len() as u64 * 1000 / u64::from(EARCON_SR) + 150);
    let mut rest = pcm.into_iter();
    let fill = move |out: &mut [i16], _: &cpal::OutputCallbackInfo| {
        for frame in out.chunks_exact_mut(2) {
            frame.fill(rest.next().unwrap_or(0));
        }
    };
    if let Ok(stream) = speaker.build_output_stream(&config, fill, |_| {}, None) {
        if stream.play().is_ok() {
            std::thread::sleep(lasts);
        }
    }
}
