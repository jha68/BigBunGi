// A wireframe CRT in the current theme's phosphor and paper colors.
export default function TerminalIllustration() {
  return (
    <svg className="terminal-illustration" viewBox="0 0 286 200" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="crt-grid" width="24" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 6 12 0l12 6-12 6Z" stroke="var(--accent-border)" strokeWidth=".55" />
        </pattern>
        <radialGradient id="crt-grid-fade">
          <stop offset="0" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="crt-floor"><ellipse cx="142" cy="153" rx="136" ry="48" fill="url(#crt-grid-fade)" /></mask>
        <pattern id="crt-keys" width="8" height="7" patternUnits="userSpaceOnUse">
          <rect x="1" y="1" width="5.5" height="4" rx=".7" stroke="currentColor" strokeWidth=".85" />
        </pattern>
      </defs>
      <path d="M0 100h286v100H0z" fill="url(#crt-grid)" mask="url(#crt-floor)" />
      <g stroke="currentColor" strokeLinejoin="round" strokeWidth="1.3">
        {/* Tapered rear housing, then the recessed glass and front controls. */}
        <path d="m71 42 91-18 39 16 5 69-35 28-99-16Z" fill="var(--accent-surface)" />
        <path d="m71 42 89 11 41-13m-41 13 11 84" />
        <path d="m82 38 77 9 29-7-30-11Z" strokeOpacity=".45" />
        <path d="m171 58 22-8m-21 13 21-8m-20 13 21-8m-20 13 20-8m-19 13 20-8m-19 13 19-8" strokeWidth="2.3" />
        <path d="M75 47 155 57l7 73-86-12Z" fill="var(--theme-surface)" />
        <path d="M83 53q-3 0-3 5l1 41q0 5 5 6l59 8q6 1 6-5l-4-41q0-5-5-6Z" fill="var(--accent-surface)" />
        <path d="m86 58 53 7m-51 33 55 8" strokeOpacity=".4" />
        <path d="m91 67 6 5-6 3m10 2 9 1" strokeWidth="2.2" />
        <path d="m91 84 20 3m4 .6 11 1.6m-35-.6 29 4" strokeWidth="1.5" strokeOpacity=".65" />
        <path d="m87 112 20 3m29 4 8 1" strokeWidth="2.6" />
        <circle cx="151" cy="121" r="1.6" fill="currentColor" />
        {/* Pedestal and keyboard share the monitor's projection. */}
        <path d="m113 128 .5 7 25 4 10-5m-46 1 41 6 16-7m-62 4 46 8 21-10-1-3" fill="var(--accent-surface)" />
        <path d="m75 136 81 13 22-11 8 4-44 31-91-18v-5Z" fill="var(--theme-raised)" />
        <path d="m51 150 92 18 43-26m-43 26-1 5" />
        <g transform="matrix(.99 .184 -.88 .53 76 137)">
          <rect width="77" height="20" fill="url(#crt-keys)" stroke="none" />
          <path d="M19 22h39" strokeWidth="2.4" />
        </g>
        <path d="M180 149q22 4 29-6t2-18" strokeOpacity=".65" />
        <path d="m200 121 6-5q3-2 7 0l6 3q3 2 1 4l-8 6q-3 2-6 0l-6-3q-3-2 0-5Z" fill="var(--accent-surface)" />
        <path d="m208 117 5 3-4 3" strokeWidth=".9" />
      </g>
    </svg>
  );
}
