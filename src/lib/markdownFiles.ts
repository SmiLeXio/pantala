import { dirnameOf, basenameNoExt, expandImageDirTemplate, relativePathBetween } from "./markdownDom";
import { writeBinaryFile } from "./tauri";

const TYPE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** Save a pasted image next to the document and return a relative Markdown path. */
export async function savePastedImageFile(
  file: File,
  tabPath: string,
  template: string,
): Promise<{ relPath: string; absPath: string }> {
  const dir = expandImageDirTemplate(template, tabPath);
  const ext =
    TYPE_EXT[file.type] ?? (file.name.split(".").pop()?.toLowerCase() || "png");
  const stem = basenameNoExt(tabPath).replace(/[^\w\u4e00-\u9fff.-]+/g, "-") || "image";
  const name = `${stem}-${Date.now()}.${ext}`;
  const sep = dir.includes("\\") ? "\\" : "/";
  const absPath = `${dir.replace(/[\\/]+$/, "")}${sep}${name}`;
  const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
  await writeBinaryFile(absPath, bytes);
  return { relPath: relativePathBetween(dirnameOf(tabPath), absPath), absPath };
}

/** Extract image files from a clipboard / drop event. */
export function imageFilesFromDataTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  for (const item of data.items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length === 0) {
    for (const file of data.files) {
      if (file.type.startsWith("image/")) files.push(file);
    }
  }
  return files;
}
