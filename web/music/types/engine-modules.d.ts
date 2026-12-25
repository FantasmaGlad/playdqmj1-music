declare module "playdqmj1-music-wasm" {
  export class AudioMessage {
    private constructor();
    free(): void;
    tag(): number;
    take_payload(): Uint8Array;
  }
  export class ExportPiece {
    private constructor();
    free(): void;
    at(): number | undefined;
    take_bytes(): Uint8Array;
  }
  export class Studio {
    constructor();
    free(): void;
    request(json: string): string;
    attach_rom(bytes: Uint8Array): string;
    take_audio(): AudioMessage | undefined;
    report_audio(words: Uint32Array): void;
    step_export(): boolean;
    take_export_piece(): ExportPiece | undefined;
    file_name(title: string): string;
    take_event(): string | undefined;
  }
  export default function init(options: { module_or_path: string }): Promise<unknown>;
}

declare module "playdqmj1-music-wasm-binary" {
  const url: string;
  export default url;
}

declare module "playdqmj1-music-worklet" {
  export class WorkletPlayer {
    constructor(sample_rate: number);
    free(): void;
    apply(tag: number, payload: Uint8Array): boolean;
    render(frames: number): number;
    output_ptr(): number;
    report(): Uint32Array;
  }
  export function initSync(options: { module: WebAssembly.Module }): { readonly memory: WebAssembly.Memory };
}

declare module "playdqmj1-music-worklet-binary" {
  const url: string;
  export default url;
}

declare const ROM_WORKER_URL: string;
declare const AUDIO_WORKLET_URL: string;
