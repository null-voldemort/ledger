import { useEffect } from 'react';

let locks = 0;
let saved: {
  htmlOverflow: string;
  bodyOverflow: string;
  bodyPaddingRight: string;
} | null = null;

export const ScrollLock: React.FC = () => {
  useEffect(() => {
    if (locks === 0) {
      const html = document.documentElement;
      const body = document.body;
      saved = {
        htmlOverflow: html.style.overflow,
        bodyOverflow: body.style.overflow,
        bodyPaddingRight: body.style.paddingRight,
      };
      const beforeWidth = html.clientWidth;
      html.style.overflow = 'hidden';
      body.style.overflow = 'hidden';
      const delta = html.clientWidth - beforeWidth;
      if (delta > 0) {
        const currentPad = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
        body.style.paddingRight = `${currentPad + delta}px`;
      }
    }
    locks++;
    return () => {
      locks = Math.max(0, locks - 1);
      if (locks === 0 && saved) {
        document.documentElement.style.overflow = saved.htmlOverflow;
        document.body.style.overflow = saved.bodyOverflow;
        document.body.style.paddingRight = saved.bodyPaddingRight;
        saved = null;
      }
    };
  }, []);
  return null;
};
