import { clamp } from "./maths";
import type { RaceCar } from "./raceCar";

/** One audio graph per cockpit visit. Pitch and load follow the same simulation steps as the wheel display. */
export function engineSound() {
  const audio = new AudioContext();
  const output = audio.createGain();
  output.gain.value = 0;
  output.connect(audio.destination);

  function voice(source: AudioScheduledSourceNode) {
    const gain = audio.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(output);
    source.start();
    return gain.gain;
  }

  // A four-stroke V6 fires six times in two revolutions. The two banks reach the
  // collector with slightly different strengths and delays, leaving a half-order growl.
  const exhaust = audio.createOscillator();
  const real = new Float32Array(61);
  const imag = new Float32Array(real.length);
  for (let order = 1; order < real.length; order++) {
    for (let cylinder = 0; cylinder < 6; cylinder++) {
      const bank = cylinder % 2;
      const phase = 2 * Math.PI * order * (cylinder / 6 + bank * 0.009);
      const level = (1 - bank * 0.24 - cylinder * 0.025) / (1 + (order / 16) ** 2);
      real[order] = real[order]! + level * Math.cos(phase);
      imag[order] = imag[order]! + level * Math.sin(phase);
    }
  }
  exhaust.setPeriodicWave(audio.createPeriodicWave(real, imag));
  const burn = voice(exhaust);
  const turbine = audio.createOscillator();
  const whine = voice(turbine);

  // Low wind buffeting and intake hiss share a single looping noise source.
  const buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  const noise = audio.createBufferSource();
  noise.loop = true;
  noise.buffer = buffer;
  const wind = audio.createBiquadFilter();
  wind.frequency.value = 450;
  const intake = audio.createBiquadFilter();
  intake.type = "bandpass";
  const rush = audio.createGain();
  const hiss = audio.createGain();
  noise.connect(wind).connect(rush).connect(output);
  noise.connect(intake).connect(hiss).connect(output);
  // Small variations in combustion timing break up the steady tone under load.
  const flutter = audio.createGain();
  flutter.gain.value = 65;
  wind.connect(flutter).connect(exhaust.detune);
  noise.start();

  let gear = 0;
  let playing = false;
  let lastLoad = 0;
  return {
    update({ rpm, throttle, gear: next, speed, stalled, offset }: RaceCar["state"]) {
      const now = audio.currentTime;
      if (!playing) {
        playing = true;
        void audio.resume();
        output.gain.setTargetAtTime(0.45, now, 0.025);
      }
      const load = stalled ? 0 : throttle;
      const shift = gear !== next && gear > 0;
      const blip = shift && next < gear;
      exhaust.frequency.setTargetAtTime(rpm / 120, now, 0.018);
      burn.setTargetAtTime(stalled ? 0 : shift ? (blip ? 0.94 : 0.07) : 0.32 + load * 0.56, now, shift ? 0.005 : 0.022);
      turbine.frequency.setTargetAtTime(650 + rpm * 0.08 + 660 * load, now, 0.19);
      whine.setTargetAtTime(stalled ? 0 : 0.009 + 0.014 * load, now, 0.12);
      intake.frequency.setTargetAtTime(450 + rpm * 0.15, now, 0.03);
      const lift = Math.max(0, lastLoad - load);
      hiss.gain.setTargetAtTime(shift ? 0.23 : 0.13 * load + 0.36 * lift, now, lift > 0 ? 0.01 : 0.08);
      lastLoad = load;
      // The outer tyres cross the kerb before the car's centre leaves the tarmac.
      const edge = clamp((Math.abs(offset) - 6) * 2);
      const velocity = clamp(speed / 92);
      wind.frequency.setTargetAtTime(450 - 235 * edge, now, 0.035);
      rush.gain.setTargetAtTime(0.38 * velocity ** 2 + edge * 1.25 * velocity, now, 0.045);
      gear = next;
    },
    pause() {
      if (!playing && audio.state === "suspended") return;
      playing = false;
      output.gain.value = 0;
      void audio.suspend();
    },
    dispose() {
      void audio.close();
    },
  };
}
