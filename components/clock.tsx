"use client";
import { useEffect, useState } from "react";

/** The time at the bakery, whatever the visitor's own time zone. */
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "America/Panama" });
const day = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/Panama" });

export function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="clock" role="timer" aria-label="Time in Playa Venao">
      <time dateTime={now?.toISOString()}>{now ? time.format(now) : "--:--"}</time>
      <span>{now ? day.format(now) : "\u00a0"}</span>
    </div>
  );
}
