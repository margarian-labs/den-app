/** The mockup's waiting state while the user's own editor holds the prompt: the veil and the
 *  editor window, drawn over the terminal (.v17ft-veil and .v17ft-edwin). */
export function EditorWait({ text }: { text: string }) {
  return (
    <>
      <div class="v17ft-veil" />
      <div class="v17ft-edwin">
        <div>
          <b>prompt.md</b>your own editor
        </div>
        <pre>{text}</pre>
      </div>
    </>
  );
}
