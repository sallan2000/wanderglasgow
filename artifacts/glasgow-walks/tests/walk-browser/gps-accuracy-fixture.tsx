import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GpsAccuracyWarning } from '../../src/GpsAccuracyWarning';

function Fixture() {
  const [accuracy, setAccuracy] = useState<number | null>(250.2);
  const [action, setAction] = useState('');
  return <>
    <GpsAccuracyWarning accuracy={accuracy} onRetry={() => { setAction('retried'); setAccuracy(null); }} onChooseFixedStart={() => setAction('fixed')} />
    <output>{action}</output>
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
