"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <section className="panel"><h1>BatchFlow could not load</h1><p>The bakery data is not available right now.</p><button className="primary" onClick={reset}>Try again</button></section>;
}
