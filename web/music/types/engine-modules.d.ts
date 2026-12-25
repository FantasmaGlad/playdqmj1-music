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
  export class ExportBlock {
    private constructor();
    free(): void;
    sample_rate(): number;
    channels(): number;
    bitrate(): number;
    is_variable(): boolean;
    is_first(): boolean;
    is_last(): boolean;
    take_samples(): Float32Array;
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
    take_export_block(): ExportBlock | undefined;
    give_export_part(head: Uint8Array, sound: Uint8Array): void;
    refuse_export_block(): void;
    file_name(title: string): string;
    take_event(): string | undefined;
  }
  export default function init(options: { module_or_path: string }): Promise<unknown>;
}

declare module "playdqmj1-music-wasm-binary" {
  const url: string;
  export default url;
}

declare module "playdqmj1-music-mp3" {
  export class Mp3Part {
    private constructor();
    free(): void;
    take_head(): Uint8Array;
    take_sound(): Uint8Array;
  }
  export class Mp3Encoder {
    private constructor();
    free(): void;
    static open(sample_rate: number, channels: number, bitrate: number, is_variable: boolean): Mp3Encoder;
    encode(samples: Float32Array, is_last: boolean): Mp3Part;
  }
  export default function init(options: { module_or_path: string }): Promise<unknown>;
}

declare module "playdqmj1-music-mp3-binary" {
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
declare const ENCODER_WORKER_URL: string;
