import React from 'react';

interface Props {
  busy?: boolean;
  className?: string;
}

/**
 * Decorative clay scene: four inflated bars with a coin resting on the tallest.
 * Purely visual (aria-hidden). While a sign-in request is in flight the bars pulse in turn.
 * Styling lives in index.css under .clay-*.
 */
export const LoginStage: React.FC<Props> = ({ busy = false, className = '' }) => (
  <div aria-hidden="true" className={`clay-scene ${busy ? 'is-busy' : ''} ${className}`}>
    <div className="clay-coin" />
    <div className="clay-bars">
      <span className="clay-bar" style={{ height: '38%', ['--i' as string]: 0 }} />
      <span className="clay-bar" style={{ height: '58%', ['--i' as string]: 1 }} />
      <span className="clay-bar" style={{ height: '78%', ['--i' as string]: 2 }} />
      <span className="clay-bar" style={{ height: '100%', ['--i' as string]: 3 }} />
    </div>
    <div className="clay-base" />
  </div>
);
