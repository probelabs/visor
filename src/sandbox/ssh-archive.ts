import { Transform } from 'node:stream';

const archiveLimit = 512 * 1024 * 1024;

// Check framing without decoding or unpacking any files on the controller.
// Git emits ustar records, optionally with PAX metadata. GNU tar validates
// checksums and extracts the contents inside the isolated namespace.
export function boundedArchive(): Transform {
  const header = Buffer.alloc(512);
  let total = 0;
  let used = 0;
  let skip = 0;
  let ended = 0;
  return new Transform({
    transform(chunk: Buffer, _, done) {
      total += chunk.length;
      if (total > archiveLimit) return done(new Error('SSH archive exceeds 512 MiB'));
      let pos = 0;
      while (pos < chunk.length) {
        if (skip) {
          const n = Math.min(skip, chunk.length - pos);
          skip -= n;
          pos += n;
          continue;
        }
        const n = chunk.copy(header, used, pos, pos + 512 - used);
        pos += n;
        used += n;
        if (used !== 512) continue;
        used = 0;
        if (header.every(byte => byte === 0)) {
          ended++;
          continue;
        }
        const size = header
          .toString('latin1', 124, 136)
          .replace(/[\0 ]+$/, '')
          .trimStart();
        if (
          ended ||
          header.toString('latin1', 257, 262) !== 'ustar' ||
          !'\x00025gxLK'.includes(String.fromCharCode(header[156])) ||
          !/^[0-7]+$/.test(size)
        ) {
          return done(
            new Error('Expected one uncompressed tar of regular files, links and directories')
          );
        }
        skip = Math.ceil(parseInt(size, 8) / 512) * 512;
      }
      done(null, chunk);
    },
    flush(done) {
      if (used || skip || ended < 2) return done(new Error('Truncated SSH archive'));
      done();
    },
  });
}

// Only the new directory is mounted writable. Run all checks *inside* this
// namespace, before the tree becomes visible to subsequent workspace commands.
export const extractArchive = String.raw`set -euo pipefail
umask 077
ulimit -f ${archiveLimit / 1024}
tar --extract --file=- --restrict --no-same-owner --no-same-permissions --keep-old-files
cat >/dev/null
invalid=$(find . ! -type d ! -type l ! \( -type f -links 1 \) -print -quit)
test -z "$invalid"
find . -type l -print0 | while IFS= read -r -d '' link; do
  target=$(readlink -- "$link")
  [[ "$target" != /* ]]
  [[ "$(realpath -ms -- "$link/../$target")" == "$PWD/"* ]]
  [[ "$(realpath -m -- "$link")" == "$PWD/"* ]]
done`;
