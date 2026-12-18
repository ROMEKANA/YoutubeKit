import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { version } from "../package.json";
import {
  Player,
  type PlayerHandle,
  type PlayerLayoutDiagnostic,
} from "./Player";
import type { Video } from "./model";
import {
  adjacentRatio,
  dimensionsDiffer,
  exceedsArea,
  observedBoundaries,
  ratioPresets,
  results,
  sortObservations,
  validDimensions,
  type DimensionMode,
  type Dimensions,
  type Observation,
  type Sweep,
} from "./layoutLabMeasurements";
import "./layoutLab.css";

const cases = [
  {
    id: "A",
    name: "現状の自動調整",
    description: "本体と同じ計算・幅100%・画面外で準備。比較の基準です。",
    sizing: "auto",
  },
  {
    id: "B",
    name: "開始時のサイズで固定",
    description: "Aと同じ初回計算の後、回転や操作バーへの追従だけを止めます。",
    sizing: "freeze",
  },
  {
    id: "C",
    name: "横幅に合わせる",
    description:
      "高さから横幅を縮める計算だけを外します。横画面で上下が画面外になる場合はスクロールしてください。",
    sizing: "width",
  },
  {
    id: "D",
    name: "iframeの幅を最小・最大幅で指定",
    description:
      "Aからiframeの幅指定だけ変更。幅0・最小幅100%・最大幅100%です。",
    sizing: "auto",
  },
  {
    id: "E",
    name: "iframeの幅をピクセルで指定",
    description:
      "Aからiframeの幅指定だけ変更。外枠と同じピクセル幅を直接指定します。",
    sizing: "auto",
  },
  {
    id: "F",
    name: "画面外で準備しない",
    description:
      "Aから画面外の200×200pxでの準備だけを外します。表示位置で読み込み、必要なら再開ボタンを押します。",
    sizing: "auto",
  },
  {
    id: "G",
    name: "角丸と切り抜きを外す",
    description:
      "Aから外枠の角丸・overflow:hiddenだけを外します。枠の外へ映像がはみ出すかも確認してください。",
    sizing: "auto",
  },
] as const;
type CaseId = (typeof cases)[number]["id"];
const dimensionModes = {
  ratio: "アスペクト比指定",
  maximum: "最大表示",
  free: "自由寸法指定",
} as const;
const reportKey = "youtubekit.layout-diagnostic-report";
const formatRatio = (value: number) => value.toFixed(4);
const formatSize = ({ width, height }: Dimensions) =>
  `${+width.toFixed(2)} × ${+height.toFixed(2)} px`;
const samples: Video[] = [
  {
    id: "aqz-KE-bpKQ",
    title: "Big Buck Bunny",
    channelId: "blender",
    channel: "Blender Open Movies",
    publishedAt: "2008-05-30T00:00:00Z",
    durationSeconds: 596,
  },
];

// 画面外・内部DOMへ触れず、親ページから見える外枠とiframeの実寸だけを記録する。
function geometry(root: HTMLElement | null) {
  const rect = (element: Element | null | undefined) => {
    if (!element) return null;
    const bounds = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      ratio: bounds.height > 0 ? bounds.width / bounds.height : null,
      cssWidth: style.width,
      minWidth: style.minWidth,
      maxWidth: style.maxWidth,
      overflow: style.overflow,
      widthAttribute: element.getAttribute("width"),
      heightAttribute: element.getAttribute("height"),
    };
  };
  const viewport = window.visualViewport;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true);
  const safari =
    /Version\/[^ ]+.*Safari\//.test(navigator.userAgent) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
  return {
    orientation: window.innerWidth > window.innerHeight ? "横" : "縦",
    mode: standalone ? "PWA" : safari ? "Safari" : "ブラウザ",
    window: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      documentWidth: document.documentElement.clientWidth,
      documentHeight: document.documentElement.clientHeight,
      scrollWidth: document.documentElement.scrollWidth,
      dpr: window.devicePixelRatio,
    },
    visualViewport: viewport
      ? {
          width: viewport.width,
          height: viewport.height,
          scale: viewport.scale,
          offsetLeft: viewport.offsetLeft,
          offsetTop: viewport.offsetTop,
        }
      : null,
    shell: rect(root?.querySelector(".player-shell")),
    iframe: rect(root?.querySelector(".player-shell iframe")),
  };
}

