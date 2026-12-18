export type Dimensions = { width: number; height: number };
export type DimensionMode = "ratio" | "maximum" | "free";
export type Sweep = "広げる" | "狭める" | "変更なし";

export const ratioPresets = [
  ["1:1", 1],
  ["4:3", 4 / 3],
  ["3:2", 3 / 2],
  ["16:9", 16 / 9],
  ["18:9", 2],
  ["19:9", 19 / 9],
  ["19.5:9", 19.5 / 9],
  ["20:9", 20 / 9],
  ["21:9", 21 / 9],
] as const;

export function adjacentRatio(ratio: number, direction: -1 | 1) {
  const candidates =
    direction === 1 ? ratioPresets : [...ratioPresets].reverse();
  return candidates.find(
    ([, value]) => (value - ratio) * direction > 1e-9,
  )?.[1];
}

export function validDimensions(size: Dimensions) {
  return [size.width, size.height].every(
    (value) => Number.isFinite(value) && value >= 200,
  );
}

export function dimensionsDiffer(requested: Dimensions, actual: Dimensions) {
  // CSSレイアウトのサブピクセル丸めを許容する。
  return (
    Math.abs(requested.width - actual.width) > 0.05 ||
    Math.abs(requested.height - actual.height) > 0.05
  );
}

export function exceedsArea(requested: Dimensions, available: Dimensions) {
  return (
    requested.width > available.width + 0.05 ||
    requested.height > available.height + 0.05
  );
}

export type Observation = {
  at: string;
  case: string;
  name: string;
  result: string;
  note: string;
  videoId?: string;
  phase?: string;
  sweep?: Sweep | null;
  mismatch?: boolean | null;
  overflow?: boolean | null;
  symmetricMargins?: boolean;
  current?: { iframe?: Dimensions | null; mode?: string; orientation?: string };
  comparison?: {
    conditions: string[];
    ratio: number;
  };
};

export const results = [
  "正常",
  "右ずれ・右見切れ",
  "その他の見切れ・異常",
  "再生不能",
] as const;

export function sortObservations(records: Observation[]) {
  const ratio = (entry: Observation) => {
    const iframe = entry.current?.iframe;
    return iframe && iframe.height > 0
      ? iframe.width / iframe.height
      : Infinity;
  };
  return [...records].sort((a, b) => ratio(a) - ratio(b));
}

// 高さや再生成・回転の履歴などを揃えた観測内で、実測比率順に結果が反転する区間を探す。
export function observedBoundaries(records: Observation[]) {
  const groups = new Map<string, Observation[]>();
  for (const entry of records) {
    if (
      !entry.comparison ||
      (entry.result !== results[0] &&
        entry.result !== results[1] &&
        entry.result !== results[2])
    )
      continue;
    const key = JSON.stringify(entry.comparison.conditions);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }

  return [...groups.values()].flatMap((group) => {
    const sorted = group.sort(
      (a, b) => a.comparison!.ratio - b.comparison!.ratio,
    );
    const changes = sorted.slice(1).flatMap((entry, index) => {
      const before = sorted[index];
      return (before.result === results[0]) === (entry.result === results[0])
        ? []
        : [
            {
              lower: before.comparison!.ratio,
              upper: entry.comparison!.ratio,
              widerIsNormal: entry.result === results[0],
            },
          ];
    });
    if (!changes.length) return [];
    const boundary =
      changes.length === 1 && changes[0].upper - changes[0].lower > 0.0005
        ? changes[0]
        : null;
    return [{ conditions: sorted[0].comparison!.conditions, boundary }];
  });
}
