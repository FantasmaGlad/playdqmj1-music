type Memory = { readonly memory: WebAssembly.Memory };

export const initSync = (): Memory => ({ memory: new WebAssembly.Memory({ initial: 1 }) });

export class WorkletPlayer {
  private readonly rate: number;
  private frames = 0;

  constructor(rate: number) {
    this.rate = rate;
  }

  apply(): boolean {
    return true;
  }

  render(frames: number): number {
    this.frames += frames;
    return frames;
  }

  output_ptr(): number {
    return 0;
  }

  report(): Uint32Array {
    const words = Uint32Array.of(this.frames, this.rate);
    this.frames = 0;
    return words;
  }
}
