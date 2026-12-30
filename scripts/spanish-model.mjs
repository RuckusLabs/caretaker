import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The Firefox Translations English → Spanish tiny model, published by Bergamot.
// The static site serves the pinned binaries directly. No user text leaves the app.
const hashes = {
  'model.enes.intgemm.alphas.bin': 'fa7460037a3163e03fe1d23602f964bff2331da6ee813637e092ddf37156ef53',
  'lex.50.50.enes.s2t.bin': '3a113d713dec3cf1d12bba5b138ae616e28bba4bbc7fe7fd39ba145e26b86d7f',
  'vocab.esen.spm': '909b1eea1face0d7f90a474fe29a8c0fef8d104b6e41e65616f864c964ba8845',
};
const dir = new URL('../.models/', import.meta.url);
const verify = (file, bytes) => {
  if (createHash('sha256').update(bytes).digest('hex') !== hashes[file])
    throw Error('Invalid model file: ' + file);
  return bytes;
};
export function modelAssets(required = false) {
  const assets = new Map();
  for (const name of Object.keys(hashes)) {
    const file = new URL(name, dir);
    if (!existsSync(file)) {
      if (required) throw Error('Run npm run model before building the site.');
      return new Map();
    }
    assets.set('/' + name, verify(name, readFileSync(file)));
  }
  return assets;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(dir, { recursive: true });
  for (const name of Object.keys(hashes)) {
    const file = new URL(name, dir);
    if (existsSync(file)) verify(name, readFileSync(file));
    else {
      const response = await fetch('https://bergamot.s3.amazonaws.com/models/enes/' + name);
      if (!response.ok) throw Error('Language pack unavailable: ' + response.status);
      writeFileSync(file, verify(name, Buffer.from(await response.arrayBuffer())));
    }
  }
  console.log('Spanish model ready.');
}
