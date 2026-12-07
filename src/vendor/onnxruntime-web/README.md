# ONNX Runtime Web (vendored)

`ort.wasm.bundle.min.mjs` is copied unchanged from the npm package `onnxruntime-web` 1.31.1
(`dist/ort.wasm.bundle.min.mjs`, https://github.com/microsoft/onnxruntime), MIT License,
Copyright (c) Microsoft Corporation. DA_VOICE uses it to run imported Piper voices.

The WebAssembly binary (`ort-wasm-simd-threaded.wasm`, about 15 MB, SHA-256
4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d) is not bundled: the user
imports it once in the DA_VOICE editor and it is kept in the browser (IndexedDB). It must be
the file of exactly this version.
