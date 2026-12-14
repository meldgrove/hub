import { memo, useId } from "react";

// The same hand-drawn pine at different scales along the two shores.
const pine =
  "M-1 0v-14l-11 4 3-4-7 1 7-6-3 1 6-7-8 3 5-6-2 1 6-6-7 2 6-7-2 1 5-7-7 3 7-9-3 1 4-6-6 2 6-9-3 2 4-8-3 2 4-12 4 12-3-2 4 8-3-2 6 9-6-2 4 6-3-1 7 9-7-3 5 7-2-1 6 7-7-2 6 6-2-1 5 6-8-3 6 7-3-1 7 6-7-1 3 4-11-4V0Z";
const trees = [
  [5, 135, 1.3],
  [27, 139, 1.67],
  [48, 140, 1.14],
  [61, 143, 0.72],
  [75, 143, 0.48],
  [325, 143, 0.51],
  [343, 142, 0.9],
  [362, 138, 1.23],
  [387, 136, 1.55],
  [400, 136, 1],
  [48, 94, 0.6],
  [56, 96, 0.37],
  [65, 96, 0.53],
  [73, 97, 0.31],
  [80, 98, 0.45],
  [88, 99, 0.29],
  [98, 99, 0.36],
  [110, 100, 0.22],
  [297, 103, 0.26],
  [307, 102, 0.4],
  [317, 101, 0.33],
  [328, 100, 0.58],
  [336, 99, 0.37],
  [348, 99, 0.6],
] as const;
const rays = Array.from({ length: 32 }, (_, i) => (
  <path key={i} transform={`rotate(${i * 11.25})`} d={i % 2 ? "M0-19v-3" : "M0-19v-7"} />
));
const stars = [
  [42, 15],
  [61, 37],
  [82, 21],
  [114, 36],
  [136, 12],
  [176, 24],
  [196, 12],
  [236, 29],
  [247, 10],
  [298, 36],
  [327, 16],
  [359, 34],
  [211, 37],
  [95, 43],
  [127, 26],
  [313, 22],
] as const;

/** A glimpse of the bench before the whole print is revealed. */
export function Bench() {
  return (
    <svg
      aria-hidden
      className="w-24 max-w-full"
      viewBox="0 0 110 64"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g fill="currentColor" stroke="none">
        <path d={pine} transform="translate(14 56) scale(.36)" />
        <path d={pine} transform="translate(29 56) scale(.67)" />
        <path d={pine} transform="translate(46 56) scale(.46)" />
        <path d="M56 41h33v4H56zm-2 8h37v2H54z" />
        <path d="M65 36l-4-5 7 3q4 0 6-4 4-2 5 2l4 1-4 1q-2 7-10 5Z" />
        <circle cx="76.5" cy="32" r=".8" fill="var(--card)" />
      </g>
      <path
        d="M2 57h103M27 60h31m11 1h10m16-4-3-7m4 7 5-6M70 39v3m5-4v3M62 15q5 0 8 4 2-6 7-5m6-4q3 0 5 3 2-4 5-4"
        strokeWidth="1.25"
      />
      <path d="M59 44v13m27-13v13" strokeWidth="1.8" />
    </svg>
  );
}

/** A still print in two inks. The bench stays in the same spot after dark. */
export const Lake = memo(function Lake({
  night = false,
  className,
}: {
  night?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className}
      viewBox="0 0 400 160"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <path id={id} d={pine} fill="currentColor" stroke="none" />
      </defs>
      {night ? (
        <g fill="currentColor" stroke="none">
          <path d="M283 11a18 18 0 1 0 15 28 17 17 0 0 1-15-28Z" />
          {stars.map(([x, y], i) => (
            <circle key={x} cx={x} cy={y} r={i % 3 ? 1 : 1.65} />
          ))}
          <path d="M158 23l1.5 5 4 1-4 1-1.5 5-1.5-5-4-1 4-1Z" />
        </g>
      ) : (
        <>
          <g transform="translate(277 34)" strokeWidth=".9">
            <circle r="15" />
            {rays}
          </g>
          <path d="M83 29q6 0 10 5 2-7 8-8m18-11q5 1 7 5 2-5 7-6m-20 23q4 0 7 4 2-5 7-5" strokeWidth="1.6" />
        </>
      )}
      <path d="M0 65l49-10 48 16 53-20 9 2 24-9 19-12 25 16 9 2 39 19 43-12 25 7 34-17 23 7M59 60l16 8m86-8 41-28-9 13 8-3-9 11 15-10 9 6 7 1 24 13m64-3 15 7 8-2" />
      <path
        strokeWidth=".75"
        d="M208 47l-11 10m15-9-13 12m16-9-11 11m14-9-6 6m14-6-9 8m13-6-10 10m14-8-9 8m14-6-10 9m15-7-10 9m15-7-9 8m12-6-7 7m13-5-6 6"
      />
      <path d="M0 65q64 1 125 11t136-1 139-9M0 85q55-8 178 0t222-8M0 87q100-6 150 1t250-7" />
      <path
        opacity=".6"
        strokeWidth=".8"
        d="M94 79l4-9 3 10 3-7 2 7 4-6 2 7 3-10 3 9 4-5 3 6 3-7 2 7 3-4 2 4 3-6 2 7 4-4 3 5 2-7 3 7 4-6 3 6 3-4 2 5m99 2 3-6 3 6 2-8 2 7 4-5 2 5 3-9 3 9 3-6 3 6 4-10 2 9 3-6 3 6 2-8 4 8 3-10 3 10 3-8 3 7"
      />
      <path fill="currentColor" d="M0 77q60 20 154 24l-82 3-72-6ZM400 83l-73 15-65 9 138-5Z" />
      <path
        strokeWidth=".9"
        d="M93 107h27m-13 3h47m8-18h14m-8 4h16m9-3h31m-6 5h20m-53 4h26m-76 2h45m-8 3h22m32-2h18m2-6h15m-4-4h30m-21-3h11m-3 10h8m-11 9h36m-66 1h16m-40-3h22m-44 4h19m-114 4h30m28-1h12m-5-4h20m-58 16h16m-70-11h19m-25 5h41m-28 4h37m7-4h41m-15 9h19m65-15h36m28-5h34m-21 7h33m-23 5h56m-94-4h22m-11 8h39m-70 3h45m-185 6h50m125 0h46"
      />
      <path d="M273 94h10m-15 4h12m-5 4h11m-19 6h11m-4 7h12m-22 8h12m0 8h17" strokeWidth="1.6" />
      {trees.map(([x, y, k]) => (
        <use key={x + "-" + y} href={"#" + id} transform={`translate(${x} ${y}) scale(${k})`} />
      ))}
      <g fill="currentColor">
        <path d="M0 119q73 26 172 27l-77 6L0 146ZM400 118q-72 26-145 31l145 4ZM0 148q81-6 187 0t213-5v17H0Z" />
        <path d="M181 118h54v6h-54zm-4 12h62v3h-62z" />
      </g>
      <path strokeWidth="2.4" d="M184 121v27m48-27v27m-42-15v12m36-12v11" />
      <path d="M104 149l-3-7 5 5 1-4 2 5m11 1 4-6m39 6-3-7 5 7 4-5m93 7 4-7m8 5-2-5 4 4 5-8m30 7 4-7 2 6" />
    </svg>
  );
});
