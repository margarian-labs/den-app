/** The chevron that folds a block, as every inspector header draws it. */
export function Chevron() {
  return (
    <svg class="v17s-chev" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3.5 5.2 7 8.8l3.5-3.6" />
    </svg>
  );
}

/** The handoff arrow of an earlier chain part. */
export function Handoff() {
  return (
    <svg class="v17ch-i-ho" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.5 2v4a2 2 0 0 0 2 2h5M7.5 5.5 10 8 7.5 10.5" />
    </svg>
  );
}
