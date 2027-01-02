// Writes a Brotli (.br) and a gzip (.gz) copy next to each built file:
//   node scripts/compress-assets.mjs <directory>...
// The server sends the copy a browser accepts (apps/server/src/http/static.ts),
// so nothing is compressed while someone waits. Run it last: a step that
// changes the files afterwards would leave old copies.
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const TEXT = /\.(js|css|svg|json|txt)$/;
/** Smaller files fit in one packet anyway. */
const MIN_BYTES = 1024;

const formats = [
  [".br", (data) => promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })],
  [".gz", (data) => promisify(gzip)(data, { level: 9 })],
];

const directories = process.argv.slice(2);
if (directories.length === 0) throw new Error("Name the directories with the built files.");

let before = 0;
let after = 0;
for (const directory of directories) {
  const names = (await readdir(directory, { recursive: true })).filter((name) => TEXT.test(name));
  await Promise.all(
    names.map(async (name) => {
      const file = path.join(directory, name);
      const data = await readFile(file);
      await Promise.all(
        formats.map(async ([extension, compress]) => {
          const small = data.length < MIN_BYTES ? null : await compress(data);
          if (small && small.length < data.length) await writeFile(file + extension, small);
          else await rm(file + extension, { force: true });
          if (extension === ".br") after += small?.length ?? data.length;
        }),
      );
      before += data.length;
    }),
  );
}
const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;
process.stdout.write(`Compressed ${kb(before)} to ${kb(after)} (Brotli).\n`);
