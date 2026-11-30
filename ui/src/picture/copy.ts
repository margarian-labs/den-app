/** The picture as a PNG, the format the clipboard takes. */
async function pngOf(url: string): Promise<Blob> {
  const blob = await (await fetch(url)).blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no drawing context");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => (png === null ? reject(new Error("no png")) : resolve(png)), "image/png");
  });
}

/** Copies the picture to the clipboard as a PNG. */
export async function copyPicture(url: string): Promise<void> {
  const png = await pngOf(url);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
