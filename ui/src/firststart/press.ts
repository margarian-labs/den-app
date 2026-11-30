/** The mockup's buttons (role="button") run on Enter and Space as well as a click. */
export function pressKey(event: KeyboardEvent, run: () => void): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  run();
}
