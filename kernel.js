// Some hosts use Content-Encoding for .gz; others serve the gzip file verbatim.
export async function compileKernel(response) {
  if (!response.ok) throw Error('無法載入 Linux 核心 · HTTP ' + response.status);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data[0] !== 0x1f || data[1] !== 0x8b) return WebAssembly.compile(data);
  const wasm = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return WebAssembly.compileStreaming(
    new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } }),
  );
}
