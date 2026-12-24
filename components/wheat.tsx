/** A row of drawn wheat. Decorative, so hidden from assistive technology. */
const KERNELS = [0, 1, 2, 3, 4, 5, 6];
function Stalk({ x, scale, lean, tone }: { x: number; scale: number; lean: number; tone: string }) {
  return (
    <g transform={`translate(${x} 172) rotate(${lean}) scale(${scale})`} className={tone}>
      <path className="stem" d="M0 0C-2 -40 2 -70 0 -150" />
      <path className="leaf" d="M0 -26C14 -44 30 -52 44 -50C32 -44 16 -32 0 -18Z" />
      {KERNELS.map((k) => {
        const y = -78 - k * 11;
        return [-1, 1].map((side) => (
          <g key={`${k}${side}`} transform={`translate(${side * 1.5} ${y}) rotate(${side * (34 - k * 2)})`}>
            <path className="awn" d="M0 -20L0 -46" />
            <path className="kernel" d="M0 0C8 -5 8 -17 0 -25C-8 -17 -8 -5 0 0Z" />
          </g>
        ));
      })}
      <path className="awn" d="M0 -170L0 -196" />
      <path className="kernel" d="M0 -150C7 -156 7 -168 0 -176C-7 -168 -7 -156 0 -150Z" />
    </g>
  );
}
const BACK = [22, 78, 128, 186, 238, 292, 350, 402, 458].map((x, i) => ({ x, scale: 0.6 + ((i * 7) % 5) * 0.035, lean: ((i * 5) % 9) - 3, tone: "back" }));
const FRONT = [48, 106, 158, 214, 266, 322, 378, 432].map((x, i) => ({ x, scale: 0.74 + ((i * 3) % 4) * 0.045, lean: ((i * 7) % 11) - 4, tone: "front" }));
export function Wheat() {
  return (
    <svg className="wheat" viewBox="0 0 480 168" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      {[...BACK, ...FRONT].map((s) => <Stalk key={s.tone + s.x} {...s} />)}
    </svg>
  );
}
