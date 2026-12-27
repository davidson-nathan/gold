import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KEY_BYTES = 64;
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(passphrase, salt) {
  return scryptSync(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS);
}

function checkPassphrase(value, creating = false) {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    value.length < (creating ? 8 : 1)
  ) {
    throw new Error(
      creating
        ? 'Use a passphrase of 8 to 1024 characters.'
        : 'Enter your passphrase.',
    );
  }
}

function checkMinutes(value) {
  if (!Number.isInteger(value) || value < 0 || value > 60) {
    throw new Error('Choose an inactivity timeout from 0 to 60 minutes.');
  }
}

function readCredential(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const value = JSON.parse(raw);
  if (value.version === 1 && value.disabled === true) return null;
  if (
    value.version !== 1 ||
    !/^[0-9a-f]{32}$/.test(value.salt) ||
    !/^[0-9a-f]{128}$/.test(value.hash)
  ) {
    throw new Error('The app lock configuration is invalid.');
  }
  checkMinutes(value.idleMinutes);
  return value;
}

/** Device-wide casual-access lock. The credential file never contains a passphrase. */
function writeCredential(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  renameSync(temporary, file);
}

export function createAppLock({
  file,
  now = Date.now,
  onChange = () => {},
  load = readCredential,
  persist = writeCredential,
}) {
  let credential = load(file);
  let locked = Boolean(credential);
  let failures = 0;
  let retryAt = 0;

  function status() {
    return {
      enabled: Boolean(credential),
      locked,
      idleMinutes: credential?.idleMinutes ?? 5,
      retryAfterMs: Math.max(0, retryAt - now()),
    };
  }

  function save(value) {
    persist(file, value);
    credential = value;
  }

  function verify(passphrase) {
    if (now() < retryAt) throw new Error('Too many attempts. Try again later.');
    checkPassphrase(passphrase);
    if (!credential) throw new Error('The app lock is not enabled.');
    const actual = derive(passphrase, Buffer.from(credential.salt, 'hex'));
    const expected = Buffer.from(credential.hash, 'hex');
    if (!timingSafeEqual(actual, expected)) {
      failures += 1;
      if (failures >= 3)
        retryAt =
          now() + Math.min(60000, 1000 * 2 ** Math.min(failures - 3, 6));
      throw new Error('Incorrect passphrase.');
    }
    failures = 0;
    retryAt = 0;
  }

  function setLocked(value) {
    if (locked !== value) {
      locked = value;
      onChange(locked);
    }
    return status();
  }

  return {
    status,
    get locked() {
      return locked;
    },
    lock() {
      if (!credential) throw new Error('Enable app lock first.');
      return setLocked(true);
    },
    unlock(passphrase) {
      if (!locked) return status();
      verify(passphrase);
      return setLocked(false);
    },
    configure({ currentPassphrase, passphrase, idleMinutes }) {
      if (locked) throw new Error('Unlock Gold first.');
      checkMinutes(idleMinutes);
      if (credential) verify(currentPassphrase);
      if (!credential || passphrase) {
        checkPassphrase(passphrase, true);
        const salt = randomBytes(16);
        save({
          version: 1,
          salt: salt.toString('hex'),
          hash: derive(passphrase, salt).toString('hex'),
          idleMinutes,
        });
      } else {
        save({ ...credential, idleMinutes });
      }
      return status();
    },
    disable(passphrase) {
      if (locked) throw new Error('Unlock Gold first.');
      verify(passphrase);
      // Persist an explicit disabled state without removing user files.
      saveDisabled();
      return status();
    },
  };

  function saveDisabled() {
    save({ version: 1, disabled: true });
    credential = null;
  }
}
