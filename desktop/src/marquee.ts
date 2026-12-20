import { useEffect, useRef, useState, type PointerEvent } from "react";

type Box = { left: number; top: number; width: number; height: number };

export function useMarquee(enabled: boolean, commit: (indices: number[]) => void) {
  const [shift, setShift] = useState(false);
  const [box, setBox] = useState<Box>();
  const [hits, setHits] = useState<number[]>([]);
  const drag = useRef<{ x: number; y: number; pointer: number } | null>(null);

  function reset() {
    drag.current = null;
    setBox(undefined);
    setHits([]);
  }

  useEffect(() => {
    if (!enabled) return;
    const clear = () => { setShift(false); reset(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" || (event.key === "Shift" && event.type === "keyup")) clear();
      else if (event.key === "Shift" && event.type === "keydown"
        && !document.querySelector("dialog[open]")
        && !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]'))) {
        setShift(true);
      }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", clear);
      clear();
    };
  }, [enabled]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || !event.shiftKey || event.button !== 0 || !event.isPrimary
      || (event.target instanceof Element && event.target.closest(".video-actions, .mark-artist"))) return;
    event.preventDefault();
    const panel = event.currentTarget;
    panel.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY + panel.scrollTop, pointer: event.pointerId };
  }

  function update(event: PointerEvent<HTMLDivElement>) {
    const origin = drag.current;
    if (!origin || origin.pointer !== event.pointerId) return;
    const panel = event.currentTarget;
    const bounds = panel.getBoundingClientRect();
    const x = Math.max(bounds.left, Math.min(bounds.right, event.clientX));
    const y = Math.max(bounds.top, Math.min(bounds.bottom, event.clientY));
    const start = origin.y - panel.scrollTop;
    const left = Math.min(origin.x, x), right = Math.max(origin.x, x);
    const top = Math.min(start, y), bottom = Math.max(start, y);
    if (right - left < 4 && bottom - top < 4) return [];
    const indices: number[] = [];
    panel.querySelectorAll(".video-card").forEach((card, index) => {
      const rect = card.getBoundingClientRect();
      if (rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom) indices.push(index);
    });
    const clippedTop = Math.max(bounds.top, top);
    const clippedBottom = Math.min(bounds.bottom, bottom);
    setBox({
      left,
      top: clippedTop,
      width: right - left,
      height: Math.max(0, clippedBottom - clippedTop),
    });
    setHits(indices);
    return indices;
  }

  return { shift, box, hits: new Set(hits), handlers: {
    onPointerDown: begin,
    onPointerMove: update,
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const indices = update(event);
      if (!indices) return;
      reset();
      if (indices.length && event.shiftKey) commit(indices);
    },
    onLostPointerCapture: reset,
    onPointerCancel: reset,
  } };
}
