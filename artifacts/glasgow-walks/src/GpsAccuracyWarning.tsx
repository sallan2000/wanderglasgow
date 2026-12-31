// An estimated radius over 100 metres may make the chosen start misleading.
export const GPS_ACCURACY_WARNING_METRES = 100;

export function isGpsAccuracyPoor(accuracy: number | null | undefined): accuracy is number {
  return typeof accuracy === 'number' && Number.isFinite(accuracy)
    && accuracy > GPS_ACCURACY_WARNING_METRES;
}

type Props = {
  accuracy: number | null | undefined;
  onRetry: () => void;
  onChooseFixedStart: () => void;
  fixedStartLabel?: string;
};

export function GpsAccuracyWarning({ accuracy, onRetry, onChooseFixedStart, fixedStartLabel = 'Choose a fixed start' }: Props) {
  const unknown = typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0;
  if (!unknown && !isGpsAccuracyPoor(accuracy)) return null;
  return (
    <div role="status" data-testid="gps-accuracy-warning">
      <p>{unknown ? 'Your device did not provide a usable accuracy estimate. Your location has not been verified; check the start before setting off.' : `Your device estimates your location may be off by about ${Math.ceil(accuracy!)} metres. Your actual location may differ; check the start before setting off.`}</p>
      <div className="gps-actions">
        <button className="chip" type="button" onClick={onRetry}>Retry location</button>
        <button className="chip" type="button" onClick={onChooseFixedStart}>{fixedStartLabel}</button>
      </div>
    </div>
  );
}
