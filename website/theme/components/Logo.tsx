// The prompt (you type) and the sparkle (AI helps). Colors come from CSS so it follows dark mode.
export function Logo() {
  return (
    <svg class="mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path
        class="mark-prompt"
        d="M10 18 L22.75 33 L10 48"
        fill="none"
        stroke-width="8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <rect class="mark-cursor" x="29" y="41" width="17" height="7.5" rx="3.75" />
      <path
        class="mark-spark"
        d="M50 7 Q52.8 14.2 60 17 Q52.8 19.8 50 27 Q47.2 19.8 40 17 Q47.2 14.2 50 7Z"
      />
    </svg>
  );
}
