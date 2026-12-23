use crate::AudioOriginDisclosure;

#[test]
fn speech_assembly_preserves_pcm_order_and_rejects_format_changes() {
    let mut first = wav(24_000, 1, 3);
    let mut second = wav(24_000, 1, 2);
    first[44..].fill(17);
    second[44..].fill(29);
    let mut assembly = super::SpeechWaveAssembly::default();
    assembly.push(&first).unwrap();
    assembly.push(&second).unwrap();
    let combined = assembly.finish().unwrap();
    assert_eq!(&combined[44..], &[17, 17, 17, 17, 17, 17, 29, 29, 29, 29]);
    assert_eq!(
        super::parse_pcm_s16le_wav(&combined, AudioOriginDisclosure::SyntheticSpeech)
            .unwrap()
            .frame_count,
        5
    );
    let mut assembly = super::SpeechWaveAssembly::default();
    assembly.push(&first).unwrap();
    assert_eq!(
        assembly.push(&wav(48_000, 1, 3)).unwrap_err().code,
        "speech_format_changed"
    );
}

use super::parse_pcm_s16le_wav;

fn wav(sample_rate_hz: u32, channels: u16, frames: u32) -> Vec<u8> {
    let block_align = channels * 2;
    let data_size = frames * u32::from(block_align);
    let riff_size = 36 + data_size;
    let mut bytes = Vec::new();
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&riff_size.to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&channels.to_le_bytes());
    bytes.extend_from_slice(&sample_rate_hz.to_le_bytes());
    bytes.extend_from_slice(&(sample_rate_hz * u32::from(block_align)).to_le_bytes());
    bytes.extend_from_slice(&block_align.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_size.to_le_bytes());
    bytes.resize(bytes.len() + data_size as usize, 0);
    bytes
}

#[test]
fn pcm_wav_projects_exact_frames_and_duration() {
    let bytes = wav(24_000, 1, 36_000);
    let contract = parse_pcm_s16le_wav(&bytes, AudioOriginDisclosure::SyntheticSpeech).unwrap();
    assert_eq!(contract.sample_rate_hz, 24_000);
    assert_eq!(contract.channels, 1);
    assert_eq!(contract.frame_count, 36_000);
    assert_eq!(contract.duration_millis(), 1_500);
}

#[test]
fn malformed_lengths_formats_and_empty_audio_fail_closed() {
    let mut truncated = wav(24_000, 1, 8);
    truncated.pop();
    assert!(parse_pcm_s16le_wav(&truncated, AudioOriginDisclosure::SyntheticSpeech).is_err());

    let mut float_format = wav(24_000, 1, 8);
    float_format[20..22].copy_from_slice(&3_u16.to_le_bytes());
    assert!(parse_pcm_s16le_wav(&float_format, AudioOriginDisclosure::SyntheticSpeech).is_err());

    assert!(
        parse_pcm_s16le_wav(&wav(24_000, 1, 0), AudioOriginDisclosure::SyntheticSpeech).is_err()
    );
}

fn reference_peaks(bytes: &[u8], bins: usize) -> Vec<f32> {
    let (_, pcm) =
        super::decode_pcm_s16le_wav(bytes, AudioOriginDisclosure::ImportedUnverified).unwrap();
    let samples = pcm.len() / 2;
    let bins = bins.clamp(1, 512).min(samples);
    let mut peaks = vec![0.0_f32; bins];
    for (index, sample) in pcm.chunks_exact(2).enumerate() {
        let value = f32::from(i16::from_le_bytes([sample[0], sample[1]])) / 32768.0;
        let bin = index * bins / samples;
        peaks[bin] = peaks[bin].max(value.abs());
    }
    peaks
}

#[test]
fn waveform_bins_preserve_exact_boundaries_and_full_negative_amplitude() {
    for channels in [1, 2] {
        for frames in [1, 2, 7, 159, 160, 161, 513, 1001] {
            let mut bytes = wav(24_000, channels, frames);
            let midpoint = (bytes.len() - 44) / 4;
            for (index, sample) in bytes[44..].chunks_exact_mut(2).enumerate() {
                let magnitude = (index * 13) as i16;
                let value = if index == midpoint {
                    i16::MIN
                } else if index % 2 == 0 {
                    -magnitude
                } else {
                    magnitude
                };
                sample.copy_from_slice(&value.to_le_bytes());
            }
            for bins in [0, 1, 3, 7, 160, 512, 1000, usize::MAX] {
                assert_eq!(
                    super::waveform_peaks(&bytes, bins).unwrap(),
                    reference_peaks(&bytes, bins)
                );
            }
        }
    }
    assert!(super::waveform_peaks(&wav(24_000, 1, 0), 160).is_err());
}

#[test]
#[ignore = "synthetic performance measurement; run explicitly in release mode"]
fn benchmark_waveform_preview() {
    let mut bytes = wav(24_000, 2, 24_000 * 120);
    for (index, sample) in bytes[44..].chunks_exact_mut(2).enumerate() {
        sample.copy_from_slice(&(index.wrapping_mul(139) as i16).to_le_bytes());
    }
    let start = std::time::Instant::now();
    for _ in 0..20 {
        std::hint::black_box(super::waveform_peaks(std::hint::black_box(&bytes), 160).unwrap());
    }
    eprintln!(
        "waveform_preview: 120s stereo, 20 iterations: {:?}",
        start.elapsed()
    );
}
