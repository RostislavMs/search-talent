"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Draws a full-size page in a small frame: the content is laid out at a real
 * page width (phone, tablet or desktop, by breakpoint) and scaled down to the
 * frame's width, then clipped at the frame's height. The scale classes are a
 * first guess for the server render; once mounted the exact scale is measured
 * and kept in step with the frame's width. Scaling is a transform, so it never
 * shifts the layout around the frame.
 */
export default function ScaledPreview({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    const page = pageRef.current;
    if (!frame || !page) {
      return;
    }

    const update = () => {
      const pageWidth = page.offsetWidth;
      if (pageWidth > 0) {
        setScale(frame.clientWidth / pageWidth);
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frameRef} className={`relative overflow-hidden ${className}`}>
      <div
        ref={pageRef}
        className="absolute left-0 top-0 w-[420px] origin-top-left scale-[0.75] sm:w-[720px] sm:scale-[0.8] lg:w-[1200px] lg:scale-[0.36]"
        style={scale === null ? undefined : { scale: String(scale) }}
      >
        {children}
      </div>
    </div>
  );
}
