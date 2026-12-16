export function beat(duration, bpm, phase) {
  const R = 48000,
    N = Math.round(duration * R),
    mix = [new Float32Array(N), new Float32Array(N)],
    tau = 2 * Math.PI;
  let seed = 12;
  const noise = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2147483648 - 1;
  function sound(start, len, vol, fn, pan = 0) {
    const offset = Math.round(start * R);
    for (let j = 0; j < len * R && offset + j < N; j++) {
      const t = j / R,
        val = fn(t) * vol * Math.min(1, t * 900, (len - t) * 140);
      if (offset + j >= 0) {
        mix[0][offset + j] += val * (1 - pan);
        mix[1][offset + j] += val * (1 + pan);
      }
    }
  }
  const sin = (x) => Math.sin(tau * x),
    hz = (n) => 440 * 2 ** ((n - 69) / 12);
  const chords = [
    [38, 62, 65, 69, 76],
    [43, 59, 65, 69, 74],
    [36, 60, 64, 67, 74],
    [41, 60, 64, 69, 72],
    [38, 62, 65, 69, 76],
    [43, 59, 65, 69, 74],
  ];
  for (let i = 0; (i * 60) / bpm + phase < duration; i++) {
    const t = phase + (60 / bpm) * i,
      [bass, ...ch] = chords[(i >> 2) % chords.length],
      a = i % 4;
    sound(
      t,
      0.32,
      0.66,
      (x) => Math.exp(-15 * x) * sin(49 * x + 3 * (1 - Math.exp(-65 * x))),
    );
    if (i % 2)
      for (const j of [0, 0.013, 0.025])
        sound(
          t + j,
          0.17,
          0.21,
          (x) => Math.exp(-25 * x) * (0.78 * noise() + 0.22 * sin(186 * x)),
          j * 15 - 0.2,
        );
    for (const j of [0, 0.25, 0.385]) {
      let last = 0;
      sound(
        t + j,
        j === 0.25 ? 0.13 : 0.055,
        j === 0.25 ? 0.12 : 0.067,
        (x) => {
          let y = noise(),
            d = y - last;
          last = y;
          return d * Math.exp(-x * (j === 0.25 ? 22 : 60));
        },
        j === 0.25 ? 0.25 : -0.36,
      );
    }
    for (const j of a === 3 ? [0, 0.245, 0.375] : [0, 0.31]) {
      const f = hz(bass + (j === 0.375 ? 7 : j === 0.31 ? 12 : 0));
      sound(
        t + j,
        j ? 0.125 : 0.265,
        0.31,
        (x) =>
          Math.exp(-4 * x) *
          (sin(f * x) + 0.28 * sin(2 * f * x) + 0.1 * sin(3 * f * x)),
      );
    }
    if (a === 0 || a === 2)
      for (let k = 0; k < 4; k++) {
        const f = hz(ch[k]);
        sound(
          t + k * 0.009,
          0.78,
          0.103,
          (x) =>
            Math.exp(-5 * x) *
            (sin(f * x + 0.13 * sin(2 * f * x)) + 0.34 * sin(f * 1.004 * x)),
          k * 0.23 - 0.34,
        );
      }
    for (const j of a === 0
      ? [0, 0.375]
      : a === 1
        ? [0.25]
        : a === 2
          ? [0, 0.25, 0.385]
          : [0.125]) {
      const f = hz(
        ch[([3, 2, 1, 2][a] + (j > 0 ? 2 : 0) + Math.floor(i / 4)) % 4] + 12,
      );
      for (const d of [0, 0.185])
        sound(
          t + j + d,
          0.39,
          d ? 0.035 : 0.12,
          (x) =>
            Math.exp(-10 * x) *
            sin(f * x + 0.6 * Math.exp(-25 * x) * sin(f * 3 * x)),
          d ? -0.4 : 0.32,
        );
    }
    if (!a) {
      let last = 0;
      sound(t - 0.19, 0.21, 0.28, (x) => {
        last = 0.76 * last + 0.24 * noise();
        return last * x * 5;
      });
      sound(
        t,
        0.18,
        0.21,
        (x) => Math.exp(-23 * x) * sin(950 * x - 2100 * x * x),
      );
    }
  }
  const buf = Buffer.alloc(4 * N);
  for (let i = 0; i < N; i++)
    for (let c = 0; c < 2; c++)
      buf.writeInt16LE(
        Math.round(
          29400 * Math.tanh(mix[c][i] * 1.4) * Math.min(1, (N - i) / 9500),
        ),
        4 * i + c * 2,
      );
  return buf;
}
