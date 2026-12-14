// Small stroke icons for the gameplay buttons. Decorative: the button text is the label.
import type { ReactNode } from "react";

function Icon({ children, fill }: { children: ReactNode; fill?: boolean }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="1.1em"
      height="1.1em"
      aria-hidden="true"
      focusable="false"
      fill={fill ? "currentColor" : "none"}
      stroke={fill ? "none" : "currentColor"}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/** Classic play triangle. */
export const PlayIcon = () => (
  <Icon fill>
    <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" />
  </Icon>
);

/** Two parallel arrows pointing opposite ways. */
export const ShuffleIcon = () => (
  <Icon>
    <path d="M3 8h17M16 4l4 4-4 4" />
    <path d="M21 16H4M8 12l-4 4 4 4" />
  </Icon>
);

/** Two arrows crossing over each other. */
export const ExchangeIcon = () => (
  <Icon>
    <path d="M3 7h3c5 0 7 10 12 10h3M18 13.5l3.500 3.500-3.500 3.500" />
    <path d="M3 17h3c5 0 7-10 12-10h3M18 3.500L21.500 7 18 10.500" />
  </Icon>
);

/** Arrow curving up and to the right. */
export const PassIcon = () => (
  <Icon>
    <path d="M4 20c0-7 4-11 15-11M14 3.5L19.500 9 14 14.500" />
  </Icon>
);

/** Arrow pointing straight down. */
export const RecallIcon = () => (
  <Icon>
    <path d="M12 4v16M6 14l6 6 6-6" />
  </Icon>
);
