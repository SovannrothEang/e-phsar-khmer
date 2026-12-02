"use client";

import { useEffect, useState } from "react";

/**
 * Scrollspy for a list of section ids. The active id follows the last section
 * whose top has crossed the sticky header offset. At the page bottom the last
 * section wins so the final link does not snap back. The setter lets a click
 * select a link immediately, before the browser's scroll settles.
 */
export function useActiveSection(ids: string[], offset = 96) {
  const [activeId, setActiveId] = useState<string | null>(ids[0] ?? null);
  const key = ids.join("\u0000");

  useEffect(() => {
    const sectionIds = key ? key.split("\u0000") : [];
    if (sectionIds.length === 0) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      let next = sectionIds[0];
      for (const id of sectionIds) {
        const element = document.getElementById(id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= offset) next = id;
        else break;
      }

      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      if (atBottom) next = sectionIds[sectionIds.length - 1];
      setActiveId(next);
    };
    const onScroll = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [key, offset]);

  return [activeId, setActiveId] as const;
}
