/**
 * The video being edited, with the regions drawn over it. Regions are placed
 * with the same geometry the player uses, so what is drawn here is what a
 * viewer gets.
 */
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { contentRect, type Rect } from "@rimp/web";
import type { Region } from "@rimp/spec";
import { addInteraction, clock, moveRegion, regionFromCorners, resizeRegion, type DraftInteraction, type Edges } from "@rimp/authoring";
import { store } from "./store.ts";

const HANDLES: { name: string; edges: Edges }[] = [
  { name: "nw", edges: { left: true, top: true } },
  { name: "ne", edges: { right: true, top: true } },
  { name: "sw", edges: { left: true, bottom: true } },
  { name: "se", edges: { right: true, bottom: true } },
];

type Drag =
  | { kind: "draw"; ax: number; ay: number }
  | { kind: "move"; target: DraftInteraction; lastX: number; lastY: number }
  | { kind: "resize"; target: DraftInteraction; edges: Edges };

export const Stage = defineComponent({
  name: "Stage",
  setup() {
    const video = ref<HTMLVideoElement | null>(null);
    const overlay = ref<HTMLDivElement | null>(null);
    const box = ref<Rect>({ x: 0, y: 0, width: 0, height: 0 });
    const drawing = ref<Region | null>(null);
    const playing = ref(false);
    let drag: Drag | null = null;
    let frame = 0;

    const layout = () => {
      const v = video.value;
      if (!v) return;
      const r = contentRect(v.clientWidth, v.clientHeight, v.videoWidth, v.videoHeight);
      box.value = { x: v.offsetLeft + v.clientLeft + r.x, y: v.offsetTop + v.clientTop + r.y, width: r.width, height: r.height };
    };

    const tick = () => {
      const v = video.value;
      if (v) store.timeMs = Math.round(v.currentTime * 1000);
      frame = playing.value ? requestAnimationFrame(tick) : 0;
    };
    const seek = (ms: number) => {
      const v = video.value;
      if (!v || !store.video) return;
      v.currentTime = Math.min(Math.max(0, ms), store.video.durationMs) / 1000;
      store.timeMs = Math.round(v.currentTime * 1000);
    };
    // Selecting an interaction outside its interval moves the video to where it starts.
    watch(
      () => store.selected,
      (key) => {
        const i = store.draft.interactions.find((x) => x.key === key);
        if (i && (store.timeMs < i.start || store.timeMs >= i.end)) {
          video.value?.pause();
          seek(i.start);
        }
      },
    );

    let observer: ResizeObserver | undefined;
    onMounted(() => {
      window.addEventListener("resize", layout);
      if (typeof ResizeObserver === "function" && video.value) {
        observer = new ResizeObserver(layout);
        observer.observe(video.value);
      }
    });
    onBeforeUnmount(() => {
      window.removeEventListener("resize", layout);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    });

    /** A pointer's place as fractions of the picture. */
    const at = (e: PointerEvent): [number, number] => {
      const r = overlay.value!.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    const begin = (e: PointerEvent, next: Drag) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      video.value?.pause();
      drag = next;
      overlay.value!.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const [x, y] = at(e);
      if (drag.kind === "draw") drawing.value = regionFromCorners(drag.ax, drag.ay, x, y);
      else if (drag.kind === "move") {
        drag.target.region = moveRegion(drag.target.region, x - drag.lastX, y - drag.lastY);
        drag.lastX = x;
        drag.lastY = y;
      } else drag.target.region = resizeRegion(drag.target.region, drag.edges, x, y);
    };
    const end = (e: PointerEvent) => {
      if (!drag) return;
      overlay.value?.releasePointerCapture(e.pointerId);
      if (drag.kind === "draw" && drawing.value && store.video) {
        // A click without a drag draws nothing.
        if (drawing.value.w >= 0.02 && drawing.value.h >= 0.02) {
          store.selected = addInteraction(store.draft, drawing.value, store.timeMs, store.video.durationMs).key;
        }
      }
      drawing.value = null;
      drag = null;
    };

    const place = (r: Region) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

    return () => {
      const v = store.video;
      if (!v) return h("div", { class: "stage empty" }, "Open a video to begin.");
      const visible = store.draft.interactions.filter((i) => i.key === store.selected || (store.timeMs >= i.start && store.timeMs < i.end));
      return h("div", { class: "stage" }, [
        h("div", { class: "screen" }, [
          h("video", {
            ref: video,
            src: v.url,
            playsinline: true,
            preload: "auto",
            "data-test": "edit-video",
            onLoadedmetadata: layout,
            onPlay: () => {
              playing.value = true;
              tick();
            },
            onPause: () => {
              playing.value = false;
              tick();
            },
            onSeeked: tick,
            onTimeupdate: tick,
          }),
          h(
            "div",
            {
              ref: overlay,
              class: "regions",
              "data-test": "regions",
              style: { left: `${box.value.x}px`, top: `${box.value.y}px`, width: `${box.value.width}px`, height: `${box.value.height}px` },
              onPointerdown: (e: PointerEvent) => {
                const [x, y] = at(e);
                begin(e, { kind: "draw", ax: x, ay: y });
              },
              onPointermove: move,
              onPointerup: end,
              onPointercancel: end,
            },
            [
              ...visible.map((i) => {
                const selected = i.key === store.selected;
                const off = store.timeMs < i.start || store.timeMs >= i.end;
                return h(
                  "div",
                  {
                    key: i.key,
                    class: ["region", { selected, off }],
                    "data-test": `region-${i.id}`,
                    style: place(i.region),
                    onPointerdown: (e: PointerEvent) => {
                      store.selected = i.key;
                      const [x, y] = at(e);
                      begin(e, { kind: "move", target: i, lastX: x, lastY: y });
                    },
                  },
                  [
                    h("span", { class: "region-label" }, i.label || i.id),
                    ...(selected ? HANDLES.map((hd) => h("span", { class: `handle ${hd.name}`, "data-test": `handle-${hd.name}`, onPointerdown: (e: PointerEvent) => begin(e, { kind: "resize", target: i, edges: hd.edges }) })) : []),
                  ],
                );
              }),
              drawing.value ? h("div", { class: "region drawing", style: place(drawing.value) }) : null,
            ],
          ),
        ]),
        h("div", { class: "transport" }, [
          h("button", { type: "button", "data-test": "play", onClick: () => (video.value?.paused ? void video.value.play() : video.value?.pause()) }, playing.value ? "Pause" : "Play"),
          h("button", { type: "button", title: "Back a tenth of a second", onClick: () => seek(store.timeMs - 100) }, "−0.1 s"),
          h("button", { type: "button", title: "Forward a tenth of a second", onClick: () => seek(store.timeMs + 100) }, "+0.1 s"),
          h("input", {
            type: "range",
            class: "scrub",
            "aria-label": "Position in the video",
            "data-test": "scrub",
            min: 0,
            max: v.durationMs,
            step: 10,
            value: store.timeMs,
            onInput: (e: Event) => seek(Number((e.target as HTMLInputElement).value)),
          }),
          h("span", { class: "clock", "data-test": "clock" }, `${clock(store.timeMs)} / ${clock(v.durationMs)}`),
        ]),
        h("p", { class: "hint" }, "Pause where a button appears in the video, then drag a rectangle over it."),
      ]);
    };
  },
});
