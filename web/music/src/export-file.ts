const PART_BYTES = 1 << 20;

type Rewrite = { readonly at: number; readonly bytes: Uint8Array<ArrayBuffer> };

export class ExportFile {
  private readonly parts: Blob[] = [];
  private readonly rewrites: Rewrite[] = [];
  private last: Uint8Array<ArrayBuffer>[] = [];
  private lastBytes = 0;

  add(given: Uint8Array, at: number | undefined): void {
    const bytes = given as Uint8Array<ArrayBuffer>;
    if (at !== undefined) {
      this.rewrites.push({ at, bytes });
      return;
    }
    this.last.push(bytes);
    this.lastBytes += bytes.length;
    if (this.lastBytes >= PART_BYTES) this.close();
  }

  blob(type: string): Blob {
    this.close();
    const written = new Blob(this.parts, { type });
    return this.rewrites.reduce((file, { at, bytes }) => new Blob([file.slice(0, at), bytes, file.slice(at + bytes.length)], { type }), written);
  }

  private close(): void {
    this.parts.push(new Blob(this.last));
    this.last = [];
    this.lastBytes = 0;
  }
}
