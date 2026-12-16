import lottie from "lottie-web/build/player/lottie_light";
import { useEffect, useRef } from "react";
import type { MotionProps } from "./photo-progress";

// Use the bundled SVG player so offline clients never need a remote WASM runtime.
export function PhotoMotion({ clip, reduced, width }: MotionProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current === null) return;
    const player = lottie.loadAnimation({
      container: box.current,
      renderer: "svg",
      animationData: clip,
      loop: true,
      autoplay: !reduced,
    });
    if (reduced) player.goToAndStop(16, true);
    return () => player.destroy();
  }, [clip, reduced]);
  return <div ref={box} aria-hidden="true" style={{ width, height: (width * 110) / 156 }} />;
}
