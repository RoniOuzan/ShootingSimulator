import './ProgressOverlay.css';

interface ProgressOverlayProps {
  progress: number; // 0 to 100
  message?: string;
  eta: number | null;
}

// Format milliseconds as "1m 05s" or "12s"
const formatETA = (ms: number) => {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
};

export default function ProgressOverlay({
  progress,
  message = 'Calculating',
  eta,
}: ProgressOverlayProps) {
  const started = progress > 0;

  return (
    <div className="progress-overlay" role="status" aria-live="polite">
      <div className="progress-content">
        <p className="progress-message">{message}</p>

        <div
          className={`progress-bar-container ${started ? '' : 'indeterminate'}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={started ? Math.round(progress) : undefined}
        >
          <div className="progress-bar" style={{ transform: `scaleX(${progress / 100})` }} />
        </div>

        <div className="progress-stats">
          <span className="progress-percentage">{started ? `${Math.round(progress)}%` : 'Starting…'}</span>
          {eta !== null && started && eta > 0 && (
            <span className="progress-eta">{formatETA(eta)} left</span>
          )}
        </div>
      </div>
    </div>
  );
}
