import { StarPoster } from '@/components/marketing/weaver/StarPoster';
import s from './weaver-home.module.css';

// Both examples are fixed, responsive artwork. No markup from a model is executed.
export function Poster() {
  return <StarPoster className={s.poster} venue="courtyard" />;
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
