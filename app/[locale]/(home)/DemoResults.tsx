import s from './weaver-home.module.css';

// Both examples are fixed, responsive artwork. No markup from a model is executed.
export function Poster() {
  return (
    <svg className={s.poster} role="img" viewBox="0 0 540 320"
      aria-label="Lights out, eyes up! A vintage poster with Saturn over the hills. Stargazing this Friday at 9 PM in the courtyard.">
      <rect width="540" height="320" fill="#202044" />
      <g fill="#ffe1b4">
        {[[278,57],[320,87],[371,42],[505,99],[473,48],[269,184],[339,174],[492,206],[294,117],[404,206]].map(([x,y]) =>
          <circle key={x} cx={x} cy={y} r="2" />)}
        <path d="M296 24l3 12 11 3-11 3-3 12-3-12-11-3 11-3zM492 145l3 13 13 3-13 3-3 13-3-13-13-3 13-3z" />
        <text x="32" y="44" fontSize="15" letterSpacing="4" fontWeight="600">STARGAZING</text>
        <g fontFamily="Georgia, serif" fontSize="60" letterSpacing="-3">
          <text x="30" y="115">Lights out,</text>
          <text x="30" y="171" fontStyle="italic">eyes up!</text>
        </g>
      </g>
      <g transform="rotate(-26 407 117)">
        <ellipse cx="407" cy="117" rx="116" ry="20" fill="none" stroke="#f9b682" strokeWidth="7" />
        <circle cx="407" cy="117" r="65" fill="#ffdca2" />
        <path d="M342 117h130a65 65 0 0 1-130 0" fill="#ef8965" />
        <path d="M350 85h114M344 102h126M350 148h114" stroke="#d05c50" opacity=".65" strokeWidth="5" />
        <path d="M291 117a116 20 0 0 0 232 0" fill="none" stroke="#ffe1b4" strokeWidth="8" />
      </g>
      <path d="M0 215l52-29 110 45 83-37 36 13 34-18 65 33 95-40 65 22v116H0Z" fill="#946080" />
      <path d="M0 225l80-26 110 47 114-29 45 18 88-25 103 17v93H0Z" fill="#ec956d" />
      <path d="M0 235l54-15 118 35 159-13 67 6 142-39v111H0Z" fill="#13142e" />
      <path d="M32 267h476" stroke="#f7c49f" />
      <text x="270" y="298" textAnchor="middle" fontWeight="600" fontSize="18" letterSpacing="2.4"
        fill="#ffe1b4">FRIDAY · 9 PM · THE COURTYARD</text>
    </svg>
  );
}

export function SkyJournal() {
  return (
    <div className={s.artifact}>
      <div>Sky journal <span>Preview</span></div>
      <div className={s.journal}>
        <strong>Friday night</strong>
        <div>
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <path d="M22 3a14 14 0 1 0 9 19A15 15 0 0 1 22 3" fill="#fff3d7" />
          </svg>
          Moon <span>9:04 PM</span>
        </div>
        <div>
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <circle cx="17" cy="17" r="10" fill="#f9bb88" />
            <ellipse cx="17" cy="17" rx="17" ry="4" transform="rotate(-28 17 17)"
              stroke="#ffe4b0" strokeWidth="2" fill="none" />
          </svg>
          Saturn <span>9:32 PM</span>
        </div>
      </div>
    </div>
  );
}
