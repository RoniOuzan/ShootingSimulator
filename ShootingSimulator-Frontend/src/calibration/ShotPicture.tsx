/** What to measure: a tape from the shooter, where the ball lands, and where it comes down past the target's height. */
export default function ShotPicture({ targetHeight }: { targetHeight: number }) {
  return (
    <svg className="shot-picture" viewBox="0 0 340 176" role="img" aria-label={`A ball's path: A is where it lands, B is where it comes down past ${targetHeight} m`}>
      <line x1="16" y1="62" x2="324" y2="62" className="pic-height" />
      <text x="20" y="55" className="pic-note">{targetHeight} m</text>
      <path d="M34 100 Q150 -60 262 132" className="pic-path" />
      <rect x="18" y="98" width="30" height="34" rx="4" className="pic-shooter" />
      <line x1="34" y1="132" x2="324" y2="132" className="pic-tape" />
      {Array.from({ length: 15 }, (_, i) => <line key={i} x1={34 + i * 20} y1="132" x2={34 + i * 20} y2={i % 5 ? 136 : 140} className="pic-tape" />)}
      <text x="34" y="153" className="pic-label" textAnchor="middle">0</text>
      <line x1="210" y1="62" x2="210" y2="132" className="pic-drop" />
      <circle cx="210" cy="62" r="5.5" className="pic-b" />
      <circle cx="262" cy="132" r="5.5" className="pic-a" />
      <text x="262" y="154" className="pic-letter a" textAnchor="middle">A</text>
      <text x="210" y="154" className="pic-letter b" textAnchor="middle">B</text>
      <text x="179" y="171" className="pic-note" textAnchor="middle">both read off the tape</text>
    </svg>
  );
}
