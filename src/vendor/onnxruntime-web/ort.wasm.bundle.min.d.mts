/** Types for the vendored ONNX Runtime Web (WASM bundle), as far as DA_VOICE uses it. */
export declare const env: { wasm: { numThreads: number; wasmBinary?: ArrayBuffer | Uint8Array; proxy?: boolean; simd?: boolean } };
export declare class Tensor {
  constructor(type: "int64" | "float32", data: BigInt64Array | Float32Array, dims: readonly number[]);
  readonly data: Float32Array | BigInt64Array;
}
export declare class InferenceSession {
  static create(model: ArrayBuffer | Uint8Array, options?: { executionProviders?: string[] }): Promise<InferenceSession>;
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
}
