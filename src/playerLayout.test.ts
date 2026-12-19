import { expect, it } from "vitest";
import { restoreState } from "./model";
import { appPlayerDimensions } from "./playerLayout";

it("既存の保存データでは2.2を使い、スライダーの値を0.1刻みで復元する", () => {
  const restoreRatio = (value: unknown) =>
    restoreState(JSON.stringify({ settings: { landscapeAspectRatio: value } }))
      .settings.landscapeAspectRatio;
  expect(restoreRatio(undefined)).toBe(2.2);
  expect(restoreRatio("3.3")).toBe(2.2);
  expect(restoreRatio(10.1)).toBe(2.2);
  expect(restoreRatio(0.9)).toBe(2.2);
  expect(restoreRatio(1)).toBe(1);
  expect(restoreRatio(10)).toBe(10);
  expect(restoreRatio(3.31)).toBe(3.3);
});

it("通常の縦画面は従来の寸法、横画面は同じ高さで設定した幅を使う", () => {
  const current = { width: 355, height: 200 };
  expect(appPlayerDimensions(current, 2.2, false)).toEqual(current);
  expect(appPlayerDimensions(current, 2.2, true)).toEqual({
    width: 440,
    height: 200,
  });
  expect(appPlayerDimensions(current, 10, true)).toEqual({
    width: 2000,
    height: 200,
  });
});

it("最大化では比率設定にかかわらず縦向きで横幅、横向きで利用可能な全面を使う", () => {
  const current = { width: 355, height: 200 };
  expect(
    appPlayerDimensions(current, 10, false, { width: 390, height: 650 }),
  ).toEqual({ width: 390, height: 219 });
  expect(
    appPlayerDimensions(current, 10, true, { width: 765.5, height: 331.5 }),
  ).toEqual({ width: 765, height: 331 });
});
