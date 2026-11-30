let suppress = false;

/** The mockup closes only the open option list when the dim area is clicked, so the dialog's own click is skipped once. */
export function suppressDimClose(): void {
  suppress = true;
}

export function takeDimClose(): boolean {
  const was = suppress;
  suppress = false;
  return was;
}
