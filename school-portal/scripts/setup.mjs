import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { randomBytes, scryptSync } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const destination = fileURLToPath(new URL('../.env', import.meta.url));
try { await access(destination); throw new Error('.env already exists. Move it to a secure backup before running setup again.'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const rl = createInterface({ input: stdin, output: stdout, terminal: true });
const username = await new Promise(resolve => rl.question('Admin username [schooladmin]: ', answer => resolve(answer.trim() || 'schooladmin')));
if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(username)) throw new Error('Use 3–64 letters, numbers, dots, underscores or hyphens.');
// Read in raw mode so passwords never echo into a terminal transcript.
rl.close();
async function password(prompt) {
  if (!stdin.isTTY) throw new Error('Run setup in an interactive terminal.');
  stdout.write(prompt); stdin.setRawMode(true); stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const listener = chunk => {
      for (const character of chunk.toString()) {
        if (character === '\u0003') { cleanup(); reject(new Error('Cancelled.')); return; }
        if (character === '\r' || character === '\n') { cleanup(); resolve(value); return; }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else if (character >= ' ') value += character;
      }
    };
    function cleanup() { stdin.off('data', listener); stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); }
    stdin.on('data', listener);
  });
}
const first = await password('Admin password (at least 12 characters; hidden): ');
const second = await password('Confirm password (hidden): ');
if (first.length < 12 || first !== second) throw new Error('Passwords must match and contain at least 12 characters.');
const salt = randomBytes(16).toString('hex');
const hash = `${salt}:${scryptSync(first, salt, 64).toString('hex')}`;
await writeFile(destination, `HOST=127.0.0.1\nPORT=3100\nNODE_ENV=development\nADMIN_USERNAME=${username}\nADMIN_PASSWORD_HASH=${hash}\nDATA_DIR=.data\nTRUST_PROXY=0\n`, { flag: 'wx', mode: 0o600 });
console.log('Admin configured. Run npm start. Set production hosting variables before publishing.');
