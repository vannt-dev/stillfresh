/** The part of gifenc that is used here; the package has no types. */
declare module 'gifenc' {
  type Palette = number[][];
  interface FrameOptions { palette: Palette; delay: number; transparent?: boolean; transparentIndex?: number; dispose?: number }
  const gifenc: {
    GIFEncoder(): { writeFrame(index: Uint8Array, width: number, height: number, options: FrameOptions): void; finish(): void; bytes(): Uint8Array };
    quantize(rgba: Uint8Array, colors: number): Palette;
  };
  export default gifenc;
}
