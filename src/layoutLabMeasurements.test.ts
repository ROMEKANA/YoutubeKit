import { expect, it } from "vitest";
import {
  adjacentRatio,
  dimensionsDiffer,
  exceedsArea,
  observedBoundaries,
  ratioPresets,
  results,
  sortObservations,
  validDimensions,
  type Observation,
} from "./layoutLabMeasurements";

const wider = [
  "Safari",
  "生成時 横 → 観察時 横",
  "リサイズ後",
  "広げる",
  "高さ 240px",
];
const narrower = [
  "Safari",
  "生成時 横 → 観察時 横",
  "リサイズ後",
  "狭める",
  "高さ 240px",
];

function observation(
  ratio: number,
  result: (typeof results)[number],
  conditions = wider,
): Observation {
  return {
    at: "2026-12-19T00:00:00Z",
    case: "dimensions",
    name: "アスペクト比指定",
    result,
    note: "",
    current: { iframe: { width: 240 * ratio, height: 240 } },
    comparison: { ratio, conditions },
  };
}

it("任意入力値やプリセットから、直前・直後のプリセットに移動する", () => {
  expect(ratioPresets.map(([label]) => label)).toEqual([
    "1:1",
    "4:3",
    "3:2",
    "16:9",
    "18:9",
    "19:9",
    "19.5:9",
    "20:9",
    "21:9",
  ]);
  expect(adjacentRatio(16 / 9, 1)).toBe(2);
  expect(adjacentRatio(1.9, -1)).toBe(16 / 9);
  expect(adjacentRatio(19.5 / 9, 1)).toBe(20 / 9);
  expect(adjacentRatio(21 / 9, 1)).toBeUndefined();
  expect(adjacentRatio(1, -1)).toBeUndefined();
});

it("最小の埋め込み寸法を検証し、指定のはみ出しとCSS丸めを区別する", () => {
  const size = { width: 480.125, height: 200 };
  expect(validDimensions(size)).toBe(true);
  expect(validDimensions({ width: 480, height: 199 })).toBe(false);
  expect(validDimensions({ width: Infinity, height: 200 })).toBe(false);
  expect(exceedsArea(size, { width: 479, height: 250 })).toBe(true);
  expect(exceedsArea(size, { width: 600, height: 199 })).toBe(true);
  expect(dimensionsDiffer(size, { width: 480.12, height: 200 })).toBe(false);
  expect(dimensionsDiffer(size, { width: 480.12, height: 201 })).toBe(true);
});

it("保存済みの旧形式と実測のない記録も一覧に残す", () => {
  const old = { ...observation(1.7, results[1]), comparison: undefined };
  const unloaded = { ...observation(1.6, results[3]), current: undefined };
  const normal = observation(2, results[0]);
  expect(sortObservations([normal, unloaded, old])).toEqual([
    old,
    normal,
    unloaded,
  ]);
});

it("計測順に関係なく正常と異常の間の観測区間を、変更方向ごとに示す", () => {
  const records = [
    observation(2, results[0]),
    observation(1.75, results[1]),
    observation(2.1, results[0], narrower),
    observation(1.98, results[1], narrower),
    observation(1.8, results[3]),
  ];
  expect(observedBoundaries(records)).toEqual([
    {
      conditions: wider,
      boundary: { lower: 1.75, upper: 2, widerIsNormal: true },
    },
    {
      conditions: narrower,
      boundary: { lower: 1.98, upper: 2.1, widerIsNormal: true },
    },
  ]);
});

it("絶対寸法、実行環境、生成・回転履歴が異なる観測を境界に混ぜない", () => {
  const records = [
    observation(2, results[0]),
    observation(1.75, results[1], [...wider.slice(0, -1), "高さ 250px"]),
    observation(1.8, results[1], ["PWA", ...wider.slice(1)]),
    observation(1.9, results[1], [
      "Safari",
      "生成時 縦 → 観察時 横",
      ...wider.slice(2),
    ]),
    observation(1.95, results[1], [
      ...wider.slice(0, 2),
      "初期生成",
      ...wider.slice(3),
    ]),
  ];
  expect(observedBoundaries(records)).toEqual([]);
});

it("同一比率での食い違いや複数回の反転があれば単一の境界を出さない", () => {
  expect(
    observedBoundaries([
      observation(1.8, results[1]),
      observation(2, results[0]),
      observation(2, results[1]),
    ]),
  ).toEqual([{ conditions: wider, boundary: null }]);
  expect(
    observedBoundaries([
      observation(1.8, results[1]),
      observation(2, results[0]),
      observation(2.2, results[2]),
    ]),
  ).toEqual([{ conditions: wider, boundary: null }]);
});

it("狭い側だけ正常な単調な結果も、観測された向きで表示する", () => {
  expect(
    observedBoundaries([
      observation(1.8, results[0]),
      observation(2, results[2]),
    ]),
  ).toEqual([
    {
      conditions: wider,
      boundary: { lower: 1.8, upper: 2, widerIsNormal: false },
    },
  ]);
});
