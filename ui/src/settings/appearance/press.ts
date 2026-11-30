/** Enter or Space presses a control with role="button". */
export const press = (run: () => void) => (event: KeyboardEvent): void => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    run();
  }
};