type Geometry = ReturnType<typeof geometry>;

function savedObservations(): Observation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(reportKey) ?? "null");
    return Array.isArray(saved?.observations)
      ? saved.observations
          .filter(
            (entry: Observation | null) =>
              entry && typeof entry.result === "string",
          )
          .map((entry: Observation) => ({
            version: saved.version,
            environment: saved.environment,
            userAgent: saved.userAgent,
            ...entry,
          }))
      : [];
  } catch {
    return [];
  }
}

function readAvailableArea(probe: HTMLElement) {
  const style = getComputedStyle(probe);
  const viewport = window.visualViewport;
  const insets = {
    left: parseFloat(style.paddingLeft),
    right: parseFloat(style.paddingRight),
    top: parseFloat(style.paddingTop),
    bottom: parseFloat(style.paddingBottom),
  };
  return {
    width: Math.max(
      0,
      (viewport?.width ?? document.documentElement.clientWidth) -
        insets.left -
        insets.right,
    ),
    height: Math.max(
      0,
      (viewport?.height ?? document.documentElement.clientHeight) -
        insets.top -
        insets.bottom,
    ),
    insets,
  };
}

// 比較条件と手動の見え方を組にし、結果が返ってきた後で原因候補を絞れるようにする。
export function LayoutLab() {
  const [choice, setChoice] = useState<CaseId>("A");
  const [labMode, setLabMode] = useState<"cases" | "dimensions">("cases");
  const [dimensionMode, setDimensionMode] = useState<DimensionMode>("ratio");
  const [ratio, setRatio] = useState<number>(16 / 9);
  const [ratioInput, setRatioInput] = useState<string | null>(null);
  const [ratioHeight, setRatioHeight] = useState(240);
  const [freeWidth, setFreeWidth] = useState(480);
  const [freeHeight, setFreeHeight] = useState(270);
  const [sweep, setSweep] = useState<Sweep>("変更なし");
  const [available, setAvailable] =
    useState<ReturnType<typeof readAvailableArea>>();
  const [maximum, setMaximum] = useState<Dimensions>();
  const [trial, setTrial] = useState<{
    id: CaseId | "dimensions";
    run: number;
    videos: Video[];
  } | null>(null);
  const [videoInput, setVideoInput] = useState("");
  const [started, setStarted] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [environment, setEnvironment] = useState("iPhone 16e / iOS 26.7.1");
  const [note, setNote] = useState("");
  const [symmetricMargins, setSymmetricMargins] = useState(false);
  const [status, setStatus] = useState("");
  const [records, setRecords] = useState(savedObservations);
  const [preview, setPreview] = useState<Geometry | null>(null);
  const area = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const safeArea = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerHandle>(null);
  const events = useRef<unknown[]>([]);
  const began = useRef<Geometry | null>(null);
  const creation = useRef<{
    geometry: Geometry;
    size: Dimensions;
    resized: boolean;
    rotated: boolean;
  } | null>(null);
  const viewed = useRef<{
    current: Geometry;
    requested: Dimensions;
    available: ReturnType<typeof readAvailableArea>;
    phase: string;
    rotated: boolean;
  } | null>(null);
  const custom = trial?.id === "dimensions";
  const activeDimensions = useRef<Dimensions>({
    width: (16 / 9) * 240,
    height: 240,
  });
  const width =
    dimensionMode === "maximum"
      ? (maximum?.width ?? NaN)
      : dimensionMode === "free"
        ? freeWidth
        : ratio * ratioHeight;
  const height =
    dimensionMode === "maximum"
      ? (maximum?.height ?? NaN)
      : dimensionMode === "free"
        ? freeHeight
        : ratioHeight;
  const requested = useMemo(() => ({ width, height }), [width, height]);
  const ratioInputValid =
    ratioInput === null ||
    (Number.isFinite(Number(ratioInput)) && Number(ratioInput) > 0);
  const requestValid =
    validDimensions(requested) &&
    (dimensionMode !== "ratio" || ratioInputValid) &&
    (dimensionMode !== "maximum" ||
      (!!available && validDimensions(available)));
  const dimensions = requestValid ? requested : activeDimensions.current;
  useLayoutEffect(() => {
    if (requestValid) activeDimensions.current = dimensions;
  }, [requestValid, dimensions]);
  const configured = cases.find((item) => item.id === trial?.id) ?? cases[0];
  const selected = cases.find((item) => item.id === choice)!;
  const preset = (direction: -1 | 1) => adjacentRatio(ratio, direction);
  const onLayout = useCallback((event: PlayerLayoutDiagnostic) => {
    if (event.event === "create") {
      viewed.current = null;
      creation.current = {
        geometry: geometry(area.current),
        size: { width: event.width, height: event.height },
        resized: false,
        rotated: false,
      };
      setPreview(creation.current.geometry);
    } else if (
      creation.current &&
      dimensionsDiffer(creation.current.size, event)
    ) {
      creation.current.resized = true;
    }
    events.current.push({ at: new Date().toISOString(), ...event });
    if (events.current.length > 120) events.current.shift();
  }, []);

  useLayoutEffect(() => {
    const probe = safeArea.current!;
    let frame = 0;
    const update = () => {
      const next = readAvailableArea(probe);
      setAvailable((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
      if (validDimensions(next)) {
        setMaximum((previous) =>
          previous?.width === next.width && previous.height === next.height
            ? previous
            : { width: next.width, height: next.height },
        );
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(probe);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, []);

  useEffect(() => {
    const update = () => setPreview(geometry(area.current));
    update();
    const timer = window.setInterval(update, 1000);
    const recordResize = () => {
      const current = geometry(area.current);
      if (
        creation.current &&
        creation.current.geometry.orientation !== current.orientation
      ) {
        creation.current.rotated = true;
      }
      events.current.push({
        at: new Date().toISOString(),
        event: "viewport-resize",
        ...current,
      });
      if (events.current.length > 120) events.current.shift();
    };
    window.addEventListener("resize", recordResize);
    window.visualViewport?.addEventListener("resize", recordResize);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", recordResize);
      window.visualViewport?.removeEventListener("resize", recordResize);
    };
  }, []);

  function prepare(
    target: CaseId | "dimensions" = labMode === "cases" ? choice : "dimensions",
  ) {
    if (target === "dimensions" && !requestValid) return;
    let id = videoInput.trim();
    if (id && !/^[\w-]{11}$/.test(id)) {
      try {
        const url = new URL(id);
        if (url.hostname === "youtu.be")
          id = url.pathname.slice(1).split("/")[0];
        else if (
          ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(
            url.hostname,
          )
        )
          id =
            url.searchParams.get("v") ??
            url.pathname.match(/^\/(?:embed|shorts)\/([\w-]{11})/)?.[1] ??
            "";
        else id = "";
      } catch {
        id = "";
      }
      if (!/^[\w-]{11}$/.test(id)) {
        setStatus(
          "YouTube動画のURLか11文字の動画IDを入力してください。空欄ならサンプルを使います。",
        );
        return;
      }
    }
    const videos = id
      ? [{ ...samples[0], id, title: "比較用動画", durationSeconds: 0 }]
      : samples;
    events.current = [];
    began.current = null;
    creation.current = null;
    viewed.current = null;
    setSweep("変更なし");
    setStarted(false);
    setMaximized(false);
    setStatus("");
    setTrial((previous) => ({
      id: target,
      run: (previous?.run ?? 0) + 1,
      videos,
    }));
  }

  function start() {
    began.current = geometry(area.current);
    flushSync(() => setStarted(true));
    player.current?.startAt(0, 0);
    // 本体の開始操作と同じ位置へ合わせる。
    if (custom) showStage();
    else window.scrollTo({ top: 0 });
  }

  function setRatioValue(value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    const size = { width: value * ratioHeight, height: ratioHeight };
    const previous = activeDimensions.current;
    if (validDimensions(size) && Math.abs(size.width - previous.width) > 1e-7)
      setSweep(size.width > previous.width ? "広げる" : "狭める");
    setRatio(value);
  }

  function applyRatio(value: number) {
    setRatioInput(null);
    setRatioValue(value);
  }

  const phase = () =>
    !creation.current
      ? "生成待ち"
      : creation.current.resized
        ? "リサイズ後"
        : "初期生成";

  useLayoutEffect(() => {
    viewed.current = null;
  }, [dimensionMode, ratio, ratioHeight, freeWidth, freeHeight]);

  useEffect(() => {
    if (!custom) return;
    let frame = 0;
    const capture = () => {
      const current = geometry(area.current);
      const available = readAvailableArea(safeArea.current!);
      const top =
        (current.visualViewport?.offsetTop ?? 0) + available.insets.top;
      const iframe = current.iframe;
      if (viewed.current?.current.orientation !== current.orientation)
        viewed.current = null;
      // 操作パネルを開くためのスクロールで表示領域が変わる前の値を残す。
      if (
        iframe &&
        creation.current &&
        (dimensionMode !== "maximum" ||
          !dimensionsDiffer(dimensions, available)) &&
        iframe.y >= top - 2 &&
        iframe.y + Math.min(iframe.height, available.height) <=
          top + available.height + 2
      ) {
        viewed.current = {
          current,
          requested: dimensions,
          available,
          phase: phase(),
          rotated: creation.current.rotated,
        };
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(capture);
    };
    window.addEventListener("scroll", schedule, { passive: true });
    window.visualViewport?.addEventListener("scroll", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, [custom, dimensions, dimensionMode, started]);

  function showStage() {
    stage.current?.scrollIntoView({ block: "start" });
  }

  const sortedRecords = useMemo(() => sortObservations(records), [records]);
  const boundaries = useMemo(() => observedBoundaries(records), [records]);
  const report = useMemo(
    () =>
      JSON.stringify(
        {
          version,
          environment,
          userAgent: navigator.userAgent,
          observations: sortedRecords,
          boundaries,
          limitation:
            "映像内部の位置・寸法はクロスオリジンのため取得できません。見え方は利用者の記録です。",
        },
        null,
        2,
      ),
    [environment, sortedRecords, boundaries],
  );

  function record(result: string) {
    if (!trial) return;
    const atRecord = geometry(area.current);
    const observation = custom ? viewed.current : null;
    const current = observation?.current ?? atRecord;
    const size = custom ? (observation?.requested ?? dimensions) : null;
    const usableArea = observation?.available ?? available;
    const observedPhase = observation?.phase ?? phase();
    const rotated = observation?.rotated ?? creation.current?.rotated ?? false;
    const mismatch =
      size && current.iframe && current.shell
        ? dimensionsDiffer(size, current.iframe) ||
          dimensionsDiffer(size, current.shell)
        : null;
    const overflow = size && usableArea ? exceedsArea(size, usableArea) : null;
    const comparison =
      custom &&
      dimensionMode === "ratio" &&
      requestValid &&
      mismatch === false &&
      overflow === false &&
      current.iframe?.ratio &&
      creation.current
        ? {
            ratio: current.iframe.ratio,
            conditions: [
              `v${version}`,
              trial.videos[0].id,
              environment || "実機情報なし",
              navigator.userAgent,
              current.mode,
              `生成時 ${creation.current.geometry.orientation} → 観察時 ${current.orientation}`,
              rotated ? "回転あり" : "回転なし",
              observedPhase,
              sweep,
              `高さ ${size!.height}px`,
              `利用可能 ${formatSize(usableArea!)}`,
              `倍率 ${current.visualViewport?.scale ?? 1}`,
            ],
          }
        : undefined;
    const entry = {
      at: new Date().toISOString(),
      version,
      environment,
      userAgent: navigator.userAgent,
      case: trial.id,
      name: custom ? dimensionModes[dimensionMode] : configured.name,
      videoId: trial.videos[0].id,
      run: trial.run,
      started,
      maximized: custom ? dimensionMode === "maximum" : maximized,
      result,
      symmetricMargins: result === results[0] && symmetricMargins,
      note,
      began: began.current,
      generated: creation.current && { ...creation.current },
      phase: observedPhase,
      rotated,
      sweep: custom && dimensionMode === "ratio" ? sweep : null,
      requested: size && { ...size, ratio: size.width / size.height },
      mismatch,
      overflow,
      available: usableArea,
      current,
      atRecord,
      comparison,
      events: [...events.current],
    };
    const next = [...records, entry];
    setRecords(next);
    try {
      localStorage.setItem(reportKey, JSON.stringify({ observations: next }));
      setStatus(`${result}を記録しました。`);
    } catch {
      setStatus(
        "画面には記録しましたが、ブラウザへ保存できません。閉じる前に結果をコピーしてください。",
      );
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setStatus("結果をコピーしました。このチャットへ貼り付けてください。");
    } catch {
      setStatus(
        "自動コピーできませんでした。下の結果欄を選択してコピーしてください。",
      );
    }
  }

  return (
    <div
      className={`app-shell layout-lab ${maximized ? "video-maximized" : ""} layout-case-${trial?.id ?? "A"}`}
    >
      <div className="layout-lab-safe-area" ref={safeArea} aria-hidden="true" />
      <header className="header">
        <div className="header-inner">
          <a className="brand" href="/">
            YoutubeKit
          </a>
          <span>表示ずれの比較 v{version}</span>
        </div>
      </header>
      <main
        className={`main playing-main ${custom ? "layout-dimension-main" : ""}`}
        ref={area}
      >
        <div
          className={custom ? "layout-dimension-stage" : undefined}
          ref={stage}
        >
          {trial && (configured.id !== "F" || started) && (
            <Player
              key={trial.run}
              ref={player}
              videos={trial.videos}
              playbackPositions={{}}
              saveIntervalSeconds={0}
              resumePlaybackPosition={false}
              active={started || custom}
              onClose={() => {
                player.current?.endSession();
                setTrial(null);
                setStarted(false);
                setMaximized(false);
              }}
              videoMaximized={maximized}
              onToggleVideoMaximized={
                custom ? undefined : () => setMaximized((value) => !value)
              }
              diagnosticSizing={configured.sizing}
              diagnosticDimensions={custom ? dimensions : undefined}
              onLayoutDiagnostic={onLayout}
            />
          )}
        </div>
        <section className="layout-lab-controls">
          <h1>横画面の表示ずれを比較</h1>
          <div className="layout-lab-actions">
            <button
              className="secondary"
              aria-pressed={labMode === "cases"}
              onClick={() => setLabMode("cases")}
            >
              A〜G の比較
            </button>
            <button
              className="secondary"
              aria-pressed={labMode === "dimensions"}
              onClick={() => setLabMode("dimensions")}
            >
              アスペクト比検証
            </button>
            <button
              className="text-button"
              onClick={() => {
                setLabMode("cases");
                setChoice("A");
                prepare("A");
              }}
            >
              現行のプレーヤー条件 A に戻す
            </button>
          </div>
          <details>
            <summary>動画・実機情報</summary>
            <label>
              実機情報
              <input
                value={environment}
                onChange={(event) => setEnvironment(event.target.value)}
              />
            </label>
          </details>
          {labMode === "cases" ? (
            <>
              <label>
                動画URLまたはID（空欄ならサンプル）
                <input
                  value={videoInput}
                  onChange={(event) => setVideoInput(event.target.value)}
                  placeholder="https://www.youtube.com/watch?v=…"
                />
              </label>
              <label>
                比較条件
                <select
                  value={choice}
                  onChange={(event) => setChoice(event.target.value as CaseId)}
                >
                  {cases.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}：{item.name}
                    </option>
                  ))}
                </select>
              </label>
              <p>{selected.description}</p>
            </>
          ) : (
            <>
              <label>
                寸法モード
                <select
                  value={dimensionMode}
                  onChange={(event) => {
                    setDimensionMode(event.target.value as DimensionMode);
                    setSweep("変更なし");
                  }}
                >
                  {Object.entries(dimensionModes).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {dimensionMode === "ratio" && (
                <>
                  <div className="layout-lab-actions">
                    {ratioPresets.map(([label, value]) => (
                      <button
                        key={label}
                        className="secondary"
                        aria-pressed={ratio === value}
                        onClick={() => applyRatio(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="layout-lab-fields">
                    <label>
                      比率（幅 ÷ 高さ）
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        aria-invalid={!ratioInputValid}
                        value={ratioInput ?? +ratio.toFixed(8)}
                        onChange={(event) => {
                          setRatioInput(event.target.value);
                          setRatioValue(event.target.valueAsNumber);
                        }}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                    </label>
                    <label>
                      高さ（CSS px）
                      <input
                        type="number"
                        inputMode="decimal"
                        min="200"
                        step="any"
                        value={Number.isNaN(ratioHeight) ? "" : ratioHeight}
                        onChange={(event) => {
                          setRatioHeight(event.target.valueAsNumber);
                          setSweep("変更なし");
                        }}
                      />
                    </label>
                  </div>
                  <input
                    aria-label="アスペクト比スライダー"
                    type="range"
                    min={Math.min(0.5, ratio)}
                    max={Math.max(3, ratio)}
                    step="0.001"
                    value={ratio}
                    onChange={(event) => applyRatio(event.target.valueAsNumber)}
                  />
                  <div className="layout-lab-actions">
                    <button
                      className="secondary"
                      disabled={preset(-1) === undefined}
                      onClick={() => applyRatio(preset(-1)!)}
                    >
                      前の比率
                    </button>
                    {[-0.05, -0.01, 0.01, 0.05].map((step) => (
                      <button
                        key={step}
                        className="secondary"
                        disabled={ratio + step <= 0}
                        onClick={() => applyRatio(+(ratio + step).toFixed(8))}
                      >
                        {step > 0 ? "+" : ""}
                        {step}
                      </button>
                    ))}
                    <button
                      className="secondary"
                      disabled={preset(1) === undefined}
                      onClick={() => applyRatio(preset(1)!)}
                    >
                      次の比率
                    </button>
                  </div>
                </>
              )}
              {dimensionMode === "free" && (
                <div className="layout-lab-fields">
                  <label>
                    幅（CSS px）
                    <input
                      type="number"
                      inputMode="decimal"
                      min="200"
                      step="any"
                      value={Number.isNaN(freeWidth) ? "" : freeWidth}
                      onChange={(event) =>
                        setFreeWidth(event.target.valueAsNumber)
                      }
                    />
                  </label>
                  <label>
                    高さ（CSS px）
                    <input
                      type="number"
                      inputMode="decimal"
                      min="200"
                      step="any"
                      value={Number.isNaN(freeHeight) ? "" : freeHeight}
                      onChange={(event) =>
                        setFreeHeight(event.target.valueAsNumber)
                      }
                    />
                  </label>
                </div>
              )}
              <p>
                {!ratioInputValid && dimensionMode === "ratio"
                  ? "比率には正の数を入力してください。"
                  : requestValid
                    ? `指定 ${formatRatio(dimensions.width / dimensions.height)} / ${formatSize(dimensions)}`
                    : "幅・高さともに200 CSS px以上が必要です。適用中の寸法を維持します。"}
                {available && ` ／ 利用可能 ${formatSize(available)}`}
              </p>
              {requestValid &&
                available &&
                exceedsArea(dimensions, available) && (
                  <p role="status">
                    指定寸法は画面内に収まりません。寸法は維持します。全体を見るには高さや幅を下げてください。
                  </p>
                )}
            </>
          )}
          <div className="layout-lab-actions">
            <button
              className="secondary"
              disabled={labMode === "dimensions" && !requestValid}
              onClick={() => prepare()}
            >
              {labMode === "cases"
                ? "1. この条件で準備・やり直し"
                : "指定寸法で iframe を生成し直す"}
            </button>
            <button
              className="primary"
              disabled={!trial || started}
              onClick={start}
            >
              2. 再生開始
            </button>
            {custom && (
              <button className="secondary" onClick={showStage}>
                映像へ移動
              </button>
            )}
          </div>
          <p>
            適用中{" "}
            {custom
              ? `${dimensionModes[dimensionMode]} ／ ${phase()}`
              : trial
                ? `${configured.id} ${configured.name}`
                : "未準備"}
            {trial && ` ／ 動画 ${trial.videos[0].id}`}
          </p>
          {custom &&
            preview?.shell &&
            preview.iframe &&
            (dimensionsDiffer(dimensions, preview.shell) ||
              dimensionsDiffer(dimensions, preview.iframe)) && (
              <p role="status">
                指定寸法と実測寸法が一致していません。「現在の寸法」で確認できます。
              </p>
            )}
          <label className="layout-margin-check">
            <input
              type="checkbox"
              checked={symmetricMargins}
              onChange={(event) => setSymmetricMargins(event.target.checked)}
            />
            左右均等な余白あり（正常時）
          </label>
          <details>
            <summary>観察メモ</summary>
            <textarea
              aria-label="観察メモ"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="例：停止中も右端が見切れる。"
            />
          </details>
          <div className="layout-lab-actions">
            {results.map((result) => (
              <button
                key={result}
                className="secondary"
                disabled={
                  !trial ||
                  (custom && !requestValid && result !== results[3]) ||
                  (!started && result !== results[3])
                }
                onClick={() => record(result)}
              >
                {result}
              </button>
            ))}
          </div>
          <p role="status">{status}</p>
          <details>
            <summary>現在の寸法</summary>
            {preview && (
              <p>
                {preview.mode}・{preview.orientation}向き ／ 外枠{" "}
                {preview.shell && formatSize(preview.shell)} ／ iframe{" "}
                {preview.iframe &&
                  `${formatSize(preview.iframe)} (${formatRatio(preview.iframe.ratio ?? 0)})`}
              </p>
            )}
            <pre>{JSON.stringify(preview, null, 2)}</pre>
          </details>
          <details>
            <summary>記録一覧・観測境界（{records.length}件）</summary>
            <ol>
              {sortedRecords.map((entry, index) => (
                <li key={`${entry.at}-${index}`}>
                  {entry.current?.iframe
                    ? `${formatRatio(entry.current.iframe.width / entry.current.iframe.height)} ／ ${formatSize(entry.current.iframe)}`
                    : "実測なし"}
                  {" ／ "}
                  {entry.name}・{entry.result}
                  {entry.symmetricMargins && "（左右均等な余白）"}
                  {entry.current?.mode &&
                    ` ／ ${entry.current.mode} ${entry.current.orientation ?? ""}`}
                  {entry.phase && ` ／ ${entry.phase}`}
                  {entry.sweep && ` ／ ${entry.sweep}`}
                  {entry.mismatch && " ／ 指定と実測に差あり"}
                  {entry.overflow && " ／ 画面外にはみ出し"}
                  {entry.note && ` ／ ${entry.note}`}
                </li>
              ))}
            </ol>
            {boundaries.length ? (
              <ul>
                {boundaries.map(({ conditions, boundary }) => (
                  <li key={JSON.stringify(conditions)}>
                    <div>
                      {boundary
                        ? `境界候補 ${formatRatio(boundary.lower)} ～ ${formatRatio(boundary.upper)}（${boundary.widerIsNormal ? "広い側が正常" : "狭い側が正常"}）`
                        : "結果が単調でないか、同じ比率で観察結果が異なります。境界は未確定です。"}
                    </div>
                    <small>
                      {conditions
                        .filter((_, index) => index !== 3)
                        .join(" ／ ")}
                    </small>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                比較可能な条件で正常と異常の両方を記録すると、実測比率から境界候補を表示します。
              </p>
            )}
          </details>
          <button
            className="primary"
            disabled={!records.length}
            onClick={() => void copy()}
          >
            3. 結果をまとめてコピー
          </button>
          <details>
            <summary>コピー用の結果</summary>
            <textarea
              className="layout-lab-report"
              readOnly
              value={report}
              onFocus={(event) => event.currentTarget.select()}
            />
          </details>
          <p>記録はこのブラウザに保存され、開き直すと自動で読み込まれます。</p>
          <a href="/?lab">従来の連続再生検証へ</a>
        </section>
      </main>
    </div>
  );
}
