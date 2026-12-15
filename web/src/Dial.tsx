// Dial is the one instrument every play screen uses: a half circle of 64
// notches from the card's left word (0) to its right word (63). It can show
// a draggable needle, the scoring bands around a target, and revealed needles.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { DIAL_MAX } from './game';

const WIDTH = 360;
const HEIGHT = 200;
const CX = 180;
const CY = 184;
const RADIUS = 164;
const HUB = 34;

/** Bands drawn around a target, widest first: max distance and the points it earns. */
const BANDS = [
  { distance: 8, points: 2, opacity: 0.22 },
  { distance: 5, points: 3, opacity: 0.42 },
  { distance: 2, points: 4, opacity: 0.85 },
] as const;

export type Marker = { value: number; label: string; tone: 'player' | 'ghost' | 'you' };

type Props = {
  left: string;
  right: string;
  value?: number;
  onChange?: (value: number) => void;
  target?: number;
  /** sweep animates the target band in from the left edge. */
  sweep?: boolean;
  markers?: readonly Marker[];
  idle?: boolean;
  label?: string;
};

const angleOf = (value: number) => Math.PI * (1 - value / DIAL_MAX);
const point = (value: number, radius: number) => ({
  x: CX + radius * Math.cos(angleOf(value)),
  y: CY - radius * Math.sin(angleOf(value)),
});

function wedge(from: number, to: number) {
  const a = Math.max(0, from - 0.5);
  const b = Math.min(DIAL_MAX, to + 0.5);
  const outerA = point(a, RADIUS);
  const outerB = point(b, RADIUS);
  const innerB = point(b, HUB);
  const innerA = point(a, HUB);
  return `M ${outerA.x} ${outerA.y} A ${RADIUS} ${RADIUS} 0 0 1 ${outerB.x} ${outerB.y} L ${innerB.x} ${innerB.y} A ${HUB} ${HUB} 0 0 0 ${innerA.x} ${innerA.y} Z`;
}

const prefersReducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** useTween moves a number towards `to` over `durationMs` with an ease-out curve. */
function useTween(to: number | undefined, from: number, durationMs: number, isActive: boolean) {
  const [shown, setShown] = useState(isActive ? from : to);
  useEffect(() => {
    if (to === undefined || !isActive || prefersReducedMotion()) {
      setShown(to);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / durationMs);
      setShown(from + (to - from) * easeOut(t));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [to, from, durationMs, isActive]);
  return shown;
}

function useIdleSweep(isIdle: boolean) {
  const [value, setValue] = useState(20);
  useEffect(() => {
    if (!isIdle || prefersReducedMotion()) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      setValue(31.5 + 24 * Math.sin((now - start) / 2200));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [isIdle]);
  return value;
}

export function Dial({ left, right, value, onChange, target, sweep = false, markers = [], idle = false, label }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const shownTarget = useTween(target, 0, 1100, sweep);
  const idleValue = useIdleSweep(idle);
  const needle = idle ? idleValue : value;
  const isInteractive = onChange !== undefined;

  function valueAt(event: PointerEvent<SVGSVGElement>) {
    const box = svg.current!.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const y = ((event.clientY - box.top) / box.height) * HEIGHT;
    const angle = Math.atan2(Math.max(0, CY - y), x - CX);
    return Math.round(DIAL_MAX * (1 - angle / Math.PI));
  }

  function onPointer(event: PointerEvent<SVGSVGElement>) {
    if (!onChange) return;
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId);
    else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onChange(Math.min(DIAL_MAX, Math.max(0, valueAt(event))));
  }

  function onKey(event: KeyboardEvent) {
    if (!onChange || value === undefined) return;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[event.key];
    if (event.key === 'Home') onChange(0);
    else if (event.key === 'End') onChange(DIAL_MAX);
    else if (step !== undefined) onChange(Math.min(DIAL_MAX, Math.max(0, value + step)));
    else return;
    event.preventDefault();
  }

  const ticks = Array.from({ length: DIAL_MAX + 1 }, (_, notch) => {
    const isMajor = notch % 8 === 0 || notch === DIAL_MAX;
    const outer = point(notch, RADIUS);
    const inner = point(notch, RADIUS - (isMajor ? 14 : 7));
    return <line key={notch} x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} className={isMajor ? 'tick tick-major' : 'tick'} />;
  });

  const tip = needle === undefined ? null : point(needle, RADIUS - 10);

  return (
    <figure className="dial">
      <div className="dial-ends" aria-hidden="true">
        <span>{left}</span>
        <span>{right}</span>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className={isInteractive ? 'dial-svg is-interactive' : 'dial-svg'}
        onPointerDown={onPointer}
        onPointerMove={onPointer}
        role={isInteractive ? 'slider' : 'img'}
        tabIndex={isInteractive ? 0 : undefined}
        aria-label={label ?? `Dial from ${left} to ${right}`}
        aria-valuemin={isInteractive ? 0 : undefined}
        aria-valuemax={isInteractive ? DIAL_MAX : undefined}
        aria-valuenow={isInteractive ? value : undefined}
        aria-valuetext={isInteractive && value !== undefined ? `${value} of ${DIAL_MAX}, ${left} to ${right}` : undefined}
        onKeyDown={onKey}
      >
        <path d={wedge(0, DIAL_MAX)} className="dial-face" />
        {shownTarget !== undefined &&
          BANDS.map((band) => (
            <path
              key={band.points}
              d={wedge(Math.round(shownTarget) - band.distance, Math.round(shownTarget) + band.distance)}
              className="dial-band"
              style={{ opacity: band.opacity }}
            />
          ))}
        {ticks}
        {markers.map((marker, index) => {
          const end = point(marker.value, RADIUS - 22 - (index % 3) * 12);
          return (
            <g key={`${marker.label}-${index}`} className={`marker marker-${marker.tone}`}>
              <line x1={CX} y1={CY} x2={end.x} y2={end.y} />
              <circle cx={end.x} cy={end.y} r={11} />
              <text x={end.x} y={end.y} dy={4} textAnchor="middle">
                {marker.label}
              </text>
            </g>
          );
        })}
        {tip && (
          <g className="needle">
            <line x1={CX} y1={CY} x2={tip.x} y2={tip.y} />
            <circle cx={tip.x} cy={tip.y} r={isInteractive ? 13 : 7} />
          </g>
        )}
        <circle cx={CX} cy={CY} r={HUB - 8} className="dial-hub" />
      </svg>
      {isInteractive && value !== undefined && <figcaption className="dial-readout">{value}</figcaption>}
    </figure>
  );
}
