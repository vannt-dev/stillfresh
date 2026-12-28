/** One encoded picture of H.264 video, in the order it is shown. */
export interface Sample { size: number; key: boolean }
export interface Color { primaries: number; transfer: number; matrix: number; fullRange: boolean }

const u8 = (...n: number[]) => Buffer.from(n);
const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v, i * 2)); return b; };
const u32 = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
/** A box with a version (always 0) and flags. */
const full = (type: string, flags: number, ...parts: Buffer[]) => box(type, u32(flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/**
 * An MP4 file with one silent H.264 track at a constant rate. The index comes first, so that a
 * browser can start to play before it has the whole file.
 */
export function mp4(video: { width: number; height: number; fps: number; avcC: Buffer; color?: Color; samples: Sample[]; data: Buffer }): Buffer {
  const { width, height, fps, avcC, color, samples, data } = video;
  const count = samples.length;
  const keys = samples.flatMap((sample, i) => (sample.key ? [i + 1] : []));
  const colr = color ? [box('colr', Buffer.from('nclx'), u16(color.primaries, color.transfer, color.matrix), u8(color.fullRange ? 0x80 : 0))] : [];
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), box('avcC', avcC), ...colr);
  const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41'));
  const moov = (offset: number) => box('moov',
    full('mvhd', 0, u32(0, 0, fps, count, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, Buffer.alloc(24), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0, 0, 1, 0, count, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(width * 0x10000, height * 0x10000)),
      box('mdia',
        full('mdhd', 0, u32(0, 0, fps, count), u16(0x55c4, 0)),
        full('hdlr', 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('video\0')),
        box('minf',
          full('vmhd', 1, Buffer.alloc(8)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), avc1),
            full('stts', 0, u32(1, count, 1)),
            full('stss', 0, u32(keys.length, ...keys)),
            full('stsc', 0, u32(1, 1, count, 1)),
            full('stsz', 0, u32(0, count, ...samples.map((sample) => sample.size))),
            full('stco', 0, u32(1, offset)))))));
  const head = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(head), box('mdat', data)]);
}
