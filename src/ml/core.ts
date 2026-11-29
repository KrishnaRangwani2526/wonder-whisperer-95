// Tiny dependency-free ML toolkit (runs in browser, Cloudflare Worker and Bun).

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
export const dot = (w: number[], x: number[]) => w.reduce((s, wi, i) => s + wi * (x[i] ?? 0), 0);

export interface LinearModel {
  kind: "logistic" | "linear";
  features: string[];
  weights: number[]; // last = bias
  mean: number[];
  std: number[];
  metrics: Record<string, number>;
  trained_at: string;
  n_samples: number;
  training_source?: string;
}

function standardize(X: number[][]) {
  const d = X[0].length;
  const mean = Array(d).fill(0), std = Array(d).fill(0);
  for (const x of X) x.forEach((v, i) => (mean[i] += v / X.length));
  for (const x of X) x.forEach((v, i) => (std[i] += (v - mean[i]) ** 2 / X.length));
  return { mean, std: std.map((s) => Math.sqrt(s) || 1) };
}

const norm = (x: number[], m: { mean: number[]; std: number[] }) => [...x.map((v, i) => (v - m.mean[i]) / m.std[i]), 1];

/** Mini-batch-free gradient descent with L2. */
export function train(kind: "logistic" | "linear", features: string[], X: number[][], y: number[], epochs = 300, lr = 0.1, l2 = 1e-3): LinearModel {
  const sc = standardize(X);
  const Xn = X.map((x) => norm(x, sc));
  const w = Array(features.length + 1).fill(0);
  for (let e = 0; e < epochs; e++) {
    const g = Array(w.length).fill(0);
    for (let i = 0; i < Xn.length; i++) {
      const z = dot(w, Xn[i]);
      const err = (kind === "logistic" ? sigmoid(z) : z) - y[i];
      for (let j = 0; j < w.length; j++) g[j] += (err * Xn[i][j]) / Xn.length;
    }
    for (let j = 0; j < w.length; j++) w[j] -= lr * (g[j] + (j < w.length - 1 ? l2 * w[j] : 0));
  }
  return { kind, features, weights: w, mean: sc.mean, std: sc.std, metrics: {}, trained_at: new Date().toISOString(), n_samples: X.length };
}

export function predict(m: LinearModel, x: number[]) {
  const z = dot(m.weights, norm(x, m));
  return m.kind === "logistic" ? sigmoid(z) : z;
}

export function auc(scores: number[], labels: number[]) {
  const idx = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0]);
  let rank = 0, pos = 0, sumR = 0;
  for (const [, l] of idx) { rank++; if (l) { pos++; sumR += rank; } }
  const neg = labels.length - pos;
  return pos && neg ? (sumR - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
}

export function r2mae(pred: number[], y: number[]) {
  const mu = y.reduce((a, b) => a + b, 0) / y.length;
  let ssr = 0, sst = 0, mae = 0;
  pred.forEach((p, i) => { ssr += (y[i] - p) ** 2; sst += (y[i] - mu) ** 2; mae += Math.abs(y[i] - p) / y.length; });
  return { r2: 1 - ssr / sst, mae };
}

export function split<T>(rows: T[], r: () => number, test = 0.2) {
  const a = [...rows].sort(() => r() - 0.5);
  const n = Math.floor(a.length * (1 - test));
  return [a.slice(0, n), a.slice(n)] as const;
}
