import crypto from 'node:crypto';

const ALGORITHM = 'Ed';
const PREHASHED_ALGORITHM = 'ED';
const KEY_HEADER = 'untrusted comment: minisign public key ';
const SIGNATURE_HEADER = 'untrusted comment: signature from minisign secret key';
const TRUSTED_PREFIX = 'trusted comment: ';

function blake2b512(bytes) {
  return crypto.createHash('blake2b512').update(bytes).digest();
}

function rawPublicKey(publicKey) {
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return der.subarray(der.length - 32);
}

// minisign derives the key id from the secret key; anything works for verification as
// long as the public key and every signature carry the same 8 bytes.
function keyIdFor(rawKey) {
  return blake2b512(rawKey).subarray(0, 8);
}

export function makeKey(saved = null) {
  const privateKey = saved
    ? crypto.createPrivateKey(saved.privateKeyPem)
    : crypto.generateKeyPairSync('ed25519').privateKey;
  const publicKey = crypto.createPublicKey(privateKey);
  const rawKey = rawPublicKey(publicKey);
  const keyId = saved ? Buffer.from(saved.keyIdHex, 'hex') : keyIdFor(rawKey);

  const publicKeyBin = Buffer.concat([Buffer.from(ALGORITHM, 'ascii'), keyId, rawKey]);
  const publicKeyText = `${KEY_HEADER}${keyId.toString('hex').toUpperCase()}\n${publicKeyBin.toString('base64')}`;
  const publicKeyBase64ForDen = Buffer.from(publicKeyText, 'utf8').toString('base64');

  function sign(bytes, name = 'Den-setup.exe') {
    const trustedComment = `timestamp:${Math.floor(Date.now() / 1000)}\tfile:${name}`;
    const signature = crypto.sign(null, blake2b512(bytes), privateKey);
    const signatureBin = Buffer.concat([Buffer.from(PREHASHED_ALGORITHM, 'ascii'), keyId, signature]);
    const globalSignature = crypto.sign(
      null,
      Buffer.concat([signature, Buffer.from(trustedComment, 'utf8')]),
      privateKey,
    );
    const signatureText = [
      SIGNATURE_HEADER,
      signatureBin.toString('base64'),
      TRUSTED_PREFIX + trustedComment,
      globalSignature.toString('base64'),
    ].join('\n');
    return {
      trustedComment,
      signatureText,
      signatureBase64: Buffer.from(signatureText, 'utf8').toString('base64'),
    };
  }

  return {
    publicKeyText,
    publicKeyBase64ForDen,
    keyIdHex: keyId.toString('hex'),
    keyData: {
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      keyIdHex: keyId.toString('hex'),
      publicKeyText,
      publicKeyBase64ForDen,
    },
    sign,
  };
}
