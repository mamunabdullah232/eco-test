// Password stretching runs in the browser so the edge backend stays within its
// CPU budget. Only the salted derivative travels over HTTPS. The server stores
// SHA-256(derivative), never the derivative itself or the original password.
export async function passwordProof(password, salt) {
  if (!/^[a-f0-9]{32}$/.test(salt)) throw new Error('The sign-in configuration is invalid.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: Uint8Array.from(salt.match(/../g), x => parseInt(x,16)) }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2,'0')).join('');
}
export const freshSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
