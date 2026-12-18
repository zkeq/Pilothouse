import { useCallback, useLayoutEffect, useRef, useState } from "react";

// Track content height separately from incoming tokens. Catch up in small
// steps only while the reader is following the end of the conversation.
export function useChatScroll(sessionId: string | null, loading: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [scrolled, setScrolled] = useState(false);

  const jump = useCallback(() => {
    following.current = true;
    setScrolled(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || loading) return;
    jump();
    let previous = el.scrollTop;
    let frame = 0;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => {
      frame = 0;
      if (!following.current) return;
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (gap <= 0) return;
      el.scrollTop += reduce.matches || gap < 3 ? gap : Math.ceil(gap * 0.3);
      previous = el.scrollTop;
      if (!reduce.matches && gap >= 3) frame = requestAnimationFrame(follow);
    };
    const observe = new ResizeObserver(() => {
      if (following.current && !frame) frame = requestAnimationFrame(follow);
      if (!following.current) {
        const gap=el.scrollHeight-el.clientHeight-el.scrollTop;
        if (gap<=2) following.current=true;
        setScrolled(gap>16);
      }
    });
    observe.observe(el);
    if (el.firstElementChild) observe.observe(el.firstElementChild);
    const scroll = () => {
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (gap <= 2) following.current = true;
      else if (el.scrollTop < previous - 1) following.current = false;
      previous = el.scrollTop;
      setScrolled(!following.current && gap > 16);
    };
    // Opening details is an explicit request to read this row, not the end.
    const pause = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(".step-group button, .step-group summary, .trace-trigger")) {
        following.current = false;
        setScrolled(el.scrollHeight - el.clientHeight - el.scrollTop > 16);
      }
    };
    el.addEventListener("scroll", scroll, {passive:true});
    el.addEventListener("click", pause, true);
    return () => {
      el.removeEventListener("scroll", scroll);
      el.removeEventListener("click", pause, true);
      observe.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [sessionId, loading, jump]);

  return { scrollRef, scrolled, jump };
}
